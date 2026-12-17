package com.volna.app;

import android.Manifest;
import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.graphics.BitmapFactory;
import android.service.notification.StatusBarNotification;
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

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.BufferedReader;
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
    private static final int REQ_NOTIF = 2003;
    private static final int NOTIF_ID_MSG = 1;
    private static final int NOTIF_ID_CALL = 2;
    private static final int NOTIF_ID_FALLBACK = 99;
    private static final int NOTIF_ID_BASE = 100;
    private static final String NOTIF_GROUP = "volna_messages";
    private static final String CHANNEL_MSG = "volna_messages";
    private static final String CHANNEL_CALL = "volna_calls";

    private WebView web;
    private final ExecutorService pool = Executors.newFixedThreadPool(4);
    private SharedPreferences prefs;
    private volatile String base = "";
    private PermissionRequest pendingPerms;
    private ValueCallback<Uri[]> fileCallback;
    private String pendingChatId;
    private boolean pageReady;
    private boolean inForeground;
    private static volatile boolean foregroundFlag = false;

    public static boolean isForegroundNow() {
        return foregroundFlag;
    }

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        handleIntent(getIntent());
        prefs = getSharedPreferences("volna", MODE_PRIVATE);
        base = prefs.getString("base", "");

        createChannels();
        if (Build.VERSION.SDK_INT >= 33
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIF);
        }
        startKeepAlive();
        askIgnoreBattery();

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
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                pageReady = true;
                openPendingChat();
                checkUpdate();
            }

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
        scheduleUpdates();
    }

    private void handleIntent(Intent intent) {
        if (intent == null) return;
        String cid = intent.getStringExtra("chat_id");
        if (cid != null && !cid.isEmpty()) {
            pendingChatId = cid;
            clearChat(cid);
        }
    }

    private void openPendingChat() {
        if (!pageReady || pendingChatId == null || pendingChatId.isEmpty() || web == null) return;
        String cid = pendingChatId;
        pendingChatId = null;
        web.evaluateJavascript(
                "window.__volnaOpenChat&&window.__volnaOpenChat(" + JSONObject.quote(cid) + ")",
                null);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIntent(intent);
        openPendingChat();
    }

    private void scheduleUpdates() {
        final Handler h = new Handler(Looper.getMainLooper());
        h.postDelayed(new Runnable() {
            public void run() {
                checkUpdate();
                h.postDelayed(this, 30 * 60 * 1000L);
            }
        }, 30 * 60 * 1000L);
    }

    private void checkUpdate() {
        if (!base.isEmpty()) return;
        final String current = AppVersion.V;
        pool.execute(new Runnable() {
            public void run() {
                HttpURLConnection c = null;
                try {
                    URL u = new URL("https://hunterxxx225.github.io/volna-messenger/version.json?t="
                            + System.currentTimeMillis());
                    c = (HttpURLConnection) u.openConnection();
                    c.setConnectTimeout(8000);
                    c.setReadTimeout(8000);
                    c.setRequestProperty("Cache-Control", "no-cache");
                    if (c.getResponseCode() != 200) return;
                    BufferedReader r = new BufferedReader(
                            new java.io.InputStreamReader(c.getInputStream(), "UTF-8"));
                    StringBuilder sb = new StringBuilder();
                    String line;
                    while ((line = r.readLine()) != null) sb.append(line);
                    r.close();
                    JSONObject o = new JSONObject(sb.toString());
                    final String latest = o.optString("v", "");
                    final String apk = o.optString("apk", "");
                    String built = o.optString("built", "");
                    long remote = 0;
                    try {
                        java.text.SimpleDateFormat f =
                                new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'");
                        f.setTimeZone(java.util.TimeZone.getTimeZone("UTC"));
                        java.util.Date d = f.parse(built);
                        if (d != null) remote = d.getTime();
                    } catch (Exception ignored) {
                    }
                    if (latest.isEmpty() || remote <= AppVersion.BUILT + 60000L) return;
                    runOnUiThread(new Runnable() {
                        public void run() {
                            if (web == null) return;
                            String js = "window.__volnaNativeUpdate&&window.__volnaNativeUpdate("
                                    + JSONObject.quote(latest) + "," + JSONObject.quote(apk) + ")";
                            web.evaluateJavascript(js, null);
                        }
                    });
                } catch (Exception ignored) {
                } finally {
                    if (c != null) c.disconnect();
                }
            }
        });
    }

    private boolean hasMediaPerms() {
        return checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
                && checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
    }

    // ---------- уведомления ----------

    private void startKeepAlive() {
        try {
            Intent i = new Intent(this, VolnaService.class);
            if (Build.VERSION.SDK_INT >= 26) startForegroundService(i);
            else startService(i);
        } catch (Exception ignored) {
        }
    }

    private void askIgnoreBattery() {
        try {
            if (Build.VERSION.SDK_INT < 23) return;
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm == null || pm.isIgnoringBatteryOptimizations(getPackageName())) return;
            Intent i = new Intent(android.provider.Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
            i.setData(Uri.parse("package:" + getPackageName()));
            startActivity(i);
        } catch (Exception ignored) {
        }
    }

    private void createChannels() {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        NotificationChannel msg = new NotificationChannel(
                CHANNEL_MSG, "Сообщения", NotificationManager.IMPORTANCE_HIGH);
        msg.setDescription("Новые сообщения в чатах");
        AudioAttributes a = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build();
        msg.setSound(Uri.parse("content://settings/system/notification_sound"), a);
        msg.enableVibration(true);
        NotificationChannel call = new NotificationChannel(
                CHANNEL_CALL, "Звонки", NotificationManager.IMPORTANCE_HIGH);
        call.setDescription("Входящие звонки");
        call.setSound(Uri.parse("content://settings/system/ringtone"), a);
        call.enableVibration(true);
        if (Build.VERSION.SDK_INT >= 26) {
            nm.createNotificationChannel(msg);
            nm.createNotificationChannel(call);
        }
    }

    private boolean hasNotifPerm() {
        return Build.VERSION.SDK_INT < 33
                || checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED;
    }

    private int notifId(String chatId) {
        if (chatId == null || chatId.isEmpty()) return NOTIF_ID_FALLBACK;
        return NOTIF_ID_BASE + ((chatId.hashCode() & 0x7fffffff) % 90000);
    }

    private void doNotifyMessage(String title, String text) {
        doNotifyMessage(title, text, "");
    }

    private void doNotifyMessage(String title, String text, String chatId) {
        if (!hasNotifPerm()) return;
        try {
            String cid = chatId == null ? "" : chatId;
            int id = notifId(cid);
            Intent i = new Intent(this, MainActivity.class);
            i.putExtra("chat_id", cid);
            i.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            int pf = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= 23) pf |= PendingIntent.FLAG_IMMUTABLE;
            PendingIntent pi = PendingIntent.getActivity(this, id, i, pf);

            Notification.Builder b = Build.VERSION.SDK_INT >= 26
                    ? new Notification.Builder(this, CHANNEL_MSG)
                    : new Notification.Builder(this);
            b.setSmallIcon(android.R.drawable.stat_notify_chat)
             .setContentTitle(title)
             .setContentText(text)
             .setStyle(new Notification.BigTextStyle().bigText(text))
             .setAutoCancel(true)
             .setContentIntent(pi)
             .setCategory(Notification.CATEGORY_MESSAGE)
             .setPriority(Notification.PRIORITY_HIGH)
             .setGroup(NOTIF_GROUP)
             .setWhen(System.currentTimeMillis())
             .setShowWhen(true);
            try {
                android.graphics.Bitmap icon = BitmapFactory.decodeResource(
                        getResources(), getApplicationInfo().icon);
                if (icon != null) b.setLargeIcon(icon);
            } catch (Exception ignored) {
            }
            if (Build.VERSION.SDK_INT >= 26) {
                b.setGroupAlertBehavior(Notification.GROUP_ALERT_CHILDREN);
            }
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.notify(id, b.build());
                notifySummary(nm);
            }
        } catch (Exception ignored) {
        }
    }

    private void notifySummary(NotificationManager nm) {
        try {
            Intent i = new Intent(this, MainActivity.class);
            int pf = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= 23) pf |= PendingIntent.FLAG_IMMUTABLE;
            PendingIntent pi = PendingIntent.getActivity(this, NOTIF_ID_MSG, i, pf);
            Notification.Builder s = Build.VERSION.SDK_INT >= 26
                    ? new Notification.Builder(this, CHANNEL_MSG)
                    : new Notification.Builder(this);
            s.setSmallIcon(android.R.drawable.stat_notify_chat)
             .setContentTitle("Волна")
             .setContentText("Новые сообщения")
             .setContentIntent(pi)
             .setGroup(NOTIF_GROUP)
             .setGroupSummary(true)
             .setPriority(Notification.PRIORITY_LOW)
             .setAutoCancel(true);
            if (Build.VERSION.SDK_INT >= 26) {
                s.setGroupAlertBehavior(Notification.GROUP_ALERT_CHILDREN);
            }
            nm.notify(NOTIF_ID_MSG, s.build());
        } catch (Exception ignored) {
        }
    }

    private void clearChat(String chatId) {
        try {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            int id = notifId(chatId);
            nm.cancel(id);
            int others = 0;
            if (Build.VERSION.SDK_INT >= 23) {
                for (StatusBarNotification sbn : nm.getActiveNotifications()) {
                    if (sbn.getId() == id || sbn.getId() == NOTIF_ID_MSG) continue;
                    Notification n = sbn.getNotification();
                    if (n != null && NOTIF_GROUP.equals(n.getGroup())) others++;
                }
            }
            if (others == 0) nm.cancel(NOTIF_ID_MSG);
        } catch (Exception ignored) {
        }
    }

    private void doNotifyCall(String title, String text) {
        if (!hasNotifPerm()) return;
        try {
            Intent i = new Intent(this, MainActivity.class);
            PendingIntent pi = PendingIntent.getActivity(this, 1, i,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            Notification.Builder b = Build.VERSION.SDK_INT >= 26
                    ? new Notification.Builder(this, CHANNEL_CALL)
                    : new Notification.Builder(this);
            b.setSmallIcon(android.R.drawable.ic_dialog_info)
             .setContentTitle(title)
             .setContentText(text)
             .setAutoCancel(true)
             .setContentIntent(pi)
             .setPriority(Notification.PRIORITY_MAX)
             .setCategory(Notification.CATEGORY_CALL)
             .setFullScreenIntent(pi, true);
            if (Build.VERSION.SDK_INT >= 26) b.setChannelId(CHANNEL_CALL);
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.notify(NOTIF_ID_CALL, b.build());
        } catch (Exception ignored) {
        }
    }

    private void clearCall() {
        try {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.cancel(NOTIF_ID_CALL);
        } catch (Exception ignored) {
        }
    }

    private void vibrateNow(String pattern) {
        try {
            Vibrator v = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
            if (v == null) return;
            long[] p = new long[]{0, 400, 300, 400};
            if (pattern != null && !pattern.isEmpty()) {
                String[] parts = pattern.split(",");
                long[] arr = new long[parts.length];
                for (int i = 0; i < parts.length; i++) {
                    try {
                        arr[i] = Long.parseLong(parts[i].trim());
                    } catch (Exception e) {
                        arr[i] = 0;
                    }
                }
                p = arr;
            }
            if (Build.VERSION.SDK_INT >= 26) v.vibrate(VibrationEffect.createWaveform(p, -1));
            else v.vibrate(p, -1);
        } catch (Exception ignored) {
        }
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
                "var cs=document.getElementById('call-screen');" +
                "if(cs && !cs.classList.contains('hidden')){return 'call';}" +
                "if(s){return 'setup';}" +
                "if(c && !c.classList.contains('hidden')){var b=document.getElementById('btn-back');if(b){b.click();return 'chat';}}" +
                "return 'exit';})()",
                new ValueCallback<String>() {
                    public void onReceiveValue(String v) {
                        if (v == null || !v.contains("exit")) return;
                        // сворачиваем приложение вместо закрытия: тогда
                        // сообщения и звонки продолжают приходить в фоне
                        moveTaskToBack(true);
                    }
                });
    }

    // ---------- звук звонка ----------

    private AudioManager am() {
        return (AudioManager) getSystemService(Context.AUDIO_SERVICE);
    }

    private void callAudio(boolean on) {
        AudioManager a = am();
        if (a == null) return;
        try {
            if (on) {
                a.setMode(AudioManager.MODE_IN_COMMUNICATION);
                a.setSpeakerphoneOn(false);
            } else {
                a.setSpeakerphoneOn(false);
                a.setMode(AudioManager.MODE_NORMAL);
            }
        } catch (Exception ignored) {
        }
    }

    private void setSpeaker(boolean on) {
        AudioManager a = am();
        if (a == null) return;
        try {
            a.setSpeakerphoneOn(on);
        } catch (Exception ignored) {
        }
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
        public void openUrl(String url) {
            if (url == null || url.isEmpty()) return;
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
            } catch (Exception ignored) {
            }
        }

        @JavascriptInterface
        public String appVersion() {
            return AppVersion.V;
        }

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

        @JavascriptInterface
        public void notify(final String title, final String text) {
            runOnUiThread(new Runnable() {
                public void run() {
                    MainActivity.this.doNotifyMessage(title, text, "");
                }
            });
        }

        @JavascriptInterface
        public void notifyChat(final String title, final String text, final String chatId) {
            runOnUiThread(new Runnable() {
                public void run() {
                    MainActivity.this.doNotifyMessage(title, text, chatId);
                }
            });
        }

        @JavascriptInterface
        public void clearChat(final String chatId) {
            runOnUiThread(new Runnable() {
                public void run() {
                    MainActivity.this.clearChat(chatId);
                }
            });
        }

        @JavascriptInterface
        public void notifyCall(final String title, final String text) {
            runOnUiThread(new Runnable() {
                public void run() {
                    MainActivity.this.doNotifyCall(title, text);
                }
            });
        }

        @JavascriptInterface
        public void clearCall() {
            runOnUiThread(new Runnable() {
                public void run() {
                    MainActivity.this.clearCall();
                }
            });
        }

        @JavascriptInterface
        public void vibrate(final String pattern) {
            vibrateNow(pattern);
        }

        @JavascriptInterface
        public void callAudio(final boolean on) {
            runOnUiThread(new Runnable() {
                public void run() {
                    MainActivity.this.callAudio(on);
                }
            });
        }

        @JavascriptInterface
        public void setSpeaker(final boolean on) {
            runOnUiThread(new Runnable() {
                public void run() {
                    MainActivity.this.setSpeaker(on);
                }
            });
        }

        @JavascriptInterface
        public void keepAlive() {
            runOnUiThread(new Runnable() {
                public void run() {
                    startKeepAlive();
                }
            });
        }

        @JavascriptInterface
        public void setPushSession(final String url, final String key,
                                   final String token, final String uid) {
            if (url == null || url.isEmpty() || token == null || token.isEmpty()) return;
            prefs.edit()
                    .putString("push_url", url)
                    .putString("push_key", key == null ? "" : key)
                    .putString("push_token", token)
                    .putString("push_uid", uid == null ? "" : uid)
                    .apply();
            runOnUiThread(new Runnable() {
                public void run() {
                    startKeepAlive();
                }
            });
        }

        @JavascriptInterface
        public void setPushRefresh(final String refresh) {
            prefs.edit().putString("push_refresh", refresh == null ? "" : refresh).apply();
        }

        @JavascriptInterface
        public void setActiveChat(final String chatId) {
            prefs.edit().putString("active_chat", chatId == null ? "" : chatId).apply();
        }

        @JavascriptInterface
        public void clearPushSession() {
            prefs.edit().remove("push_token").remove("push_refresh").remove("push_uid").remove("push_last").remove("active_chat").apply();
        }

        @JavascriptInterface
        public void requestNotifPerm() {
            runOnUiThread(new Runnable() {
                public void run() {
                    if (Build.VERSION.SDK_INT >= 33
                            && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                            != PackageManager.PERMISSION_GRANTED) {
                        requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIF);
                    } else if (!hasNotifPerm()) {
                        openNotifSettings();
                    }
                }
            });
        }

        @JavascriptInterface
        public boolean isForeground() {
            return inForeground;
        }

        @JavascriptInterface
        public boolean notifEnabled() {
            return hasNotifPerm();
        }

        @JavascriptInterface
        public void openNotifSettings() {
            runOnUiThread(new Runnable() {
                public void run() {
                    try {
                        Intent i;
                        if (Build.VERSION.SDK_INT >= 26) {
                            i = new Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS);
                            i.putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, getPackageName());
                        } else {
                            i = new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                            i.setData(Uri.parse("package:" + getPackageName()));
                        }
                        startActivity(i);
                    } catch (Exception ignored) {
                    }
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
    protected void onResume() {
        super.onResume();
        inForeground = true;
        foregroundFlag = true;
    }

    @Override
    protected void onPause() {
        inForeground = false;
        foregroundFlag = false;
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        if (web != null) web.destroy();
        pool.shutdownNow();
        super.onDestroy();
    }
}
