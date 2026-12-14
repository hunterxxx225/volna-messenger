// Edge Function: web push (подписки и доставка уведомлений по новым сообщениям).
// digest вызывает cron с заголовком x-push-token.

import webpush from "npm:web-push@3.6.7";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-push-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" }
  });
}

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY") || SERVICE;
const VAPID_PUBLIC = Deno.env.get("VAPID_PUBLIC") || "";
const VAPID_PRIVATE = Deno.env.get("VAPID_PRIVATE") || "";
const PUSH_TOKEN = Deno.env.get("PUSH_TOKEN") || "";

if (VAPID_PUBLIC && VAPID_PRIVATE) {
  try {
    webpush.setVapidDetails("mailto:admin@volna.app", VAPID_PUBLIC, VAPID_PRIVATE);
  } catch (_e) { /* настройки проверим при отправке */ }
}

function rest(path: string, init: RequestInit = {}) {
  return fetch(SB_URL + "/rest/v1/" + path, {
    ...init,
    headers: {
      apikey: SERVICE,
      Authorization: "Bearer " + SERVICE,
      "Content-Type": "application/json",
      ...(init.headers || {})
    }
  }).then(async (r) => {
    const text = await r.text();
    try { return JSON.parse(text); } catch (_e) { return text; }
  });
}

async function currentUser(req: Request) {
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return null;
  const r = await fetch(SB_URL + "/auth/v1/user", {
    headers: { apikey: ANON, Authorization: "Bearer " + token }
  });
  if (!r.ok) return null;
  return await r.json();
}

function preview(kind: string, text: string | null) {
  if (kind === "photo") return "📷 Фото";
  if (kind === "video") return "🎬 Видео";
  if (kind === "video_note") return "⭕ Кружок";
  if (kind === "voice") return "🎤 Голосовое";
  if (kind === "file") return "📎 Файл";
  if (kind === "poll") return "📊 Опрос";
  if (kind === "sticker") return "😊 Стикер";
  return String(text || "").slice(0, 120);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Метод не поддерживается" }, 405);

  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch (_e) { body = {}; }
  const action = String(body.action || "key");

  if (action === "key") return json({ key: VAPID_PUBLIC });

  if (action === "subscribe") {
    const user = await currentUser(req);
    if (!user) return json({ error: "Нужен вход" }, 401);
    const sub = body.subscription as Record<string, unknown> | undefined;
    const endpoint = String((sub && sub.endpoint) || "");
    const keys = (sub && sub.keys) as Record<string, unknown> | undefined;
    if (!endpoint || !keys || !keys.p256dh || !keys.auth) {
      return json({ error: "Некорректная подписка" }, 400);
    }
    const ua = String((body.ua as string) || req.headers.get("user-agent") || "").slice(0, 200);
    const res = await rest("push_subs?on_conflict=endpoint", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify({
        user_id: user.id,
        endpoint,
        p256dh: String(keys.p256dh),
        auth: String(keys.auth),
        ua
      })
    });
    if (res && typeof res === "object" && !Array.isArray(res) && (res as Record<string, unknown>).message) {
      return json({ error: String((res as Record<string, unknown>).message) }, 400);
    }
    return json({ ok: true });
  }

  if (action === "unsubscribe") {
    const user = await currentUser(req);
    if (!user) return json({ error: "Нужен вход" }, 401);
    const endpoint = String(body.endpoint || "");
    if (endpoint) {
      await rest("push_subs?endpoint=eq." + encodeURIComponent(endpoint) + "&user_id=eq." + user.id, {
        method: "DELETE"
      });
    } else {
      await rest("push_subs?user_id=eq." + user.id, { method: "DELETE" });
    }
    return json({ ok: true });
  }

  if (action === "test") {
    const user = await currentUser(req);
    if (!user) return json({ error: "Нужен вход" }, 401);
    const subs = await rest("push_subs?user_id=eq." + user.id + "&select=*");
    let sent = 0;
    for (const s of Array.isArray(subs) ? subs : []) {
      try {
        await webpush.sendNotification({
          endpoint: s.endpoint,
          keys: { p256dh: s.p256dh, auth: s.auth }
        }, JSON.stringify({
          title: "Волна",
          body: "Уведомления работают",
          chatId: null,
          tag: "volna-test"
        }));
        sent++;
      } catch (_e) { /* пропускаем битую подписку */ }
    }
    return json({ ok: true, sent });
  }

  if (action === "digest") {
    const got = String(req.headers.get("x-push-token") || "");
    if (!PUSH_TOKEN || got !== PUSH_TOKEN) return json({ error: "Нет доступа" }, 403);

    const cutoff = new Date(Date.now() - 150000).toISOString();
    const msgs = await rest(
      "messages?created_at=gte." + cutoff +
      "&deleted=eq.false&select=id,chat_id,user_id,kind,text,created_at&order=id.desc&limit=200"
    );
    const list = Array.isArray(msgs) ? msgs as Record<string, unknown>[] : [];
    if (!list.length) return json({ ok: true, sent: 0 });

    // по одному (последнему) сообщению на чат
    const byChat = new Map<string, Record<string, unknown>>();
    for (const m of list) {
      const cid = String(m.chat_id);
      if (!byChat.has(cid)) byChat.set(cid, m);
    }
    const chatIds = [...byChat.keys()];
    const ids = [...byChat.values()].map(m => Number(m.id));

    const members = await rest("chat_members?chat_id=in.(" + chatIds.join(",") + ")&select=chat_id,user_id");
    const chats = await rest("chats?id=in.(" + chatIds.join(",") + ")&select=id,title,type");
    const profs = await rest("profiles?select=id,display_name,push_enabled");
    const sentRows = await rest("push_sent?message_id=in.(" + ids.join(",") + ")&select=message_id,user_id");

    const chatById = new Map<string, Record<string, unknown>>();
    (Array.isArray(chats) ? chats : []).forEach((c: Record<string, unknown>) => chatById.set(String(c.id), c));
    const profById = new Map<string, Record<string, unknown>>();
    (Array.isArray(profs) ? profs : []).forEach((p: Record<string, unknown>) => profById.set(String(p.id), p));
    const membersByChat = new Map<string, string[]>();
    (Array.isArray(members) ? members : []).forEach((m: Record<string, unknown>) => {
      const cid = String(m.chat_id);
      const arr = membersByChat.get(cid) || [];
      arr.push(String(m.user_id));
      membersByChat.set(cid, arr);
    });
    const already = new Set<string>();
    (Array.isArray(sentRows) ? sentRows : []).forEach((r: Record<string, unknown>) => {
      already.add(String(r.message_id) + ":" + String(r.user_id));
    });

    const needUserIds = new Set<string>();
    for (const [cid, m] of byChat) {
      for (const uid of membersByChat.get(cid) || []) {
        if (uid !== String(m.user_id) && !already.has(String(m.id) + ":" + uid)) needUserIds.add(uid);
      }
    }
    if (!needUserIds.size) return json({ ok: true, sent: 0 });

    const subs = await rest("push_subs?user_id=in.(" + [...needUserIds].join(",") + ")&select=*");
    const subsByUser = new Map<string, Record<string, unknown>[]>();
    (Array.isArray(subs) ? subs : []).forEach((s: Record<string, unknown>) => {
      const uid = String(s.user_id);
      const arr = subsByUser.get(uid) || [];
      arr.push(s);
      subsByUser.set(uid, arr);
    });

    let sent = 0;
    const logRows: { message_id: number; user_id: string }[] = [];

    for (const [cid, m] of byChat) {
      const chat = chatById.get(cid) || {};
      const author = profById.get(String(m.user_id)) || {};
      const title = chat.type === "dm"
        ? String(author.display_name || "Волна")
        : String(chat.title || (chat.type === "channel" ? "Канал" : "Группа"));
      const text = preview(String(m.kind), m.text as string | null);

      for (const uid of membersByChat.get(cid) || []) {
        if (uid === String(m.user_id)) continue;
        if (already.has(String(m.id) + ":" + uid)) continue;
        const prof = profById.get(uid);
        if (prof && prof.push_enabled === false) continue;

        const userSubs = subsByUser.get(uid) || [];
        if (!userSubs.length) continue;

        let delivered = false;
        for (const s of userSubs) {
          try {
            await webpush.sendNotification({
              endpoint: String(s.endpoint),
              keys: { p256dh: String(s.p256dh), auth: String(s.auth) }
            }, JSON.stringify({
              title,
              body: text,
              chatId: cid,
              tag: "chat-" + cid,
              ts: Date.now()
            }), { TTL: 3600, urgency: "high" });
            delivered = true;
          } catch (e) {
            const code = (e as { statusCode?: number }).statusCode || 0;
            if (code === 404 || code === 410) {
              await rest("push_subs?id=eq." + s.id, { method: "DELETE" });
            }
          }
        }
        if (delivered) {
          sent++;
          logRows.push({ message_id: Number(m.id), user_id: uid });
        }
      }
    }

    if (logRows.length) {
      await rest("push_sent?on_conflict=message_id,user_id", {
        method: "POST",
        headers: { Prefer: "resolution=ignore-duplicates,return=minimal" },
        body: JSON.stringify(logRows)
      });
    }

    return json({ ok: true, sent });
  }

  return json({ error: "Неизвестное действие" }, 400);
});
