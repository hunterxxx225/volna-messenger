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
    order_id?: number; paid_amount?: number | null; message_id?: number;
    revoke?: boolean; report_id?: number; status?: string;
    amount?: number; request_id?: number; approve?: boolean; gift_code?: string;
    frame_code?: string; title?: string; username?: string; is_private?: boolean; is_official?: boolean;
    listing_id?: number; on?: boolean; verified?: boolean;
  } = {};
  try { body = await req.json(); } catch (_e) { body = {}; }

  const got = String(body.admin_password || req.headers.get('x-admin-password') || '').trim();
  if (!got || got !== ADMIN_PASSWORD) return json({ error: 'Неверный пароль администратора' }, 403);

  const action = String(body.action || 'ping');

  if (action === 'ping') return json({ ok: true });

  if (action === 'users') {
    const users = await rest('profiles?select=id,username,display_name,color,email,banned,device_id,last_seen,badges,premium,premium_until,created_at,coins,frame,beta,beta_pending&order=created_at.asc');
    const list = (users || []).map((u: Record<string, unknown>) => ({
      id: u.id,
      username: u.username,
      name: u.display_name,
      color: u.color || '',
      email: u.email || null,
      banned: !!u.banned,
      badges: u.badges || '',
      premium: !!u.premium && (!u.premium_until || new Date(String(u.premium_until)).getTime() > Date.now()),
      premium_until: u.premium_until || null,
      created_at: u.created_at ? Date.parse(String(u.created_at)) : null,
      coins: Number(u.coins || 0),
      frame: u.frame || '',
      beta: !!u.beta,
      beta_pending: !!u.beta_pending && !u.beta,
      device: u.device_id ? String(u.device_id).slice(0, 10) : '',
      online: u.last_seen ? (Date.now() - new Date(String(u.last_seen)).getTime() < 60000) : false
    }));
    return json({ users: list });
  }

  if (action === 'stats') {
    const [users, chats, messages, vipRows, openOrders, paidOrders, settings, secrets, prof] = await Promise.all([
      rest('profiles?select=id&limit=5000'),
      rest('chats?select=id&limit=5000'),
      rest('messages?select=id&deleted=eq.false&limit=20000'),
      rest('profiles?select=id,premium_until&premium=eq.true&limit=5000'),
      rest('premium_orders?select=id&status=in.(pending,review)&limit=5000'),
      rest('premium_orders?select=id&status=eq.paid&limit=5000'),
      rest('payment_settings?id=eq.1&select=yoomoney_wallet,donationalerts_link'),
      rest('payment_secrets?id=eq.1&select=donationalerts_token,da_refresh_token,da_expires_at'),
      rest('profiles?select=username&username=eq.' + encodeURIComponent(ADMIN_USER))
    ]);
    const s = Array.isArray(settings) && settings[0] ? settings[0] as Record<string, unknown> : {};
    const sc = Array.isArray(secrets) && secrets[0] ? secrets[0] as Record<string, unknown> : {};
    const token = String(sc.donationalerts_token || '');
    return json({
      users: (users || []).length,
      chats: (chats || []).length,
      messages: (messages || []).length,
      vip: (vipRows || []).filter((v: Record<string, unknown>) => !v.premium_until || new Date(String(v.premium_until)).getTime() > Date.now()).length,
      orders_open: (openOrders || []).length,
      orders_paid: (paidOrders || []).length,
      pay_link: String(s.donationalerts_link || ''),
      pay_wallet: String(s.yoomoney_wallet || ''),
      da_token: token.length > 0,
      da_until: sc.da_expires_at || null,
      da_refreshed: String(sc.da_refresh_token || '').length > 0,
      admin: Array.isArray(prof) && prof[0] ? String((prof[0] as Record<string, unknown>).username) : ''
    });
  }

  if (action === 'events') {
    const rows = await rest('pay_events?select=id,event,detail,created_at&order=id.desc&limit=20');
    return json({ events: rows || [] });
  }

  if (action === 'reports') {
    const rows = await rest('reports?select=*&order=created_at.desc&limit=100');
    const list = Array.isArray(rows) ? rows as Record<string, unknown>[] : [];
    const mids = list.map(r => Number(r.message_id || 0)).filter(Boolean);
    const msgs = mids.length ? await rest('messages?select=id,text,user_id,chat_id,deleted&id=in.(' + mids.join(',') + ')') : [];
    const mById = new Map<number, Record<string, unknown>>();
    (Array.isArray(msgs) ? msgs : []).forEach((m: Record<string, unknown>) => mById.set(Number(m.id), m));
    const profs = await rest('profiles?select=id,username,display_name,banned');
    const pById = new Map<string, Record<string, unknown>>();
    (Array.isArray(profs) ? profs : []).forEach((p: Record<string, unknown>) => pById.set(String(p.id), p));
    const chats = await rest('chats?select=id,title,type');
    const cById = new Map<string, Record<string, unknown>>();
    (Array.isArray(chats) ? chats : []).forEach((c: Record<string, unknown>) => cById.set(String(c.id), c));

    return json({ reports: list.map((r: Record<string, unknown>) => {
      const mid = Number(r.message_id || 0);
      const m = mById.get(mid) || {};
      const author = pById.get(String(m.user_id || ''));
      const reporter = pById.get(String(r.reporter_id || ''));
      const chat = cById.get(String(r.chat_id || m.chat_id || ''));
      return {
        id: Number(r.id),
        message_id: mid,
        status: r.status,
        kind: r.kind || 'message',
        contact: r.contact || '',
        target_user: r.target_user || null,
        meta: r.meta || null,
        reason: r.reason,
        created_at: r.created_at ? Date.parse(String(r.created_at)) : null,
        text: String(m.text || ''),
        deleted: !!m.deleted,
        author_id: m.user_id || null,
        author: author ? (author.display_name || author.username) : '',
        reporter: reporter ? (reporter.display_name || reporter.username) : '',
        chat_title: chat ? (chat.title || chat.type) : ''
      };
    }) });
  }

  if (action === 'report-resolve') {
    const rid = Number(body.report_id || 0);
    if (!rid) return json({ error: 'Не указана жалоба' }, 400);
    const status = String(body.status || 'done');
    if (['done', 'rejected', 'new'].indexOf(status) < 0) return json({ error: 'Неверный статус' }, 400);
    await rest('reports?id=eq.' + rid, {
      method: 'PATCH',
      body: JSON.stringify({ status })
    });
    return json({ ok: true });
  }


  if (action === 'gift') {
    const uid = String(body.user_id || '');
    const code = String(body.gift_code || '').trim().toLowerCase();
    if (!uid || !code) return json({ error: 'Укажите пользователя и подарок' }, 400);
    const r = await rest('rpc/admin_grant_gift', {
      method: 'POST',
      body: JSON.stringify({ p_uid: uid, p_code: code, p_from: null })
    });
    if (r && (r as Record<string, unknown>).message) {
      return json({ error: String((r as Record<string, unknown>).message) }, 400);
    }
    return json({ ok: true, gift_id: Array.isArray(r) ? r[0] : r });
  }

  if (action === 'dashboard') {
    const r = await rest('rpc/admin_dashboard', { method: 'POST', body: '{}' });
    if (r && (r as Record<string, unknown>).message) {
      return json({ error: String((r as Record<string, unknown>).message) }, 400);
    }
    return json({ dashboard: r });
  }

  if (action === 'coins') {
    const uid = String(body.user_id || '');
    const amount = Number(body.amount || 0);
    if (!uid) return json({ error: 'Не указан пользователь' }, 400);
    if (!amount) return json({ error: 'Сумма не указана' }, 400);

    const rows = await rest('profiles?id=eq.' + uid + '&select=coins');
    const row = Array.isArray(rows) && rows[0] ? rows[0] as Record<string, unknown> : null;
    if (!row) return json({ error: 'Пользователь не найден' }, 404);

    const next = Math.max(0, Number(row.coins || 0) + amount);
    const upd = await rest('profiles?id=eq.' + uid, {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({ coins: next })
    });
    if (upd && typeof upd === 'object' && !Array.isArray(upd) && (upd as Record<string, unknown>).message) {
      return json({ error: String((upd as Record<string, unknown>).message) }, 400);
    }

    return json({ ok: true, coins: next });
  }

  if (action === 'gift') {
    const uid = String(body.user_id || '');
    const code = String(body.gift_code || '').trim().toLowerCase();
    if (!uid || !code) return json({ error: 'Укажите пользователя и подарок' }, 400);

    const gifts = await rest('gifts?code=eq.' + encodeURIComponent(code) + '&select=id');
    const gift = Array.isArray(gifts) && gifts[0] ? gifts[0] as Record<string, unknown> : null;
    if (!gift) return json({ error: 'Такого подарка нет: ' + code }, 404);

    const ins = await rest('gift_sends', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({ gift_id: gift.id, from_id: null, to_id: uid })
    });
    if (ins && typeof ins === 'object' && !Array.isArray(ins) && (ins as Record<string, unknown>).message) {
      return json({ error: String((ins as Record<string, unknown>).message) }, 400);
    }
    const sendRow = Array.isArray(ins) && ins[0] ? ins[0] as Record<string, unknown> : null;

    if (sendRow) {
      await rest('gift_log', {
        method: 'POST',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ gift_send_id: sendRow.id, from_id: null, to_id: uid, kind: 'admin' })
      });
    }

    return json({ ok: true, gift_id: sendRow ? sendRow.id : null, code });
  }

  if (action === 'beta') {
    const rows = await rest('beta_requests?select=*&order=created_at.desc&limit=200');
    const profs = await rest('profiles?select=id,username,display_name,beta');
    const byId = new Map<string, Record<string, unknown>>();
    (Array.isArray(profs) ? profs : []).forEach((p: Record<string, unknown>) => byId.set(String(p.id), p));
    return json({ requests: (Array.isArray(rows) ? rows : []).map((r: Record<string, unknown>) => {
      const p = byId.get(String(r.user_id || '')) || {};
      return {
        id: Number(r.id),
        user_id: r.user_id,
        username: p.username || '',
        name: p.display_name || '',
        contact: r.contact || '',
        about: r.about || '',
        status: r.status,
        beta: !!p.beta,
        site: !r.user_id,
        created_at: r.created_at ? Date.parse(String(r.created_at)) : null
      };
    }) });
  }

  if (action === 'beta-decide') {
    const rid = Number(body.request_id || 0);
    const approve = !!body.approve;
    if (!rid) return json({ error: 'Не указана заявка' }, 400);
    const rows = await rest('beta_requests?id=eq.' + rid + '&select=user_id');
    const row = Array.isArray(rows) && rows[0] ? rows[0] as Record<string, unknown> : null;
    if (!row) return json({ error: 'Заявка не найдена' }, 404);
    await rest('beta_requests?id=eq.' + rid, {
      method: 'PATCH',
      body: JSON.stringify({ status: approve ? 'approved' : 'rejected' })
    });
    if (row.user_id) {
      await rest('profiles?id=eq.' + row.user_id, {
        method: 'PATCH',
        body: JSON.stringify(approve ? { beta: true, beta_pending: false } : { beta: false, beta_pending: true })
      });
    }
    return json({ ok: true });
  }

  if (action === 'orders') {
    const rows = await rest('premium_orders?select=*&order=created_at.desc&limit=200');
    const profs = await rest('profiles?select=id,username,display_name');
    const byId = new Map<string, Record<string, unknown>>();
    (profs || []).forEach((p: Record<string, unknown>) => byId.set(String(p.id), p));
    const list = (rows || []).map((o: Record<string, unknown>) => {
      const p = byId.get(String(o.user_id)) || {};
      return {
        id: Number(o.id),
        user_id: o.user_id,
        username: p.username || '',
        name: p.display_name || '',
        plan: o.plan,
        days: Number(o.days || 0),
        amount: Number(o.amount || 0),
        status: o.status,
        created_at: o.created_at ? Date.parse(String(o.created_at)) : null,
        paid_via: o.paid_via || '',
        paid_amount: o.paid_amount == null ? null : Number(o.paid_amount),
        paid_at: o.paid_at ? Date.parse(String(o.paid_at)) : null,
        txn: o.txn || ''
      };
    });
    return json({ orders: list });
  }

  if (action === 'order-confirm') {
    const oid = Number(body.order_id || 0);
    if (!oid) return json({ error: 'Не указан заказ' }, 400);
    const paid = body.paid_amount == null ? null : Number(body.paid_amount);
    const r = await rest('rpc/confirm_order_payment', {
      method: 'POST',
      body: JSON.stringify({ p_order: oid, p_provider: 'manual', p_txn: null, p_paid_amount: paid })
    });
    const row = Array.isArray(r) && r[0] ? r[0] as Record<string, unknown> : null;
    if (r && !Array.isArray(r) && (r as Record<string, unknown>).message) {
      return json({ error: String((r as Record<string, unknown>).message) }, 400);
    }
    if (!row || !row.ok) return json({ error: String((row && row.reason) || 'Не удалось подтвердить') }, 400);
    return json({ ok: true, until: row.until, reason: row.reason });
  }

  if (action === 'order-cancel') {
    const oid = Number(body.order_id || 0);
    if (!oid) return json({ error: 'Не указан заказ' }, 400);
    const rows = await rest('premium_orders?id=eq.' + oid + '&select=status');
    const cur = Array.isArray(rows) && rows[0] ? String((rows[0] as Record<string, unknown>).status) : '';
    if (cur === 'paid') return json({ error: 'Заказ уже оплачен' }, 400);
    await rest('premium_orders?id=eq.' + oid, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'cancelled', updated_at: new Date().toISOString() })
    });
    return json({ ok: true });
  }

  if (action === 'msg-delete') {
    const mid = Number(body.message_id || 0);
    if (!mid) return json({ error: 'Не указано сообщение' }, 400);
    await rest('messages?id=eq.' + mid, {
      method: 'PATCH',
      body: JSON.stringify({ deleted: true, text: null, media_url: null })
    });
    return json({ ok: true });
  }

  if (action === 'premium') {
    const uid = String(body.user_id || '');
    const days = Number(body.days || 0);
    if (!uid) return json({ error: 'Не указан пользователь' }, 400);

    if (body.revoke || days <= 0) {
      const off = await rest('rpc/admin_revoke_premium', {
        method: 'POST',
        body: JSON.stringify({ p_uid: uid })
      });
      if (off && (off as Record<string, unknown>).message) {
        return json({ error: String((off as Record<string, unknown>).message) }, 400);
      }
      return json({ ok: true, premium: false, until: null });
    }

    const r = await rest('rpc/admin_grant_premium', {
      method: 'POST',
      body: JSON.stringify({ p_uid: uid, p_days: days })
    });
    if (r && (r as Record<string, unknown>).message) {
      return json({ error: String((r as Record<string, unknown>).message) }, 400);
    }
    const until = Array.isArray(r) ? r[0] : r;
    return json({ ok: true, premium: true, until, days });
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

  if (action === 'frame') {
    const uid = String(body.user_id || '');
    const code = String(body.frame_code || '').trim();
    if (!uid || !code) return json({ error: 'Укажите пользователя и рамку' }, 400);
    const fn = body.on === false ? 'admin_revoke_frame' : 'admin_grant_frame';
    const r = await rest('rpc/' + fn, {
      method: 'POST',
      body: JSON.stringify({ p_uid: uid, p_code: code })
    });
    if (r && (r as Record<string, unknown>).message) {
      return json({ error: String((r as Record<string, unknown>).message) }, 400);
    }
    return json({ ok: true });
  }

  if (action === 'chats') {
    const chats = await rest('chats?select=id,type,title,created_at,username,is_private,is_official,verified,created_by&order=created_at.desc');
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
        type: c.type || 'dm',
        title: c.title || names.slice(0, 3).join(', ') || 'Чат',
        members: names.length,
        msgs: msgCount.get(String(c.id)) || 0,
        username: c.username || '',
        is_private: c.is_private !== false,
        is_official: !!c.is_official,
        verified: !!c.verified
      };
    });
    return json({ chats: list });
  }

  if (action === 'chat-update') {
    const cid = String(body.chat_id || '');
    if (!cid) return json({ error: 'Не указан чат' }, 400);
    const patch: Record<string, unknown> = {};
    if (body.title !== undefined) {
      const t = String(body.title || '').trim();
      if (!t) return json({ error: 'Название не может быть пустым' }, 400);
      patch.title = t.slice(0, 60);
    }
    if (body.username !== undefined) {
      let u = String(body.username || '').trim().toLowerCase();
      if (u.startsWith('volna://')) u = u.slice(8);
      if (u.startsWith('@')) u = u.slice(1);
      u = u.replace(/[^a-z0-9_]/g, '');
      if (!/^[a-z0-9_]{3,24}$/.test(u)) return json({ error: 'Адрес: 3–24 символа, латиница, цифры и _' }, 400);
      const other = await rest('chats?username=ilike.' + encodeURIComponent(u) + '&id=neq.' + cid + '&select=id');
      if (Array.isArray(other) && other.length) return json({ error: 'Такой адрес уже занят' }, 400);
      patch.username = u;
    }
    if (body.is_private !== undefined) patch.is_private = !!body.is_private;
    if (body.is_official !== undefined) patch.is_official = !!body.is_official;
    if (body.verified !== undefined) patch.verified = !!body.verified;
    if (!Object.keys(patch).length) return json({ error: 'Нечего менять' }, 400);
    const upd = await rest('chats?id=eq.' + cid, {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify(patch)
    });
    if (upd && typeof upd === 'object' && !Array.isArray(upd) && (upd as Record<string, unknown>).message) {
      return json({ error: String((upd as Record<string, unknown>).message) }, 400);
    }
    return json({ ok: true });
  }

  if (action === 'chat-delete') {
    const cid = String(body.chat_id || '');
    if (!cid) return json({ error: 'Не указан чат' }, 400);
    await rest('chats?id=eq.' + cid, { method: 'DELETE' });
    return json({ ok: true });
  }

  if (action === 'market') {
    const rows = await rest('market_listings?status=eq.active&select=*&order=id.desc&limit=300');
    const listRows = Array.isArray(rows) ? rows as Record<string, unknown>[] : [];
    const profs = await rest('profiles?select=id,username,display_name');
    const pById = new Map<string, Record<string, unknown>>();
    (Array.isArray(profs) ? profs : []).forEach((p: Record<string, unknown>) => pById.set(String(p.id), p));
    const gifts = await rest('gifts?select=id,code,price');
    const gById = new Map<string, Record<string, unknown>>();
    (Array.isArray(gifts) ? gifts : []).forEach((g: Record<string, unknown>) => gById.set(String(g.id), g));
    const sendIds = listRows.filter(l => l.kind !== 'frame' && l.gift_send_id).map(l => Number(l.gift_send_id));
    const sById = new Map<string, Record<string, unknown>>();
    if (sendIds.length) {
      const snd = await rest('gift_sends?id=in.(' + sendIds.join(',') + ')&select=id,gift_id,serial');
      (Array.isArray(snd) ? snd : []).forEach((s: Record<string, unknown>) => sById.set(String(s.id), s));
    }
    return json({ listings: listRows.map((l: Record<string, unknown>) => {
      const s = sById.get(String(l.gift_send_id || '')) || {};
      const g = gById.get(String(s.gift_id || '')) || {};
      const seller = pById.get(String(l.seller_id || '')) || {};
      return {
        id: Number(l.id),
        kind: l.kind || 'gift',
        code: l.kind === 'frame' ? String(l.frame_code || '') : String(g.code || 'gift'),
        serial: s.serial || null,
        price: Number(l.price || 0),
        seller: seller.display_name || seller.username || '—',
        seller_id: l.seller_id,
        created_at: l.created_at ? Date.parse(String(l.created_at)) : null
      };
    }) });
  }

  if (action === 'market-cancel') {
    const lid = Number(body.listing_id || 0);
    if (!lid) return json({ error: 'Не указан лот' }, 400);
    await rest('market_listings?id=eq.' + lid, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'cancelled' })
    });
    return json({ ok: true });
  }

  if (action === 'join-requests') {
    const rows = await rest('chat_join_requests?status=eq.pending&select=*&order=id.desc&limit=300');
    const listRows = Array.isArray(rows) ? rows as Record<string, unknown>[] : [];
    const chats = await rest('chats?select=id,title,type,username');
    const cById = new Map<string, Record<string, unknown>>();
    (Array.isArray(chats) ? chats : []).forEach((c: Record<string, unknown>) => cById.set(String(c.id), c));
    const profs = await rest('profiles?select=id,username,display_name');
    const pById = new Map<string, Record<string, unknown>>();
    (Array.isArray(profs) ? profs : []).forEach((p: Record<string, unknown>) => pById.set(String(p.id), p));
    return json({ requests: listRows.map((r: Record<string, unknown>) => {
      const c = cById.get(String(r.chat_id || '')) || {};
      const p = pById.get(String(r.user_id || '')) || {};
      return {
        id: Number(r.id),
        chat_id: r.chat_id,
        chat_title: c.title || 'Чат',
        chat_type: c.type || '',
        chat_username: c.username || '',
        user_id: r.user_id,
        username: p.username || '',
        name: p.display_name || '',
        created_at: r.created_at ? Date.parse(String(r.created_at)) : null
      };
    }) });
  }

  if (action === 'join-decide') {
    const rid = Number(body.request_id || 0);
    if (!rid) return json({ error: 'Не указана заявка' }, 400);
    const rows = await rest('chat_join_requests?id=eq.' + rid + '&select=*');
    const row = Array.isArray(rows) && rows[0] ? rows[0] as Record<string, unknown> : null;
    if (!row) return json({ error: 'Заявка не найдена' }, 404);
    const approve = !!body.approve;
    await rest('chat_join_requests?id=eq.' + rid, {
      method: 'PATCH',
      body: JSON.stringify({ status: approve ? 'approved' : 'rejected', decided_at: new Date().toISOString() })
    });
    if (approve) {
      await rest('chat_members', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates' },
        body: JSON.stringify({ chat_id: row.chat_id, user_id: row.user_id, role: 'member' })
      });
    }
    return json({ ok: true });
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
