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

// ---------------------------------------------------------------------------
// PixelSub Reseller API (…/api/v1). Used automatically when the saved URL ends
// in /api/v1 (or /api/v1/orders):
//   POST {base}/orders  X-API-Key: <key>
//   {"productId": 5, "quantity": 1, "reference": "pixelsub-<order>-<item>"}
// Paid from the reseller wallet; codes/accounts come back in
// order.items[].delivered. The same reference always returns the same order,
// so a retry from the admin panel never charges twice.
// ---------------------------------------------------------------------------
const RESELLER_PATH = /\/api\/v1(\/orders)?\/?$/i;

function isResellerUrl(url) {
  try { return RESELLER_PATH.test(new URL(url).pathname); } catch (e) { return false; }
}

const RESELLER_ERRORS = {
  401: 'Reseller API key is wrong or disabled',
  402: 'Reseller wallet balance is too low — top up and retry',
  404: 'Reseller product not found — check the product ID',
  409: 'Not enough stock at the reseller',
  429: 'Too many requests to the reseller API — retry in a minute'
};

// Turns one "delivered" value (string, list or object) into readable text.
function deliveredText(value) {
  if (value == null || value === '') return '';
  if (typeof value === 'string') return value.trim();
  if (Array.isArray(value)) return value.map(deliveredText).filter(Boolean).join('\n');
  if (typeof value === 'object') {
    return Object.entries(value)
      .filter(([, v]) => v != null && v !== '')
      .map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`)
      .join('\n');
  }
  return String(value);
}

async function deliverViaReseller(cfg, job) {
  if (!cfg.key) throw new Error('Reseller API key is not set (admin panel → Settings → Bot delivery)');

  const productId = Number(String(job.productKey || '').trim());
  if (!Number.isInteger(productId) || productId <= 0) {
    throw new Error(`"Bot product key" for ${job.productName || 'this product'} must be the reseller product ID (a number)`);
  }

  const base = cfg.url.replace(/\/+$/, '').replace(/\/orders$/i, '');
  const res = await fetch(`${base}/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-API-Key': cfg.key },
    body: JSON.stringify({
      productId,
      quantity: Math.max(parseInt(job.quantity, 10) || 1, 1),
      reference: ['pixelsub', job.orderId, job.itemIndex, job.orderTag].filter(v => v !== undefined && v !== '').join('-')
    }),
    signal: AbortSignal.timeout(30000)
  });

  const raw = await res.text();
  let data = null;
  try { data = JSON.parse(raw); } catch (e) { /* not JSON */ }

  if (!res.ok) {
    const why = (data && (data.error || data.message)) || RESELLER_ERRORS[res.status] || raw.slice(0, 200) || `HTTP ${res.status}`;
    throw new Error(`Reseller refused (${res.status}): ${why}`);
  }

  // Accept {order:{…}}, {data:{order:{…}}}, {data:{…}} or the order itself.
  const order = (data && (data.order || (data.data && (data.data.order || data.data)))) || data || {};
  const items = Array.isArray(order.items) ? order.items : [];
  const text = items.map(it => deliveredText(it && it.delivered)).filter(Boolean).join('\n\n');

  // Paid but nothing handed over yet: record it as failed so it shows up for the
  // admin. Retrying uses the same reference, so it is not charged again.
  if (!text) {
    const status = order.status ? ` (order status: ${order.status})` : '';
    throw new Error(`Reseller order ${order.id || ''} returned no delivered codes yet${status}`.replace(/\s+/g, ' '));
  }
  return text;
}

// Supplier catalogue: GET {base}/products -> [{ id, name, price, stock, inStock }].
// stock = null means unlimited.
async function listResellerProducts(cfg) {
  if (!cfg.url || !isResellerUrl(cfg.url)) {
    throw new Error('Set the Bot API URL to your Reseller API base (…/api/v1) in Settings first');
  }
  if (!cfg.key) throw new Error('Reseller API key is not set (Settings → Payment & Bot Delivery)');

  const base = cfg.url.replace(/\/+$/, '').replace(/\/orders$/i, '');
  const res = await fetch(`${base}/products`, {
    headers: { 'X-API-Key': cfg.key, Accept: 'application/json' },
    signal: AbortSignal.timeout(15000)
  });
  const raw = await res.text();
  let data = null;
  try { data = JSON.parse(raw); } catch (e) { /* not JSON */ }
  if (!res.ok) {
    const why = (data && (data.error || data.message)) || RESELLER_ERRORS[res.status] || `HTTP ${res.status}`;
    throw new Error(`Supplier refused (${res.status}): ${why}`);
  }

  // Accept a bare array or { products: [...] } / { data: [...] }.
  const list = Array.isArray(data) ? data
    : (data && (Array.isArray(data.products) ? data.products : Array.isArray(data.data) ? data.data : null));
  if (!list) throw new Error('Supplier returned an unexpected product list');

  return list
    .filter(p => p && p.id != null)
    .map(p => {
      const stock = p.stock === null || p.stock === undefined ? null : Number(p.stock);
      return {
        id: p.id,
        name: String(p.name || `Product ${p.id}`),
        price: Number(p.price) || 0,
        stock: Number.isFinite(stock) ? stock : null,
        inStock: p.inStock !== undefined ? p.inStock !== false : (stock === null || stock > 0)
      };
    });
}

// Live stock: GET {base}/stock -> { "5": 15, "8": 0, "12": null }.
// null = unlimited. Returns a plain object keyed by supplier product ID.
async function getResellerStock(cfg) {
  if (!cfg.url || !isResellerUrl(cfg.url) || !cfg.key) throw new Error('Reseller API is not configured');
  const base = cfg.url.replace(/\/+$/, '').replace(/\/orders$/i, '');
  const res = await fetch(`${base}/stock`, {
    headers: { 'X-API-Key': cfg.key, Accept: 'application/json' },
    signal: AbortSignal.timeout(15000)
  });
  const raw = await res.text();
  let data = null;
  try { data = JSON.parse(raw); } catch (e) { /* not JSON */ }
  if (!res.ok) {
    const why = (data && (data.error || data.message)) || RESELLER_ERRORS[res.status] || `HTTP ${res.status}`;
    throw new Error(`Supplier stock refused (${res.status}): ${why}`);
  }
  const map = data && typeof data === 'object' && !Array.isArray(data)
    ? (data.stock && typeof data.stock === 'object' ? data.stock : data)
    : null;
  if (!map) throw new Error('Supplier returned an unexpected stock list');

  const out = {};
  for (const [id, qty] of Object.entries(map)) {
    out[String(id).trim()] = qty === null ? null : Math.max(0, parseInt(qty, 10) || 0);
  }
  return out;
}

// cfg: { url, key, template }. job: see the header comment.
async function deliver(cfg, job) {
  if (!cfg.url) throw new Error('Bot API URL is not set (admin panel → Settings → Bot delivery)');
  if (isResellerUrl(cfg.url)) return deliverViaReseller(cfg, job);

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

module.exports = { deliver, isResellerUrl, listResellerProducts, getResellerStock };
