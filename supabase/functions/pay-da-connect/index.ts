// Edge Function: подключение DonationAlerts по OAuth-коду.
// Вызывается из приложения после возврата с donationalerts.com (?code=...).
// Требует авторизации админа (владелец/подтверждённый).
// Тело: { code, redirect_uri, client_id?, client_secret? }

const SB_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANON = Deno.env.get('SUPABASE_ANON_KEY') || SERVICE;

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' }
  });
}

function rest(path: string, init: RequestInit = {}) {
  return fetch(SB_URL + '/rest/v1/' + path, {
    ...init,
    headers: {
      apikey: SERVICE,
      Authorization: 'Bearer ' + SERVICE,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
      ...(init.headers || {})
    }
  }).then(async (r) => {
    const text = await r.text();
    try { return { ok: r.ok, status: r.status, data: JSON.parse(text) }; }
    catch (_e) { return { ok: r.ok, status: r.status, data: text }; }
  });
}

async function logEvent(event: string, detail: Record<string, unknown>) {
  await rest('pay_events', {
    method: 'POST',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ event, detail })
  });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Метод не поддерживается' }, 405);

  // 1) кто вызывает
  const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token) {
    await logEvent('da_connect_no_auth', {});
    return json({ error: 'Нужен вход' }, 401);
  }
  const userRes = await fetch(SB_URL + '/auth/v1/user', {
    headers: { apikey: ANON, Authorization: 'Bearer ' + token }
  });
  if (!userRes.ok) {
    await logEvent('da_connect_bad_session', { status: userRes.status });
    return json({ error: 'Сессия недействительна' }, 401);
  }
  const user = await userRes.json();

  const prof = await rest('profiles?id=eq.' + encodeURIComponent(user.id) + '&select=badges,username');
  const profRow = Array.isArray(prof.data) && prof.data[0] ? prof.data[0] : {};
  const badges = String(profRow.badges || '');
  const isAdmin = badges.indexOf('owner') !== -1 || badges.indexOf('verified') !== -1;
  if (!isAdmin) {
    await logEvent('da_connect_forbidden', { user: profRow.username || user.id });
    return json({ error: 'Войдите в «Волну» под аккаунтом владельца (Hunterxxx) и повторите' }, 403);
  }

  // 2) входные данные
  let body: { code?: string; redirect_uri?: string; client_id?: string; client_secret?: string } = {};
  try { body = await req.json(); } catch (_e) { body = {}; }

  const code = String(body.code || '').trim();
  await logEvent('da_connect_start', { user: profRow.username || user.id, has_code: !!code, redirect: body.redirect_uri || '' });
  if (!code) return json({ error: 'Нет кода авторизации' }, 400);

  const oauth = await rest('rpc/da_oauth_data', { method: 'POST', body: '{}' });
  const row = Array.isArray(oauth.data) && oauth.data[0] ? oauth.data[0] : {};
  const clientId = String(body.client_id || row.client_id || '').trim();
  const clientSecret = String(body.client_secret || row.client_secret || '').trim();
  if (!clientId || !clientSecret) {
    return json({ error: 'Сначала укажите client_id и client_secret приложения DonationAlerts' }, 400);
  }

  const redirect = String(body.redirect_uri || '').trim();
  if (!redirect) return json({ error: 'Не указан redirect_uri' }, 400);

  // 3) обмен кода на токены
  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: redirect,
    code
  });

  let tok: any = null;
  try {
    const r = await fetch('https://www.donationalerts.com/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: form.toString()
    });
    const text = await r.text();
    if (!r.ok) {
      await logEvent('da_connect_exchange_fail', { status: r.status, body: text.slice(0, 300) });
      return json({ error: 'DonationAlerts: ' + text.slice(0, 300) }, 502);
    }
    tok = JSON.parse(text);
  } catch (e) {
    await logEvent('da_connect_exchange_error', { error: (e as Error).message });
    return json({ error: 'Не удалось обменять код: ' + (e as Error).message }, 502);
  }

  const access = String(tok.access_token || '');
  const refresh = String(tok.refresh_token || '');
  const expiresIn = Number(tok.expires_in || 0);
  if (!access) return json({ error: 'DonationAlerts не вернул токен' }, 502);

  const expiresAt = expiresIn > 0 ? new Date(Date.now() + (expiresIn - 60) * 1000).toISOString() : null;

  await rest('payment_secrets?id=eq.1', {
    method: 'PATCH',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({
      da_client_id: clientId,
      da_client_secret: clientSecret,
      donationalerts_token: access,
      da_refresh_token: refresh,
      da_expires_at: expiresAt,
      updated_at: new Date().toISOString()
    })
  });

  await logEvent('da_connect_ok', { user: profRow.username || user.id, expires_at: expiresAt, has_refresh: !!refresh });
  return json({ ok: true, expires_at: expiresAt, has_refresh: !!refresh });
});