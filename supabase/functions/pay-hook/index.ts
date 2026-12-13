// Edge Function: приём HTTP-уведомлений ЮMoney и авто-подтверждение заказа.
// Настраивается переменными окружения:
//   YOOMONEY_SECRET   — «секрет для HTTP-уведомлений» из настроек кошелька (предпочтительно)
//   PAY_HOOK_TOKEN    — запасной общий токен (если секрет не задан), передаётся в URL: ?token=...
//   YOOMONEY_WALLET   — необязательно, для журнала

const SB_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const YM_SECRET = Deno.env.get('YOOMONEY_SECRET') || '';
const HOOK_TOKEN = Deno.env.get('PAY_HOOK_TOKEN') || '';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type',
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

async function sha1Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const buf = await crypto.subtle.digest('SHA-1', data);
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function readParams(req: Request): Promise<Record<string, string>> {
  const ct = (req.headers.get('Content-Type') || '').toLowerCase();
  const out: Record<string, string> = {};
  if (ct.includes('application/json')) {
    try {
      const b = await req.json();
      Object.keys(b || {}).forEach((k) => { out[k] = String(b[k]); });
      return out;
    } catch (_e) { return out; }
  }
  try {
    const form = await req.formData();
    for (const [k, v] of form.entries()) out[k] = String(v);
  } catch (_e) { /* пусто */ }
  return out;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Метод не поддерживается' }, 405);

  const url = new URL(req.url);
  const params = await readParams(req);

  // тестовое уведомление из настроек ЮMoney — принимаем без действий
  if (params.test_notification === 'true') return json({ ok: true, test: true });

  // ---------- проверка подлинности ----------
  let trusted = false;
  if (YM_SECRET) {
    const signBase = [
      params.notification_type || '',
      params.operation_id || '',
      params.amount || '',
      params.currency || '',
      params.datetime || '',
      params.sender || '',
      params.codepro || '',
      YM_SECRET,
      params.label || ''
    ].join('&');
    const expected = await sha1Hex(signBase);
    trusted = !!params.sha1_hash && expected.toLowerCase() === String(params.sha1_hash).toLowerCase();
  } else if (HOOK_TOKEN) {
    trusted = url.searchParams.get('token') === HOOK_TOKEN;
  }

  if (!trusted) {
    return json({ error: 'Уведомление не подтверждено: не настроен секрет или токен' }, 403);
  }

  // ---------- разбор платежа ----------
  const label = String(params.label || '').trim();
  const orderId = Number(label.replace(/[^0-9]/g, ''));
  if (!orderId) return json({ ok: false, reason: 'Нет метки заказа' });

  const provider = params.notification_type === 'card-incoming' ? 'yoomoney-card' : 'yoomoney';
  const amountRaw = Number(params.amount || params.withdraw_amount || 0);

  const ord = await rest('rpc/order_by_label', {
    method: 'POST',
    body: JSON.stringify({ label_id: orderId })
  });
  const order = Array.isArray(ord.data) && ord.data[0] ? ord.data[0] : null;
  if (!order) return json({ ok: false, reason: 'Заказ не найден' }, 404);

  const paidAmount = Math.round(amountRaw);
  const res = await rest('rpc/confirm_order_payment', {
    method: 'POST',
    body: JSON.stringify({
      p_order: orderId,
      p_provider: provider,
      p_txn: params.operation_id || null,
      p_paid_amount: paidAmount || null
    })
  });

  const row = Array.isArray(res.data) && res.data[0] ? res.data[0] : null;
  return json({
    ok: !!(row && row.ok),
    order: orderId,
    amount: paidAmount,
    reason: row ? row.reason : 'Не удалось подтвердить',
    until: row ? row.until : null
  });
});