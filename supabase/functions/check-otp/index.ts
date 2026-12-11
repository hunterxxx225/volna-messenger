// Edge Function: проверка кода входа, отправленного на почту.
// Успешная проверка гасит код (повторно им войти нельзя).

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

function sha256(text: string) {
  return crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
    .then(buf => Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join(''));
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Метод не поддерживается' }, 405);

  const url = Deno.env.get('SUPABASE_URL')!;
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const anon = Deno.env.get('SUPABASE_ANON_KEY') || service;

  const auth = req.headers.get('Authorization') || '';
  const token = auth.replace(/^Bearer\s+/i, '');
  if (!token) return json({ error: 'Нужен вход' }, 401);

  const userRes = await fetch(url + '/auth/v1/user', {
    headers: { apikey: anon, Authorization: 'Bearer ' + token }
  });
  if (!userRes.ok) return json({ error: 'Сессия недействительна' }, 401);
  const user = await userRes.json();

  let body: { code?: string } = {};
  try { body = await req.json(); } catch (_e) { body = {}; }
  const code = String(body.code || '').replace(/\D/g, '').slice(0, 6);
  if (code.length !== 6) return json({ error: 'Код — 6 цифр' }, 400);

  const res = await fetch(
    url + '/rest/v1/otp_codes?user_id=eq.' + user.id +
      '&used=eq.false&select=id,code_hash,expires_at,attempts&order=created_at.desc&limit=1',
    { headers: { apikey: service, Authorization: 'Bearer ' + service } }
  );
  const rows = await res.json();
  const row = Array.isArray(rows) ? rows[0] : null;
  if (!row) return json({ error: 'Код не найден — запросите новый' }, 400);
  if (new Date(row.expires_at).getTime() < Date.now()) {
    return json({ error: 'Код истёк — запросите новый' }, 400);
  }
  if (row.attempts >= 5) return json({ error: 'Слишком много попыток' }, 429);

  const hash = await sha256(user.id + ':' + code);
  if (hash !== row.code_hash) {
    await fetch(url + '/rest/v1/otp_codes?id=eq.' + row.id, {
      method: 'PATCH',
      headers: {
        apikey: service,
        Authorization: 'Bearer ' + service,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal'
      },
      body: JSON.stringify({ attempts: row.attempts + 1 })
    });
    return json({ error: 'Неверный код' }, 401);
  }

  await fetch(url + '/rest/v1/otp_codes?id=eq.' + row.id, {
    method: 'PATCH',
    headers: {
      apikey: service,
      Authorization: 'Bearer ' + service,
      'Content-Type': 'application/json',
      Prefer: 'return=minimal'
    },
    body: JSON.stringify({ used: true })
  });

  return json({ ok: true });
});
