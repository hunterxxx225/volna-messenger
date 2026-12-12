// Edge Function: активация VIP-кода.

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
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

  const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token) return json({ error: 'Нужен вход' }, 401);

  const userRes = await fetch(SB_URL + '/auth/v1/user', {
    headers: { apikey: ANON, Authorization: 'Bearer ' + token }
  });
  if (!userRes.ok) return json({ error: 'Сессия недействительна' }, 401);
  const me = await userRes.json();

  let body: { code?: string } = {};
  try { body = await req.json(); } catch (_e) { body = {}; }
  const code = String(body.code || '').trim().toUpperCase();
  if (!code) return json({ error: 'Введите код' }, 400);

  const rows = await rest('vip_codes?code=eq.' + code + '&select=code,days,used_by,used_at');
  const row = Array.isArray(rows) && rows[0] ? rows[0] : null;
  if (!row) return json({ error: 'Код не найден' }, 404);
  if (row.used_by) return json({ error: 'Код уже использован' }, 403);

  const update = await rest('vip_codes?code=eq.' + code, {
    method: 'PATCH',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ used_by: me.id, used_at: new Date().toISOString() })
  });

  const days = Number(row.days || 0);
  const until = new Date(Date.now() + days * 86400000).toISOString();
  await rest('profiles?id=eq.' + me.id, {
    method: 'PATCH',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ premium: true, premium_until: until })
  });

  return json({ ok: true, until });
});