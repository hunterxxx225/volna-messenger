// Edge Function: опрос истории кошелька ЮMoney и авто-подтверждение заказов.
// Токен ЮMoney (OAuth, scope operation-history) хранится в payment_secrets
// и задаётся прямо в боте «Волна Премиум» (админ).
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

interface YmOp {
  operation_id?: string;
  status?: string;
  direction?: string;
  amount?: string | number;
  currency?: string;
  datetime?: string;
  title?: string;
  label?: string;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });

  const sec = await rest('rpc/payment_tokens', { method: 'POST', body: '{}' });
  const tokens = Array.isArray(sec.data) && sec.data[0] ? sec.data[0] : null;
  const token = String((tokens && tokens.yoomoney_token) || Deno.env.get('YOOMONEY_TOKEN') || '').trim();
  if (!token) {
    return json({ error: 'Не задан токен ЮMoney: вставьте его в боте в блоке реквизитов' }, 503);
  }

  const pend = await rest('rpc/pending_orders', { method: 'POST', body: '{}' });
  const orders: Array<{ id: number; amount: number; status: string }> =
    Array.isArray(pend.data) ? pend.data : [];
  if (!orders.length) return json({ ok: true, scanned: 0, confirmed: [], note: 'нет ожидающих заказов' });

  let ops: YmOp[] = [];
  try {
    const body = new URLSearchParams({ type: 'deposition', records: '50', details: 'true' });
    const r = await fetch('https://yoomoney.ru/api/operation-history', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: body.toString()
    });
    if (r.status === 401) return json({ error: 'Токен ЮMoney недействителен' }, 502);
    if (!r.ok) return json({ error: 'ЮMoney ответил ' + r.status }, 502);
    const data = await r.json();
    ops = Array.isArray(data?.operations) ? data.operations : [];
  } catch (e) {
    return json({ error: 'Не удалось получить историю ЮMoney: ' + (e as Error).message }, 502);
  }

  const confirmed: unknown[] = [];
  let skipped = 0;

  for (const op of ops) {
    if (String(op.status || '') !== 'success') { skipped++; continue; }
    if (String(op.direction || 'in') !== 'in') { skipped++; continue; }
    const label = String(op.label || '').replace(/[^0-9]/g, '');
    if (!label) { skipped++; continue; }
    const orderId = Number(label);
    const order = orders.find((o) => Number(o.id) === orderId);
    if (!order) { skipped++; continue; }

    const amount = Math.round(Number(op.amount || 0));
    const txn = String(op.operation_id || '');

    // отметка «уже обработан» — до подтверждения, чтобы не считать дважды
    const mark = await rest('rpc/pay_mark_processed', {
      method: 'POST',
      body: JSON.stringify({ p_txn: txn, p_provider: 'yoomoney', p_order: orderId })
    });
    if (mark.data !== true) { skipped++; continue; }

    const res = await rest('rpc/confirm_order_payment', {
      method: 'POST',
      body: JSON.stringify({
        p_order: orderId,
        p_provider: 'yoomoney',
        p_txn: txn,
        p_paid_amount: amount || null
      })
    });
    const row = Array.isArray(res.data) && res.data[0] ? res.data[0] : null;
    confirmed.push({ order: orderId, amount, ok: !!(row && row.ok), reason: row ? row.reason : 'нет ответа' });
  }

  return json({ ok: true, scanned: ops.length, skipped, confirmed });
});