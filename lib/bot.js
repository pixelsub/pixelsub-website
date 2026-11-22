// Client for the delivery Telegram bot's HTTP API.
//
// For every "personal" order line we POST to the URL saved in the admin panel
// (Settings -> Bot delivery). The bot is expected to deliver the product to the
// customer and may return the account details in its JSON reply, which we then
// show on the customer's order page.
//
// Default request body (override it in the admin panel with a template):
//   { order_id, item_index, product_id, product_name, product_key, plan, device,
//     quantity, amount, customer: { name, email, phone } }
// Headers: Authorization: Bearer <key>, X-API-Key: <key>, Idempotency-Key.
//
// Success = HTTP 2xx and the reply does not say success:false / ok:false.
// Delivery text is read from the reply's delivery / credentials / account /
// message / data field, whichever is present first.

const REPLY_FIELDS = ['delivery', 'credentials', 'account', 'details', 'message', 'data', 'result'];

// Replaces {{name}} in every string of a parsed JSON template.
function fillTemplate(node, vars) {
  if (typeof node === 'string') {
    const whole = node.match(/^\{\{(\w+)\}\}$/);
    if (whole && whole[1] in vars) return vars[whole[1]]; // keeps numbers as numbers
    return node.replace(/\{\{(\w+)\}\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
  }
  if (Array.isArray(node)) return node.map(n => fillTemplate(n, vars));
  if (node && typeof node === 'object') {
    return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, fillTemplate(v, vars)]));
  }
  return node;
}

function textFromReply(data, raw) {
  if (data && typeof data === 'object') {
    for (const f of REPLY_FIELDS) {
      const v = data[f];
      if (v == null || v === '') continue;
      return typeof v === 'string' ? v : JSON.stringify(v, null, 2);
    }
    return '';
  }
  return String(raw || '').slice(0, 2000);
}

// cfg: { url, key, template }. job: see the header comment.
async function deliver(cfg, job) {
  if (!cfg.url) throw new Error('Bot API URL is not set (admin panel → Settings → Bot delivery)');

  const vars = {
    order_id: job.orderId,
    item_index: job.itemIndex,
    product_id: job.productId,
    product_name: job.productName,
    product_key: job.productKey || '',
    plan: job.plan || '',
    device: job.device || '',
    quantity: job.quantity,
    amount: job.amount,
    customer_name: job.customer.name,
    customer_email: job.customer.email,
    customer_phone: job.customer.phone
  };

  let body;
  if (cfg.template && cfg.template.trim()) {
    try { body = fillTemplate(JSON.parse(cfg.template), vars); }
    catch (e) { throw new Error('Bot body template is not valid JSON'); }
  } else {
    body = {
      order_id: vars.order_id, item_index: vars.item_index,
      product_id: vars.product_id, product_name: vars.product_name,
      product_key: vars.product_key, plan: vars.plan, device: vars.device,
      quantity: vars.quantity, amount: vars.amount,
      customer: { name: vars.customer_name, email: vars.customer_email, phone: vars.customer_phone }
    };
  }

  const headers = {
    'Content-Type': 'application/json',
    'Idempotency-Key': `order-${job.orderId}-item-${job.itemIndex}`
  };
  if (cfg.key) {
    headers.Authorization = `Bearer ${cfg.key}`;
    headers['X-API-Key'] = cfg.key;
  }

  const res = await fetch(cfg.url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30000)
  });

  const raw = await res.text();
  let data = null;
  try { data = JSON.parse(raw); } catch (e) { /* plain-text reply */ }

  const refused = data && (data.success === false || data.ok === false || data.status === 'error');
  if (!res.ok || refused) {
    const why = (data && (data.error || data.message)) || raw.slice(0, 200) || `HTTP ${res.status}`;
    throw new Error(`Bot refused: ${why}`);
  }
  return textFromReply(data, raw);
}

module.exports = { deliver };
