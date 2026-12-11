// Edge Function: отправка кода входа на почту.
// Секреты функции: RESEND_API_KEY, VOLNA_MAIL_FROM (необязательно).
// SUPABASE_URL и SUPABASE_SERVICE_ROLE_KEY доступны автоматически.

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

function maskEmail(email: string) {
  const [name, domain] = String(email).split('@');
  if (!domain) return 'почту';
  return (name.length > 2 ? name.slice(0, 2) : name.slice(0, 1)) + '***@' + domain;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Метод не поддерживается' }, 405);

  const url = Deno.env.get('SUPABASE_URL')!;
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const anon = Deno.env.get('SUPABASE_ANON_KEY') || service;
  const resendKey = Deno.env.get('RESEND_API_KEY') || '';
  const mailFrom = Deno.env.get('VOLNA_MAIL_FROM') || 'Волна <onboarding@resend.dev>';

  const auth = req.headers.get('Authorization') || '';
  const token = auth.replace(/^Bearer\s+/i, '');
  if (!token) return json({ error: 'Нужен вход' }, 401);

  const userRes = await fetch(url + '/auth/v1/user', {
    headers: { apikey: anon, Authorization: 'Bearer ' + token }
  });
  if (!userRes.ok) return json({ error: 'Сессия недействительна' }, 401);
  const user = await userRes.json();

  const profRes = await fetch(
    url + '/rest/v1/profiles?id=eq.' + user.id + '&select=email,twofa',
    { headers: { apikey: service, Authorization: 'Bearer ' + service } }
  );
  const profiles = await profRes.json();
  const prof = Array.isArray(profiles) ? profiles[0] : null;
  if (!prof || !prof.email) return json({ error: 'В профиле не указана почта' }, 400);

  // не чаще одного письма в 30 секунд
  const lastRes = await fetch(
    url + '/rest/v1/otp_codes?user_id=eq.' + user.id + '&select=created_at&order=created_at.desc&limit=1',
    { headers: { apikey: service, Authorization: 'Bearer ' + service } }
  );
  const last = await lastRes.json();
  if (Array.isArray(last) && last[0]) {
    const age = Date.now() - new Date(last[0].created_at).getTime();
    if (age < 30_000) return json({ error: 'Новый код можно запросить через 30 секунд' }, 429);
  }

  const code = String(Math.floor(Math.random() * 1_000_000)).padStart(6, '0');
  const hash = await sha256(user.id + ':' + code);
  const expires = new Date(Date.now() + 10 * 60 * 1000).toISOString();

  await fetch(url + '/rest/v1/otp_codes', {
    method: 'POST',
    headers: {
      apikey: service,
      Authorization: 'Bearer ' + service,
      'Content-Type': 'application/json',
      Prefer: 'return=minimal'
    },
    body: JSON.stringify({ user_id: user.id, code_hash: hash, expires_at: expires })
  });

  let sent = false;
  if (resendKey) {
    try {
      const r = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + resendKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: mailFrom,
          to: [prof.email],
          subject: 'Волна — код входа',
          text: 'Код для входа в «Волну»: ' + code +
            '\n\nКод действует 10 минут. Если вы не пытались войти — проигнорируйте письмо.'
        })
      });
      sent = r.ok;
    } catch (_e) {
      sent = false;
    }
  }

  return json({ ok: true, sent, email: maskEmail(prof.email) });
});
