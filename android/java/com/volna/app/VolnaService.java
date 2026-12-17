package com.volna.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.BitmapFactory;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Build;
import android.os.IBinder;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Set;

/**
 * Держит процесс приложения живым в фоне и проверяет новые сообщения
 * через Supabase, показывая системные уведомления даже когда WebView
 * свёрнут или приложение закрыто.
 */
public class VolnaService extends Service {

    public static final int NOTIF_ID = 7;
    public static final String CHANNEL = "volna_service";
    public static final String CHANNEL_MSG = "volna_messages";
    public static final String MSG_GROUP = "volna_messages_group";
    public static final int NOTIF_ID_MSG = 705;
    private static final int NOTIF_ID_BASE = 10000;
    private static final long POLL_INTERVAL_MS = 15000L;

    private volatile boolean running = false;
    private Thread poller;
    private SharedPreferences prefs;
    private final Set<Integer> shownIds = new HashSet<>();

    @Override
    public void onCreate() {
        super.onCreate();
        prefs = getSharedPreferences("volna", MODE_PRIVATE);
        createChannels();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        createChannels();
        startForeground(NOTIF_ID, build());
        ensurePoller();
        return START_STICKY;
    }

    private void ensurePoller() {
        if (running) return;
        running = true;
        poller = new Thread(new Runnable() {
            public void run() {
                while (running) {
                    try {
                        String token = prefs.getString("push_token", "");
                        if (!token.isEmpty()) pollOnce();
                    } catch (Exception ignored) {
                    }
                    try {
                        Thread.sleep(POLL_INTERVAL_MS);
                    } catch (InterruptedException e) {
                        break;
                    }
                }
            }
        }, "volna-push-poller");
        poller.setDaemon(true);
        poller.start();
    }

    private String post(String url, String key, String token, String body) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(10000);
        c.setReadTimeout(15000);
        c.setRequestMethod("POST");
        c.setRequestProperty("Content-Type", "application/json");
        c.setRequestProperty("apikey", key);
        c.setRequestProperty("Authorization", "Bearer " + token);
        c.setDoOutput(true);
        byte[] out = body.getBytes(StandardCharsets.UTF_8);
        OutputStream os = c.getOutputStream();
        os.write(out);
        os.close();
        int code = c.getResponseCode();
        InputStream is = code >= 400 ? c.getErrorStream() : c.getInputStream();
        StringBuilder sb = new StringBuilder();
        if (is != null) {
            BufferedReader br = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8));
            String line;
            while ((line = br.readLine()) != null) sb.append(line);
            br.close();
        }
        c.disconnect();
        if (code < 200 || code >= 300) throw new Exception("HTTP " + code);
        return sb.toString();
    }

    private String readAll(InputStream is) throws Exception {
        StringBuilder sb = new StringBuilder();
        if (is != null) {
            BufferedReader br = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8));
            String line;
            while ((line = br.readLine()) != null) sb.append(line);
            br.close();
        }
        return sb.toString();
    }

    private boolean refreshSession(String base, String key) {
        String refresh = prefs.getString("push_refresh", "");
        if (refresh == null || refresh.isEmpty()) return false;
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(base + "/auth/v1/token?grant_type=refresh_token").openConnection();
            c.setConnectTimeout(10000);
            c.setReadTimeout(15000);
            c.setRequestMethod("POST");
            c.setRequestProperty("Content-Type", "application/json");
            c.setRequestProperty("apikey", key);
            c.setRequestProperty("Authorization", "Bearer " + key);
            c.setDoOutput(true);
            String body = "{\"refresh_token\":" + JSONObject.quote(refresh) + "}";
            OutputStream os = c.getOutputStream();
            os.write(body.getBytes(StandardCharsets.UTF_8));
            os.close();
            int code = c.getResponseCode();
            InputStream is = code >= 400 ? c.getErrorStream() : c.getInputStream();
            String resp = readAll(is);
            if (code >= 200 && code < 300) {
                JSONObject j = new JSONObject(resp);
                String at = j.optString("access_token", "");
                String rt = j.optString("refresh_token", refresh);
                if (!at.isEmpty()) {
                    prefs.edit().putString("push_token", at).putString("push_refresh", rt).apply();
                    return true;
                }
            }
        } catch (Exception ignored) {
        } finally {
            if (c != null) c.disconnect();
        }
        return false;
    }

    private String rpc(String base, String key, String path, String body) throws Exception {
        Exception last = null;
        for (int attempt = 0; attempt < 2; attempt++) {
            String token = prefs.getString("push_token", "");
            if (token == null || token.isEmpty()) throw new Exception("no token");
            try {
                return post(base + path, key, token, body);
            } catch (Exception e) {
                last = e;
                String msg = String.valueOf(e.getMessage());
                if (attempt == 0 && (msg.contains("HTTP 401") || msg.contains("HTTP 403"))) {
                    if (refreshSession(base, key)) continue;
                }
                break;
            }
        }
        throw last == null ? new Exception("rpc failed") : last;
    }

    private void pollOnce() {
        String base = prefs.getString("push_url", "");
        String key = prefs.getString("push_key", "");
        String token = prefs.getString("push_token", "");
        if (base == null || base.isEmpty() || token == null || token.isEmpty()) return;
        base = base.replaceAll("/+$", "");
        long last = prefs.getLong("push_last", -1L);

        if (last < 0) {
            try {
                String r = rpc(base, key, "/rest/v1/rpc/notifications_max_id", "{}");
                long mx = Long.parseLong(r.trim());
                long start = Math.max(0L, mx - 5);
                prefs.edit().putLong("push_last", start).apply();
            } catch (Exception ignored) {
            }
            return;
        }

        try {
            String r = rpc(base, key, "/rest/v1/rpc/notifications_poll", "{\"p_after\":" + last + "}");
            if (r == null || r.trim().isEmpty()) return;
            JSONArray arr = new JSONArray(r);
            long maxId = last;
            boolean fg = MainActivity.isForegroundNow();
            String activeChat = prefs.getString("active_chat", "");
            for (int i = 0; i < arr.length(); i++) {
                JSONObject m = arr.optJSONObject(i);
                if (m == null) continue;
                long id = m.optLong("id", 0L);
                if (id > maxId) maxId = id;
                String cid = m.optString("chat_id", "");
                if (fg && !cid.isEmpty() && cid.equals(activeChat)) continue;
                String title = m.optString("chat_title", "Волна");
                String author = m.optString("author", "");
                String bodyText = m.optString("body", "Новое сообщение");
                String text = author.isEmpty() ? bodyText : author + ": " + bodyText;
                Integer nid = Integer.valueOf(notifId(cid));
                if (shownIds.contains(nid)) {
                    nmCancel(nid);
                }
                shownIds.add(nid);
                notifyMessage(title, text, cid);
            }
            if (maxId != last) prefs.edit().putLong("push_last", maxId).apply();
        } catch (Exception ignored) {
        }
    }

    private void nmCancel(int id) {
        try {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.cancel(id);
        } catch (Exception ignored) {
        }
    }

    private int notifId(String chatId) {
        if (chatId == null || chatId.isEmpty()) return NOTIF_ID_BASE;
        return NOTIF_ID_BASE + ((chatId.hashCode() & 0x7fffffff) % 90000);
    }

    private boolean hasPerm() {
        return Build.VERSION.SDK_INT < 33
                || checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED;
    }

    private void notifyMessage(String title, String text, String chatId) {
        if (!hasPerm()) return;
        try {
            int id = notifId(chatId);
            Intent i = new Intent(this, MainActivity.class);
            i.putExtra("chat_id", chatId);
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
                    .setGroup(MSG_GROUP)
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
                    .setGroup(MSG_GROUP)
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

    private void createChannels() {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        NotificationChannel ch = new NotificationChannel(
                CHANNEL, "Фоновая работа", NotificationManager.IMPORTANCE_MIN);
        ch.setDescription("Приложение остаётся на связи для сообщений и звонков");
        ch.setShowBadge(false);
        nm.createNotificationChannel(ch);

        NotificationChannel msg = new NotificationChannel(
                CHANNEL_MSG, "Сообщения", NotificationManager.IMPORTANCE_HIGH);
        msg.setDescription("Новые сообщения в чатах");
        AudioAttributes a = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build();
        msg.setSound(Uri.parse("content://settings/system/notification_sound"), a);
        msg.enableVibration(true);
        nm.createNotificationChannel(msg);
    }

    private Notification build() {
        Intent open = new Intent(this, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_NEW_TASK);
        int pf = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= 23) pf |= PendingIntent.FLAG_IMMUTABLE;
        PendingIntent pi = PendingIntent.getActivity(this, 0, open, pf);

        Notification.Builder b = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(this, CHANNEL)
                : new Notification.Builder(this);
        b.setSmallIcon(android.R.drawable.stat_notify_chat)
                .setContentTitle("Волна на связи")
                .setContentText("Сообщения и звонки приходят в фоне")
                .setContentIntent(pi)
                .setOngoing(true)
                .setPriority(Notification.PRIORITY_MIN);
        if (Build.VERSION.SDK_INT >= 26) b.setChannelId(CHANNEL);
        return b.build();
    }

    @Override
    public void onDestroy() {
        running = false;
        if (poller != null) poller.interrupt();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
