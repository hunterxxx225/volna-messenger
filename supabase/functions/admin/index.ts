// Edge Function: админка (пользователи, чаты, сообщения, бан, сброс устройства).
// Пароль хранится в секретах функции: ADMIN_PASSWORD.

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-admin-password',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' }
  });
}

const SB_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ADMIN_PASSWORD = Deno.env.get('ADMIN_PASSWORD') || 'loxi1029';
const ADMIN_USER = Deno.env.get('ADMIN_USER') || 'hunterxxx';
const ANON = Deno.env.get('SUPABASE_ANON_KEY') || SERVICE;

function rest(path: string, init: RequestInit = {}) {
  return fetch(SB_URL + '/rest/v1/' + path, {
    ...init,
    headers: {
      apikey: SERVICE,
      Authorization: 'Bearer ' + SERVICE,
      'Content-Type': 'application/json',
      ...(init.headers || {})
    }
  }).then(r => r.json().catch(() => null));
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Метод не поддерживается' }, 405);

  // 1) вызывающий должен быть владельцем аккаунта hunterxxx
  const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token) return json({ error: 'Нужен вход' }, 401);

  const userRes = await fetch(SB_URL + '/auth/v1/user', {
    headers: { apikey: ANON, Authorization: 'Bearer ' + token }
  });
  if (!userRes.ok) return json({ error: 'Сессия недействительна' }, 401);
  const authUser = await userRes.json();

  const profRows = await rest('profiles?id=eq.' + authUser.id + '&select=username');
  const username = Array.isArray(profRows) && profRows[0] ? String(profRows[0].username) : '';
  if (username !== ADMIN_USER) return json({ error: 'Админка доступна только владельцу' }, 403);

  // 2) и знать пароль (в теле запроса — чтобы работали любые символы; заголовок как запасной вариант)
  let body: {
    action?: string; user_id?: string; banned?: boolean; chat_id?: string;
    badge?: string; on?: boolean; days?: number; admin_password?: string;
  } = {};
  try { body = await req.json(); } catch (_e) { body = {}; }

  const got = String(body.admin_password || req.headers.get('x-admin-password') || '').trim();
  if (!got || got !== ADMIN_PASSWORD) return json({ error: 'Неверный пароль администратора' }, 403);

  const action = String(body.action || 'ping');

  if (action === 'ping') return json({ ok: true });

  if (action === 'users') {
    const users = await rest('profiles?select=id,username,display_name,email,banned,device_id,last_seen,badges,premium,premium_until&order=created_at.asc');
    const list = (users || []).map((u: Record<string, unknown>) => ({
      id: u.id,
      username: u.username,
      name: u.display_name,
      email: u.email || null,
      banned: !!u.banned,
      badges: u.badges || '',
      premium: !!u.premium,
      device: u.device_id ? String(u.device_id).slice(0, 10) : '',
      online: u.last_seen ? (Date.now() - new Date(String(u.last_seen)).getTime() < 60000) : false
    }));
    return json({ users: list });
  }

  if (action === 'premium') {
    const uid = String(body.user_id || '');
    const days = Number(body.days || 0);
    if (!uid) return json({ error: 'Не указан пользователь' }, 400);
    if (days <= 0) {
      await rest('profiles?id=eq.' + uid, {
        method: 'PATCH',
        body: JSON.stringify({ premium: false, premium_until: null })
      });
      return json({ ok: true, premium: false });
    }
    const until = new Date(Date.now() + days * 86400000).toISOString();
    await rest('profiles?id=eq.' + uid, {
      method: 'PATCH',
      body: JSON.stringify({ premium: true, premium_until: until })
    });
    return json({ ok: true, premium: true, until });
  }

  if (action === 'vipcode') {
    const days = Number(body.days || 0);
    if (days <= 0) return json({ error: 'Неверный срок' }, 400);
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = 'VIP';
    for (let i = 0; i < 8; i++) code += chars[Math.floor(Math.random() * chars.length)];
    await rest('vip_codes', {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({ code: code, days: days })
    });
    return json({ code, days });
  }

  if (action === 'badge') {
    const uid = String(body.user_id || '');
    const badge = String(body.badge || '');
    const on = !!body.on;
    if (!uid || ['owner', 'verified'].indexOf(badge) < 0) {
      return json({ error: 'Неверные данные' }, 400);
    }
    const rows = await rest('profiles?id=eq.' + uid + '&select=badges');
    const cur = Array.isArray(rows) && rows[0] ? String((rows[0] as Record<string, unknown>).badges || '') : '';
    let list = cur.split(',').filter(Boolean);
    if (on && list.indexOf(badge) < 0) list.push(badge);
    if (!on) list = list.filter(b => b !== badge);
    const joined = list.join(',');
    await rest('profiles?id=eq.' + uid, { method: 'PATCH', body: JSON.stringify({ badges: joined }) });
    return json({ ok: true, badges: joined });
  }

  if (action === 'chats') {
    const chats = await rest('chats?select=id,type,title,created_at&order=created_at.desc');
    const members = await rest('chat_members?select=chat_id,user_id');
    const profs = await rest('profiles?select=id,display_name');
    const nameById = new Map<string, string>();
    (profs || []).forEach((p: Record<string, unknown>) => {
      nameById.set(String(p.id), String(p.display_name || ''));
    });
    const counts = await rest('messages?select=chat_id');
    const byChat = new Map<string, string[]>();
    (members || []).forEach((m: Record<string, unknown>) => {
      const arr = byChat.get(String(m.chat_id)) || [];
      const nm = nameById.get(String(m.user_id));
      if (nm) arr.push(nm);
      byChat.set(String(m.chat_id), arr);
    });
    const msgCount = new Map<string, number>();
    (counts || []).forEach((m: Record<string, unknown>) => {
      const k = String(m.chat_id);
      msgCount.set(k, (msgCount.get(k) || 0) + 1);
    });
    const list = (chats || []).map((c: Record<string, unknown>) => {
      const names = byChat.get(String(c.id)) || [];
      return {
        id: c.id,
        title: c.title || names.slice(0, 3).join(', ') || 'Чат',
        members: names.length,
        msgs: msgCount.get(String(c.id)) || 0
      };
    });
    return json({ chats: list });
  }

  if (action === 'messages') {
    const cid = String(body.chat_id || '');
    if (!cid) return json({ error: 'Не указан чат' }, 400);
    const rows = await rest(
      'messages?chat_id=eq.' + cid +
      '&select=id,user_id,kind,text,media_url,duration,created_at,deleted&order=id.desc&limit=200'
    );
    const profs = await rest('profiles?select=id,display_name');
    const nameById = new Map<string, string>();
    (profs || []).forEach((p: Record<string, unknown>) => {
      nameById.set(String(p.id), String(p.display_name || ''));
    });
    const list = (rows || []).reverse().map((m: Record<string, unknown>) => ({
      id: m.id,
      user_id: m.user_id,
      author: nameById.get(String(m.user_id)) || '—',
      kind: m.kind,
      text: m.text || '',
      media: m.media_url || '',
      duration: m.duration || 0,
      ts: Date.parse(String(m.created_at)),
      deleted: !!m.deleted
    }));
    return json({ messages: list });
  }

  if (action === 'ban') {
    const uid = String(body.user_id || '');
    if (!uid) return json({ error: 'Не указан пользователь' }, 400);
    await rest('profiles?id=eq.' + uid, {
      method: 'PATCH',
      body: JSON.stringify({ banned: !!body.banned })
    });
    return json({ ok: true, banned: !!body.banned });
  }

  if (action === 'device-reset') {
    const uid = String(body.user_id || '');
    if (!uid) return json({ error: 'Не указан пользователь' }, 400);
    await rest('profiles?id=eq.' + uid, {
      method: 'PATCH',
      body: JSON.stringify({ device_id: null })
    });
    return json({ ok: true });
  }

  return json({ error: 'Неизвестное действие' }, 400);
});
