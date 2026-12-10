package com.volna.app;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Base64;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class MainActivity extends Activity {

    private static final String HOST = "volna.local";
    private static final String ORIGIN = "https://" + HOST + "/";
    private static final int REQ_FILE = 2001;
    private static final int REQ_PERMS = 2002;

    private WebView web;
    private final ExecutorService pool = Executors.newFixedThreadPool(4);
    private SharedPreferences prefs;
    private volatile String base = "";
    private PermissionRequest pendingPerms;
    private ValueCallback<Uri[]> fileCallback;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        prefs = getSharedPreferences("volna", MODE_PRIVATE);
        base = prefs.getString("base", "");

        requestWindowFeature(Window.FEATURE_NO_TITLE);
        getWindow().setStatusBarColor(0xFF17212B);
        getWindow().setNavigationBarColor(0xFF17212B);

        web = new WebView(this);
        web.setLayoutParams(new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.setHorizontalScrollBarEnabled(false);
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setUserAgentString(s.getUserAgentString() + " VolnaApp/1.0");

        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (u == null || !HOST.equals(u.getHost())) return null;
                String path = u.getPath();
                if (path == null) path = "/";
                if (path.startsWith("/media/")) return proxyMedia(path, req);
                return asset(path);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (u == null || HOST.equals(u.getHost())) return false;
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, u));
                } catch (Exception ignored) {
                }
                return true;
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(new Runnable() {
                    public void run() {
                        pendingPerms = request;
                        if (hasMediaPerms()) {
                            request.grant(request.getResources());
                            pendingPerms = null;
                        } else {
                            requestPermissions(new String[]{
                                    Manifest.permission.CAMERA,
                                    Manifest.permission.RECORD_AUDIO}, REQ_PERMS);
                        }
                    }
                });
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> cb,
                                             FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = cb;
                Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("*/*");
                try {
                    startActivityForResult(Intent.createChooser(intent, "Выберите файл"), REQ_FILE);
                } catch (Exception e) {
                    fileCallback = null;
                    return false;
                }
                return true;
            }
        });

        web.addJavascriptInterface(new Bridge(), "VolnaNative");
        web.loadUrl(ORIGIN + "index.html");
    }

    private boolean hasMediaPerms() {
        return checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
                && checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] result) {
        if (code == REQ_PERMS) {
            boolean all = result.length > 0;
            for (int r : result) if (r != PackageManager.PERMISSION_GRANTED) all = false;
            if (pendingPerms != null) {
                if (all) pendingPerms.grant(pendingPerms.getResources());
                else pendingPerms.deny();
                pendingPerms = null;
            }
        }
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        if (req == REQ_FILE) {
            Uri[] out = null;
            if (res == RESULT_OK && data != null) {
                if (data.getClipData() != null) {
                    int n = data.getClipData().getItemCount();
                    out = new Uri[n];
                    for (int i = 0; i < n; i++) out[i] = data.getClipData().getItemAt(i).getUri();
                } else if (data.getData() != null) {
                    out = new Uri[]{data.getData()};
                }
            }
            if (fileCallback != null) {
                fileCallback.onReceiveValue(out);
                fileCallback = null;
            }
            return;
        }
        super.onActivityResult(req, res, data);
    }

    @Override
    public void onBackPressed() {
        if (web == null) {
            super.onBackPressed();
            return;
        }
        web.evaluateJavascript(
                "(function(){var c=document.getElementById('chat');" +
                "var s=document.getElementById('volna-setup');" +
                "if(s){return 'setup';}" +
                "if(c && !c.classList.contains('hidden')){var b=document.getElementById('btn-back');if(b){b.click();return 'chat';}}" +
                "return 'exit';})()",
                new ValueCallback<String>() {
                    public void onReceiveValue(String v) {
                        if (v == null || !v.contains("exit")) return;
                        finish();
                    }
                });
    }

    // ---------- статика из assets ----------

    private static final Map<String, String> MIME = new HashMap<String, String>();

    static {
        MIME.put("html", "text/html");
        MIME.put("css", "text/css");
        MIME.put("js", "text/javascript");
        MIME.put("png", "image/png");
        MIME.put("jpg", "image/jpeg");
        MIME.put("svg", "image/svg+xml");
        MIME.put("webmanifest", "application/manifest+json");
        MIME.put("json", "application/json");
        MIME.put("webm", "video/webm");
    }

    private WebResourceResponse asset(String path) {
        String name = path.startsWith("/") ? path.substring(1) : path;
        if (name.isEmpty()) name = "index.html";
        String mime = "application/octet-stream";
        int dot = name.lastIndexOf('.');
        if (dot >= 0) {
            String ext = name.substring(dot + 1).toLowerCase();
            if (MIME.containsKey(ext)) mime = MIME.get(ext);
        }
        try {
            InputStream is = getAssets().open("www/" + name);
            Map<String, String> h = new HashMap<String, String>();
            h.put("Cache-Control", "no-cache");
            return new WebResourceResponse(mime, "utf-8", 200, "OK", h, is);
        } catch (Exception e) {
            return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", null,
                    new java.io.ByteArrayInputStream(new byte[0]));
        }
    }

    // ---------- медиа через нативный HTTP (Range поддерживается) ----------

    private WebResourceResponse proxyMedia(String path, WebResourceRequest req) {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(base + path).openConnection();
            c.setConnectTimeout(8000);
            c.setReadTimeout(20000);
            c.setRequestProperty("Accept", "*/*");
            String range = null;
            Map<String, String> in = req.getRequestHeaders();
            if (in != null) {
                for (Map.Entry<String, String> e : in.entrySet()) {
                    if ("range".equalsIgnoreCase(e.getKey())) range = e.getValue();
                }
            }
            if (range != null) c.setRequestProperty("Range", range);

            int status = c.getResponseCode();
            String mime = c.getContentType();
            if (mime == null) mime = "application/octet-stream";
            int semi = mime.indexOf(';');
            String enc = "utf-8";
            if (semi > 0) {
                String cs = mime.substring(semi + 1).trim();
                mime = mime.substring(0, semi);
                if (cs.toLowerCase().startsWith("charset=")) enc = cs.substring(8);
            }
            Map<String, String> out = new HashMap<String, String>();
            addHeader(out, c, "Content-Range", "Content-Range");
            addHeader(out, c, "Content-Length", "Content-Length");
            addHeader(out, c, "Accept-Ranges", "Accept-Ranges");
            out.put("Cache-Control", "max-age=86400");
            InputStream is = status >= 400 ? c.getErrorStream() : c.getInputStream();
            return new WebResourceResponse(mime, enc, status, "OK", out, is);
        } catch (Exception e) {
            if (c != null) c.disconnect();
            return new WebResourceResponse("text/plain", "utf-8", 502, "Bad Gateway", null,
                    new java.io.ByteArrayInputStream(new byte[0]));
        }
    }

    private static void addHeader(Map<String, String> out, HttpURLConnection c,
                                  String from, String to) {
        String v = c.getHeaderField(from);
        if (v != null) out.put(to, v);
    }

    // ---------- мост для API ----------

    class Bridge {
        @JavascriptInterface
        public String base() {
            return base;
        }

        @JavascriptInterface
        public void setBase(String b) {
            base = b == null ? "" : b.trim();
            prefs.edit().putString("base", base).remove("sid").apply();
        }

        @JavascriptInterface
        public void request(final int id, final String method, final String path,
                            final String ct, final String bodyB64) {
            pool.execute(new Runnable() {
                public void run() {
                    doRequest(id, method, path, ct, bodyB64);
                }
            });
        }
    }

    private void doRequest(int id, String method, String path, String ct, String bodyB64) {
        HttpURLConnection c = null;
        int status = 0;
        String out = "";
        try {
            c = (HttpURLConnection) new URL(base + path).openConnection();
            c.setRequestMethod(method == null ? "GET" : method);
            c.setConnectTimeout(8000);
            c.setReadTimeout(45000);
            c.setInstanceFollowRedirects(false);
            String sid = prefs.getString("sid", "");
            if (sid != null && !sid.isEmpty()) c.setRequestProperty("Cookie", "sid=" + sid);
            if (ct != null && !ct.isEmpty()) c.setRequestProperty("Content-Type", ct);
            c.setRequestProperty("Accept", "application/json");

            byte[] payload = null;
            if (bodyB64 != null && !bodyB64.isEmpty()) {
                payload = Base64.decode(bodyB64, Base64.NO_WRAP);
                c.setDoOutput(true);
                c.setFixedLengthStreamingMode(payload.length);
                OutputStream os = c.getOutputStream();
                os.write(payload);
                os.close();
            }

            status = c.getResponseCode();

            String cookie = c.getHeaderField("Set-Cookie");
            if (cookie != null) {
                int s1 = cookie.indexOf("sid=");
                if (s1 >= 0) {
                    int end = cookie.indexOf(';', s1);
                    String val = end > 0 ? cookie.substring(s1 + 4, end) : cookie.substring(s1 + 4);
                    prefs.edit().putString("sid", val).apply();
                }
            }

            InputStream is = status >= 400 ? c.getErrorStream() : c.getInputStream();
            out = Base64.encodeToString(readAll(is), Base64.NO_WRAP);
        } catch (Exception e) {
            status = 0;
            out = "";
        } finally {
            if (c != null) c.disconnect();
        }

        final int st = status;
        final String body = out;
        runOnUiThread(new Runnable() {
            public void run() {
                if (web != null) {
                    web.evaluateJavascript("window.__volnaDone(" + id + "," + st + ",'" + body + "')", null);
                }
            }
        });
    }

    private static byte[] readAll(InputStream is) throws Exception {
        if (is == null) return new byte[0];
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        byte[] buf = new byte[16384];
        int n;
        while ((n = is.read(buf)) > 0) bos.write(buf, 0, n);
        is.close();
        return bos.toByteArray();
    }

    @Override
    protected void onDestroy() {
        if (web != null) web.destroy();
        pool.shutdownNow();
        super.onDestroy();
    }
}
