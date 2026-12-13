// Edge Function: опрос донатов DonationAlerts и авто-подтверждение заказов.
// Токен берётся из payment_secrets и продлевается сам (refresh_token).
// Запускается по расписанию раз в минуту.

const SB_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS'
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

async function storeTokens(access: string, refresh: string, expiresIn: number) {
  const expiresAt = expiresIn > 0 ? new Date(Date.now() + (expiresIn - 60) * 1000).toISOString() : null;
  await rest('payment_secrets?id=eq.1', {
    method: 'PATCH',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({
      donationalerts_token: access,
      da_refresh_token: refresh,
      da_expires_at: expiresAt,
      updated_at: new Date().toISOString()
    })
  });
  return expiresAt;
}

async function refreshToken(clientId: string, clientSecret: string, refresh: string) {
  const form = new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refresh
  });
  const r = await fetch('https://www.donationalerts.com/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: form.toString()
  });
  const text = await r.text();
  if (!r.ok) throw new Error('DonationAlerts refresh: ' + text.slice(0, 200));
  return JSON.parse(text);
}

interface DaDonation {
  id: number | string;
  amount: number | string;
  currency?: string;
  message?: string;
  username?: string;
  created_at?: string;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });

  const oauth = await rest('rpc/da_oauth_data', { method: 'POST', body: '{}' });
  const row = Array.isArray(oauth.data) && oauth.data[0] ? oauth.data[0] : null;
  if (!row) return json({ error: 'Нет данных DonationAlerts' }, 503);

  let access = String(row.access_token || '').trim();
  const refreshTok = String(row.refresh_token || '').trim();
  const clientId = String(row.client_id || '').trim();
  const clientSecret = String(row.client_secret || '').trim();
  const expiresAt = row.expires_at ? Date.parse(row.expires_at) : 0;

  if (!clientId || !clientSecret) {
    return json({ error: 'Не указаны client_id/client_secret DonationAlerts' }, 503);
  }

  // продление, если токен истёк или истекает в ближайшие 2 минуты
  const needRefresh = !access || (expiresAt && expiresAt - Date.now() < 120000);
  if (needRefresh) {
    if (!refreshTok) return json({ error: 'Токен истёк — подключите DonationAlerts заново' }, 503);
    try {
      const t = await refreshToken(clientId, clientSecret, refreshTok);
      access = String(t.access_token || '');
      await storeTokens(access, String(t.refresh_token || refreshTok), Number(t.expires_in || 0));
    } catch (e) {
      return json({ error: (e as Error).message }, 502);
    }
  }

  let donations: DaDonation[] = [];
  try {
    const r = await fetch('https://www.donationalerts.com/api/v1/alerts/donations?limit=50', {
      headers: { Authorization: 'Bearer ' + access, Accept: 'application/json' }
    });
    if (r.status === 401) {
      if (!refreshTok) return json({ error: 'Токен DonationAlerts недействителен' }, 502);
      try {
        const t = await refreshToken(clientId, clientSecret, refreshTok);
        access = String(t.access_token || '');
        await storeTokens(access, String(t.refresh_token || refreshTok), Number(t.expires_in || 0));
        const r2 = await fetch('https://www.donationalerts.com/api/v1/alerts/donations?limit=50', {
          headers: { Authorization: 'Bearer ' + access, Accept: 'application/json' }
        });
        const body2 = await r2.json();
        donations = Array.isArray(body2?.data) ? body2.data : [];
      } catch (e) {
        return json({ error: (e as Error).message }, 502);
      }
    } else if (!r.ok) {
      return json({ error: 'DonationAlerts ответил ' + r.status }, 502);
    } else {
      const body = await r.json();
      donations = Array.isArray(body?.data) ? body.data : (Array.isArray(body) ? body : []);
    }
  } catch (e) {
    return json({ error: 'Не удалось связаться с DonationAlerts: ' + (e as Error).message }, 502);
  }

  const confirmed: unknown[] = [];
  let skipped = 0;

  for (const d of donations) {
    const msg = String(d.message || '');
    const m = msg.match(/#\s*(\d+)/i) || msg.match(/(?:заказ|order)\s*№?\s*(\d+)/i);
    if (!m) { skipped++; continue; }
    const orderId = Number(m[1]);
    if (!orderId) { skipped++; continue; }

    const mark = await rest('rpc/pay_mark_processed', {
      method: 'POST',
      body: JSON.stringify({ p_txn: 'da-' + String(d.id), p_provider: 'donationalerts', p_order: orderId })
    });
    if (mark.data !== true) { skipped++; continue; }

    const amount = Math.round(Number(d.amount || 0));
    if (d.currency && String(d.currency).toUpperCase() !== 'RUB') { skipped++; continue; }

    const res = await rest('rpc/confirm_order_payment', {
      method: 'POST',
      body: JSON.stringify({
        p_order: orderId,
        p_provider: 'donationalerts',
        p_txn: String(d.id),
        p_paid_amount: amount || null
      })
    });
    const conf = Array.isArray(res.data) && res.data[0] ? res.data[0] : null;
    confirmed.push({ order: orderId, amount, ok: !!(conf && conf.ok), reason: conf ? conf.reason : 'нет ответа' });
  }

  return json({ ok: true, scanned: donations.length, skipped, confirmed });
});