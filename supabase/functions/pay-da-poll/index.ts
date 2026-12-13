// Edge Function: опрос донатов DonationAlerts и авто-подтверждение заказов.
// Переменные окружения:
//   DONATIONALERTS_TOKEN — OAuth-токен DonationAlerts (Bearer)
// Запускается по расписанию (pg_cron) или вручную по URL.
// Донат сопоставляется с заказом по номеру в сообщении: «#12» или «заказ 12».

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

  const sec = await rest('rpc/payment_tokens', { method: 'POST', body: '{}' });
  const tokens = Array.isArray(sec.data) && sec.data[0] ? sec.data[0] : null;
  const DA_TOKEN = String((tokens && tokens.donationalerts_token) || Deno.env.get('DONATIONALERTS_TOKEN') || '').trim();
  if (!DA_TOKEN) return json({ error: 'Не задан токен DonationAlerts: вставьте его в боте' }, 503);

  let donations: DaDonation[] = [];
  try {
    const r = await fetch('https://www.donationalerts.com/api/v1/alerts/donations?limit=50', {
      headers: { Authorization: 'Bearer ' + DA_TOKEN, Accept: 'application/json' }
    });
    if (!r.ok) return json({ error: 'DonationAlerts ответил ' + r.status }, 502);
    const body = await r.json();
    donations = Array.isArray(body?.data) ? body.data : (Array.isArray(body) ? body : []);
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

    // идемпотентность: помечаем донат обработанным
    const mark = await rest('rpc/da_mark_processed', {
      method: 'POST',
      body: JSON.stringify({ p_donation: Number(d.id), p_order: orderId })
    });
    const isNew = mark.data === true;
    if (!isNew) { skipped++; continue; }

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
    const row = Array.isArray(res.data) && res.data[0] ? res.data[0] : null;
    confirmed.push({ order: orderId, amount, ok: !!(row && row.ok), reason: row ? row.reason : 'нет ответа' });
  }

  return json({ ok: true, scanned: donations.length, skipped, confirmed });
});