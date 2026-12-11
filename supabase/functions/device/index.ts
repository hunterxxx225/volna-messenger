// Edge Function: привязка аккаунта к одному устройству.
// Вызывается после входа; если аккаунт уже привязан к другому устройству — отказ.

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
  const user = await userRes.json();

  let body: { device?: string } = {};
  try { body = await req.json(); } catch (_e) { body = {}; }
  const device = String(body.device || '').slice(0, 64);

  const rows = await rest('profiles?id=eq.' + user.id + '&select=banned,device_id');
  const prof = Array.isArray(rows) ? rows[0] : null;
  if (!prof) return json({ error: 'Профиль не найден' }, 404);
  if (prof.banned) return json({ error: 'Аккаунт заблокирован администратором' }, 403);

  if (!device) return json({ ok: true });

  if (prof.device_id && prof.device_id !== device) {
    return json({ error: 'Этот аккаунт уже используется на другом устройстве' }, 403);
  }
  if (!prof.device_id) {
    await rest('profiles?id=eq.' + user.id, {
      method: 'PATCH',
      body: JSON.stringify({ device_id: device })
    });
  }
  return json({ ok: true });
});
