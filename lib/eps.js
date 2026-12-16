// EPS (https://eps.com.bd) payment gateway client.
//
// Flow: GetToken -> InitializeEPS (returns a RedirectURL for the customer)
// -> after the customer returns, we confirm the payment ourselves by asking EPS
// for the transaction status. We never trust the query string on the return URL.
//
// Every request carries an `x-hash` header: base64(HMAC-SHA512(value, HASH_KEY)),
// where `value` is the userName for GetToken and the merchantTransactionId for
// everything else.
//
// NOTE: endpoint paths and field names follow EPS's published merchant API.
// Confirm them against the docs EPS gives you with your sandbox credentials.
const crypto = require('crypto');

const BASES = {
  sandbox: 'https://sandboxpgapi.eps.com.bd',
  live: 'https://pgapi.eps.com.bd'
};

function config() {
  return {
    env: process.env.EPS_ENV === 'live' ? 'live' : 'sandbox',
    merchantId: process.env.EPS_MERCHANT_ID || '',
    storeId: process.env.EPS_STORE_ID || '',
    userName: process.env.EPS_USERNAME || '',
    password: process.env.EPS_PASSWORD || '',
    hashKey: process.env.EPS_HASH_KEY || ''
  };
}

function isConfigured() {
  const c = config();
  return !!(c.merchantId && c.storeId && c.userName && c.password && c.hashKey);
}

function hashOf(value) {
  return crypto.createHmac('sha512', config().hashKey).update(String(value), 'utf8').digest('base64');
}

// EPS responds in PascalCase in some places and camelCase in others.
function pick(obj, ...names) {
  if (!obj) return undefined;
  for (const n of names) {
    for (const key of Object.keys(obj)) {
      if (key.toLowerCase() === n.toLowerCase() && obj[key] != null) return obj[key];
    }
  }
  return undefined;
}

async function call(method, path, { hashValue, token, body, query } = {}) {
  // EPS_BASE_URL exists so the flow can be tested against a local fake gateway.
  const base = process.env.EPS_BASE_URL || BASES[config().env];
  const url = new URL(base + path);
  if (query) Object.entries(query).forEach(([k, v]) => url.searchParams.set(k, v));

  const headers = { 'Content-Type': 'application/json', 'x-hash': hashOf(hashValue) };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(url, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20000)
  });

  let data = null;
  try { data = await res.json(); } catch (e) { /* non-JSON body */ }
  if (!res.ok) {
    const msg = pick(data, 'errorMessage', 'message') || `EPS responded ${res.status}`;
    throw new Error(msg);
  }
  return data;
}

async function getToken() {
  const c = config();
  const data = await call('POST', '/v1/Auth/GetToken', {
    hashValue: c.userName,
    body: { userName: c.userName, password: c.password }
  });
  const token = pick(data, 'token');
  if (!token) throw new Error(pick(data, 'errorMessage') || 'EPS did not return a token');
  return token;
}

// Starts a payment. Returns { redirectUrl, epsTransactionId }.
async function initializePayment({ merchantTransactionId, orderId, amount, customer, productName, itemCount, urls, ip }) {
  const c = config();
  const token = await getToken();

  const data = await call('POST', '/v1/EPSEngine/InitializeEPS', {
    hashValue: merchantTransactionId,
    token,
    body: {
      storeId: c.storeId,
      merchantId: c.merchantId,
      merchantTransactionId,
      CustomerOrderId: String(orderId),
      transactionTypeId: 1,
      financialEntityId: 0,
      transitionStatusId: 0,
      totalAmount: Number(amount),
      ipAddress: ip || '127.0.0.1',
      version: '1',
      successUrl: urls.success,
      failUrl: urls.fail,
      cancelUrl: urls.cancel,
      customerName: customer.name,
      customerEmail: customer.email,
      CustomerAddress: 'Digital delivery',
      CustomerAddress2: '',
      CustomerCity: 'Dhaka',
      CustomerState: 'Dhaka',
      CustomerPostcode: '1000',
      CustomerCountry: 'BD',
      CustomerPhone: customer.phone || '',
      ShipmentName: customer.name,
      ShipmentAddress: 'Digital delivery',
      ShipmentAddress2: '',
      ShipmentCity: 'Dhaka',
      ShipmentState: 'Dhaka',
      ShipmentPostcode: '1000',
      ShipmentCountry: 'BD',
      ValueA: '',
      ValueB: '',
      ValueC: '',
      ValueD: '',
      ShippingMethod: 'NO',
      NoOfItem: String(itemCount || 1),
      ProductName: String(productName || 'Digital products').slice(0, 100),
      ProductProfile: 'general',
      ProductCategory: 'Digital'
    }
  });

  const redirectUrl = pick(data, 'redirectURL');
  if (!redirectUrl) throw new Error(pick(data, 'errorMessage') || 'EPS did not return a payment link');
  return { redirectUrl, epsTransactionId: pick(data, 'transactionId') || null };
}

// Asks EPS what happened to a payment. Returns
// { paid: boolean, status, amount, epsTransactionId }.
async function checkPayment(merchantTransactionId) {
  const token = await getToken();
  const data = await call('GET', '/v1/EPSEngine/CheckMerchantTransactionStatus', {
    hashValue: merchantTransactionId,
    token,
    query: { merchantTransactionId }
  });

  const status = String(pick(data, 'status') || '');
  return {
    paid: status.toLowerCase() === 'success',
    status,
    amount: Number(pick(data, 'totalAmount')),
    epsTransactionId: pick(data, 'epsTransactionId', 'transactionId') || null
  };
}

// Raw EPS status reply, unchanged — for the Telegram bot, which reads EPS's own
// field names (Status, TotalAmount, MerchantTransactionId…).
async function rawTransactionStatus(merchantTransactionId) {
  const token = await getToken();
  return call('GET', '/v1/EPSEngine/CheckMerchantTransactionStatus', {
    hashValue: merchantTransactionId,
    token,
    query: { merchantTransactionId }
  });
}

module.exports = { isConfigured, initializePayment, checkPayment, rawTransactionStatus, config };
