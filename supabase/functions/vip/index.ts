// Edge Function: активация VIP-кода.
// Код одноразовый: выдаётся атомарно, срок продлевается от текущего.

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
  }).then(async (r) => {
    const text = await r.text();
    try { return JSON.parse(text); }
    catch (_e) { return text; }
  });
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

  // код забираем атомарно: сработает только если used_by ещё пуст
  const claimed = await rest('vip_codes?code=eq.' + encodeURIComponent(code) + '&used_by=is.null', {
    method: 'PATCH',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({ used_by: me.id, used_at: new Date().toISOString() })
  });

  const row = Array.isArray(claimed) && claimed[0] ? claimed[0] : null;
  if (!row) {
    const exists = await rest('vip_codes?code=eq.' + encodeURIComponent(code) + '&select=used_by');
    if (Array.isArray(exists) && exists[0]) return json({ error: 'Код уже использован' }, 403);
    return json({ error: 'Код не найден' }, 404);
  }

  const days = Number(row.days || 0);
  const granted = await rest('rpc/admin_grant_premium', {
    method: 'POST',
    body: JSON.stringify({ p_uid: me.id, p_days: days })
  });

  const failed = granted && typeof granted === 'object' && !Array.isArray(granted) &&
    (granted as Record<string, unknown>).message;
  if (failed) {
    // не теряем код, если начисление не удалось
    await rest('vip_codes?code=eq.' + encodeURIComponent(code), {
      method: 'PATCH',
      body: JSON.stringify({ used_by: null, used_at: null })
    });
    return json({ error: 'Не удалось начислить VIP' }, 500);
  }

  const until = Array.isArray(granted) ? granted[0] : granted;
  return json({ ok: true, until, days });
});
