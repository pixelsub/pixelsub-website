require('dotenv').config();

const express = require('express');
const session = require('express-session');
const rateLimit = require('express-rate-limit');
const multer = require('multer');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const { Pool } = require('pg');
const compression = require('compression');

const app = express();
const PORT = process.env.PORT || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

// Behind a proxy (Railway/Render/Heroku) so secure cookies and rate-limit IPs work.
if (IS_PROD) app.set('trust proxy', 1);

// gzip HTML, CSS, JS and JSON (CSS shrinks from ~120KB to ~25KB).
app.use(compression());

// ===== Session secret =====
// Prefer a configured secret. If none is set we generate a random one rather than
// falling back to a hardcoded default, which anyone reading the repo could use to
// forge an admin session. The tradeoff: a generated secret only lives as long as
// this process, so a restart invalidates existing admin logins.
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(48).toString('base64url');

if (!process.env.SESSION_SECRET) {
  console.warn(
    '⚠️  SESSION_SECRET is not set — using a random secret for this process only.\n' +
    '   Admins will be logged out whenever the server restarts.\n' +
    '   Set SESSION_SECRET in your environment to keep sessions stable.'
  );
}

// ===== Pricing rules (server-side source of truth) =====
// The client may suggest a plan/type, but never a price.
const PLAN_MULTIPLIERS = { '1-month': 1, '3-months': 2.5, '6-months': 4.5, '1-year': 8 };
const TYPE_MULTIPLIERS = { shared: 1, personal: 1.8 };

function priceFor(basePrice, plan, type) {
  const planMult = PLAN_MULTIPLIERS[plan] ?? PLAN_MULTIPLIERS['1-month'];
  const typeMult = TYPE_MULTIPLIERS[type] ?? TYPE_MULTIPLIERS.shared;
  return Math.round(Number(basePrice) * planMult * typeMult);
}

// ===== Meta Conversions API (Server-Side Tracking) =====
// Browser pixel (public/*.html) and this server send the same events with the
// same event_id, so Meta counts each one once. The pixel ID must match the
// fbq('init', ...) ID in the HTML pages.
const META_PIXEL_ID = process.env.META_PIXEL_ID || '2943914935985346';
const META_ACCESS_TOKEN = process.env.META_ACCESS_TOKEN || process.env.FACEBOOK_ACCESS_TOKEN || '';

function readCookie(req, name) {
  const raw = (req && req.headers && req.headers.cookie) || '';
  const hit = raw.split(';').map(s => s.trim()).find(s => s.startsWith(name + '='));
  if (!hit) return '';
  const value = hit.slice(name.length + 1);
  try { return decodeURIComponent(value); } catch { return value; }
}

// Ad clicks land with ?fbclid=... on the home or product page, but the order is
// placed from the checkout page, where the address no longer has it. Keep the
// click in our own cookie, in Meta's fbc format (fb.1.<ms>.<fbclid>, case kept),
// so the server Purchase has it even when the browser pixel set no _fbc cookie.
const FBC_COOKIE = 'ps_fbc';
function rememberAdClick(req, res, next) {
  const fbclid = req.method === 'GET' ? req.query.fbclid : '';
  if (typeof fbclid === 'string' && /^[\w.-]{10,450}$/.test(fbclid)
      && fbcParts(readCookie(req, FBC_COOKIE)).fbclid !== fbclid) {
    res.cookie(FBC_COOKIE, `fb.1.${Date.now()}.${fbclid}`, {
      maxAge: 90 * 24 * 60 * 60 * 1000, httpOnly: true, sameSite: 'lax', secure: IS_PROD
    });
  }
  next();
}

function fbcParts(fbc) {
  const m = /^fb\.\d\.(\d+)\.(.+)$/.exec(fbc || '');
  return m ? { time: Number(m[1]), fbclid: m[2] } : { time: 0, fbclid: '' };
}

// Browser details Meta uses to match a server event to a person. Captured when
// the customer places the order, because the payment is often confirmed later
// by a background job or an admin, whose request says nothing about the buyer.
function metaClientContext(req) {
  if (!req) return {};
  // The pixel's own cookie, unless ours holds a different, more recent ad click.
  let fbc = readCookie(req, '_fbc');
  const ours = readCookie(req, FBC_COOKIE);
  const a = fbcParts(fbc), b = fbcParts(ours);
  if (!a.fbclid || (b.fbclid && b.fbclid !== a.fbclid && b.time > a.time)) fbc = ours || fbc;
  return {
    fbp: readCookie(req, '_fbp').slice(0, 200),
    fbc: fbc.slice(0, 500),
    // Railway puts the customer's address in X-Real-IP.
    ip: String((IS_PROD && req.headers['x-real-ip']) || req.ip || '').slice(0, 100),
    ua: String(req.headers['user-agent'] || '').slice(0, 500),
    url: String(req.headers.referer || '').slice(0, 500)
  };
}

const sha256 = val => val ? require('crypto').createHash('sha256').update(String(val).trim().toLowerCase()).digest('hex') : undefined;

// Bangladeshi numbers in E.164 digits (8801XXXXXXXXX), as Meta expects.
function normalizePhone(phone) {
  let d = String(phone || '').replace(/\D/g, '').replace(/^00/, '');
  if (/^01\d{9}$/.test(d)) d = '88' + d;             // 01XXXXXXXXX
  else if (/^1\d{9}$/.test(d)) d = '880' + d;         // 1XXXXXXXXX
  else if (/^88001\d{9}$/.test(d)) d = '88' + d.slice(3); // +880 01XXXXXXXXX
  return d;
}

// Returns true only when Meta accepted the event.
async function sendMetaEvent({ eventName, eventId, ctx = {}, user = {}, customData = {} }) {
  if (!META_ACCESS_TOKEN) return false;
  try {
    const nameParts = String(user.name || '').trim().split(/\s+/).filter(Boolean);
    const userData = {
      em: user.email && !/^guest@/i.test(user.email) ? [sha256(user.email)] : undefined,
      ph: user.phone ? [sha256(normalizePhone(user.phone))] : undefined,
      fn: nameParts[0] ? [sha256(nameParts[0])] : undefined,
      ln: nameParts.length > 1 ? [sha256(nameParts[nameParts.length - 1])] : undefined,
      country: [sha256('bd')],
      external_id: user.externalId ? [sha256(user.externalId)] : undefined,
      client_ip_address: ctx.ip || undefined,
      client_user_agent: ctx.ua || undefined,
      fbp: ctx.fbp || undefined,
      fbc: ctx.fbc || undefined
    };
    const body = {
      data: [{
        event_name: eventName,
        event_time: Math.floor(Date.now() / 1000),
        event_id: eventId,
        action_source: 'website',
        event_source_url: ctx.url || undefined,
        user_data: userData,
        custom_data: customData
      }],
      test_event_code: process.env.META_TEST_CODE || undefined
    };
    // META_GRAPH_URL exists so the flow can be tested against a local fake API.
    const url = `${process.env.META_GRAPH_URL || 'https://graph.facebook.com'}/v21.0/${META_PIXEL_ID}/events?access_token=${encodeURIComponent(META_ACCESS_TOKEN)}`;
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const result = await response.json();
    if (!response.ok) {
      console.error(`❌ Meta CAPI ${eventName} rejected (${eventId}):`, JSON.stringify(result.error || result));
      return false;
    }
    console.log(`✅ Meta CAPI ${eventName} sent (${eventId}):`, result.events_received);
    return true;
  } catch (err) {
    console.error(`❌ Meta CAPI error (${eventId}):`, err.message);
    return false;
  }
}

function metaOrderContents(items) {
  return (Array.isArray(items) ? items : []).map(it => ({
    id: String(it.productId || it.id || ''),
    quantity: Number(it.qty || it.quantity) || 1,
    item_price: Number(it.price) || undefined
  }));
}

// One fixed ID per order, sent by both the browser pixel and this server.
const purchaseEventId = orderId => `purchase_${orderId}`;

// Server Purchase, at most once per order: meta_purchase_sent_at is claimed in
// the database first, and released again if Meta did not accept the event.
async function sendMetaPurchaseEvent(order) {
  if (!META_ACCESS_TOKEN) return;
  try {
    const claimed = await pool.query(
      `UPDATE orders SET meta_purchase_sent_at = NOW()
        WHERE id = $1 AND payment_status = 'paid' AND meta_purchase_sent_at IS NULL RETURNING id`,
      [order.id]
    );
    if (claimed.rows.length === 0) return;
    const ok = await sendMetaEvent(metaPurchasePayload(order));
    if (!ok) await pool.query('UPDATE orders SET meta_purchase_sent_at = NULL WHERE id = $1', [order.id]);
  } catch (err) {
    console.error(`❌ Meta Purchase for order ${order.id} failed:`, err.message);
  }
}

function metaPurchasePayload(order) {
  let ctx = order.meta_ctx || {};
  if (typeof ctx === 'string') { try { ctx = JSON.parse(ctx); } catch { ctx = {}; } }
  let items = order.items;
  if (typeof items === 'string') { try { items = JSON.parse(items); } catch { items = []; } }
  const contents = metaOrderContents(items);
  return {
    eventName: 'Purchase',
    eventId: purchaseEventId(order.id),
    ctx,
    user: {
      email: order.customer_email, phone: order.customer_phone,
      // Orders without a name are saved as "Guest": not a real name to match on.
      name: order.customer_name === 'Guest' ? '' : order.customer_name,
      externalId: order.customer_id ? `customer_${order.customer_id}` : ''
    },
    customData: {
      currency: 'BDT',
      value: parseFloat(order.total) || 0,
      order_id: String(order.id),
      content_type: 'product',
      content_ids: contents.map(c => c.id).filter(Boolean),
      contents,
      num_items: contents.reduce((n, c) => n + c.quantity, 0)
    }
  };
}

// ===== Database Setup =====
// No DATABASE_URL on a local machine → use a throwaway in-memory database so
// localhost still shows products and the admin panel. Never in production.
const USE_DEV_DB = !process.env.DATABASE_URL && !IS_PROD;
const HAS_DB = !!process.env.DATABASE_URL || USE_DEV_DB;
const pool = process.env.DATABASE_URL
  ? new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: { rejectUnauthorized: false }
    })
  : USE_DEV_DB ? require('./lib/dev-db').createDevPool() : null;

// ===== Admin key =====
// The admin panel has no username: you sign in with ADMIN_KEY, set as an
// environment variable (Railway → Variables). Change the key there to rotate it.
// Locally, without ADMIN_KEY, a fixed dev key is used so localhost still works.
const DEV_ADMIN_KEY = 'dev-admin-key';
const ADMIN_KEY = (process.env.ADMIN_KEY || (IS_PROD ? '' : DEV_ADMIN_KEY)).trim();

if (!process.env.ADMIN_KEY) {
  console.warn(IS_PROD
    ? '❌ ADMIN_KEY is not set — the admin panel is locked until you add it in Railway → Variables.'
    : `⚠️  ADMIN_KEY is not set — local admin key is "${DEV_ADMIN_KEY}".`);
} else if (ADMIN_KEY.length < 16) {
  console.warn('⚠️  ADMIN_KEY is shorter than 16 characters — use a longer, random key.');
}

if (USE_DEV_DB) {
  console.warn(
    '⚠️  DATABASE_URL is not set — using a temporary in-memory database (local dev only).\n' +
    '   Everything you change is lost when the server stops.'
  );
}

// ===== Initialize Database Tables =====
async function initDB() {
  const client = await pool.connect();
  try {
    // Create tables
    await client.query(`
      CREATE TABLE IF NOT EXISTS products (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        category VARCHAR(100) DEFAULT 'software',
        price DECIMAL(10,2) DEFAULT 0,
        original_price DECIMAL(10,2),
        image TEXT DEFAULT '',
        badge VARCHAR(50),
        description TEXT DEFAULT '',
        featured BOOLEAN DEFAULT false,
        best_seller BOOLEAN DEFAULT false,
        active BOOLEAN DEFAULT true,
        created_at TIMESTAMP DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS settings (
        key VARCHAR(100) PRIMARY KEY,
        value TEXT
      );

      CREATE TABLE IF NOT EXISTS admin_users (
        id SERIAL PRIMARY KEY,
        username VARCHAR(100) UNIQUE NOT NULL,
        password VARCHAR(255) NOT NULL
      );

      CREATE TABLE IF NOT EXISTS orders (
        id SERIAL PRIMARY KEY,
        customer_name VARCHAR(255),
        customer_email VARCHAR(255),
        customer_phone VARCHAR(50),
        note TEXT,
        payment_method VARCHAR(50),
        transaction_id VARCHAR(255),
        items JSONB,
        total DECIMAL(10,2),
        status VARCHAR(50) DEFAULT 'pending',
        created_at TIMESTAMP DEFAULT NOW()
      );

      -- One row per validity + package combination, each with its own price,
      -- so a product can offer any mix instead of fixed multiples of one price.
      CREATE TABLE IF NOT EXISTS product_plans (
        id SERIAL PRIMARY KEY,
        product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
        validity VARCHAR(100) NOT NULL DEFAULT '',
        package_type VARCHAR(100) DEFAULT '',
        sublabel VARCHAR(150) DEFAULT '',
        price DECIMAL(10,2) NOT NULL DEFAULT 0,
        original_price DECIMAL(10,2),
        sort_order INTEGER DEFAULT 0,
        active BOOLEAN DEFAULT true
      );

      CREATE TABLE IF NOT EXISTS product_faqs (
        id SERIAL PRIMARY KEY,
        product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
        question TEXT NOT NULL,
        answer TEXT DEFAULT '',
        sort_order INTEGER DEFAULT 0
      );

      -- Admin-entered testimonials. There are no customer accounts, so these
      -- are not customer-submitted reviews.
      CREATE TABLE IF NOT EXISTS product_reviews (
        id SERIAL PRIMARY KEY,
        product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
        author VARCHAR(150) NOT NULL,
        rating SMALLINT NOT NULL DEFAULT 5,
        body TEXT DEFAULT '',
        created_at TIMESTAMP DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_plans_product ON product_plans(product_id);
      CREATE INDEX IF NOT EXISTS idx_faqs_product ON product_faqs(product_id);
      CREATE INDEX IF NOT EXISTS idx_reviews_product ON product_reviews(product_id);

      -- Uploaded images live in the database because the host's filesystem is
      -- ephemeral: every deploy replaces the container and would wipe files
      -- written to disk, leaving rows pointing at images that no longer exist.
      CREATE TABLE IF NOT EXISTS uploads (
        id SERIAL PRIMARY KEY,
        filename VARCHAR(255) NOT NULL,
        mime_type VARCHAR(100) NOT NULL,
        size_bytes INTEGER,
        data BYTEA NOT NULL,
        created_at TIMESTAMP DEFAULT NOW()
      );

      -- Added after products shipped, so ALTER rather than a column in the
      -- CREATE above: existing databases already have the table.
      ALTER TABLE products ADD COLUMN IF NOT EXISTS show_first BOOLEAN DEFAULT false;

      -- Defaults to true so existing products stay purchasable after the upgrade.
      ALTER TABLE products ADD COLUMN IF NOT EXISTS in_stock BOOLEAN DEFAULT true;

      -- The number the customer paid from. Needed to match a payment against
      -- the transaction id when verifying an order.
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS sender_number VARCHAR(50) DEFAULT '';

      -- How a product is delivered once paid:
      --   shared   -> an admin delivers it by hand from the admin panel
      --   personal -> delivered automatically through the Telegram bot API
      -- bot_product_key is what the bot expects to identify the product.
      ALTER TABLE products ADD COLUMN IF NOT EXISTS delivery_type VARCHAR(20) DEFAULT 'shared';
      ALTER TABLE products ADD COLUMN IF NOT EXISTS bot_product_key VARCHAR(255) DEFAULT '';

      -- Ask the customer which device they'll use (e.g. CapCut). Shared plans
      -- allow phones only; personal plans allow phones and computers.
      ALTER TABLE products ADD COLUMN IF NOT EXISTS device_select BOOLEAN DEFAULT false;
      -- Stock reported by the supplier bot for linked (personal) products:
      -- NULL = not supplier-managed, -1 = unlimited, otherwise units left.
      ALTER TABLE products ADD COLUMN IF NOT EXISTS supplier_stock INTEGER;
      -- Per-plan delivery: 'auto' (bot) or 'manual' (admin). NULL on older
      -- plans = "Shared" package is manual, everything else auto.
      ALTER TABLE product_plans ADD COLUMN IF NOT EXISTS delivery_mode VARCHAR(10);
      -- What one unit of this plan costs us (admin only, for profit stats).
      ALTER TABLE product_plans ADD COLUMN IF NOT EXISTS cost DECIMAL(10,2);
      -- Background colour behind the product logo (#rrggbb); empty = theme default.
      ALTER TABLE products ADD COLUMN IF NOT EXISTS image_bg VARCHAR(20) DEFAULT '';
      -- Tutorial video (e.g. YouTube) shown to the customer once the item is delivered.
      ALTER TABLE products ADD COLUMN IF NOT EXISTS tutorial_url TEXT DEFAULT '';
      -- One store product can sell several supplier products, one per plan
      -- (e.g. CapCut plans that the bot lists as separate products). Empty key =
      -- use the product's own key. Empty description = use the product's.
      ALTER TABLE product_plans ADD COLUMN IF NOT EXISTS bot_product_key VARCHAR(255) DEFAULT '';
      ALTER TABLE product_plans ADD COLUMN IF NOT EXISTS description TEXT DEFAULT '';
      -- Bot stock for a plan with its own key: NULL = not linked, -1 = unlimited.
      ALTER TABLE product_plans ADD COLUMN IF NOT EXISTS supplier_stock INTEGER;

      -- Online payment (EPS) and delivery tracking. Old manual-payment columns
      -- (transaction_id, sender_number) stay so historic orders keep their data.
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_status VARCHAR(20) DEFAULT 'unpaid';
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS merchant_txn_id VARCHAR(100);
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS eps_txn_id VARCHAR(100);
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS access_token VARCHAR(100);
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivery JSONB DEFAULT '[]'::jsonb;
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS paid_at TIMESTAMP;
      -- Buyer's browser details (fbp/fbc cookies, IP, user agent) for the Meta
      -- Conversions API Purchase event, captured when the order is placed.
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS meta_ctx JSONB DEFAULT '{}'::jsonb;
      -- When the Purchase event went to Meta: from this server, and from a
      -- browser. Each is set once, so neither side can send it again.
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS meta_purchase_sent_at TIMESTAMP;
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS meta_browser_purchase_at TIMESTAMP;

      -- Customer accounts (email/password or Google). password_hash is empty
      -- for Google-only accounts.
      CREATE TABLE IF NOT EXISTS customers (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255) NOT NULL DEFAULT '',
        email VARCHAR(255) NOT NULL UNIQUE,
        password_hash VARCHAR(255) DEFAULT '',
        google_id VARCHAR(100),
        created_at TIMESTAMP DEFAULT NOW()
      );
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS customer_id INTEGER;
      -- Optional phone the customer adds in My Account; used on new orders.
      ALTER TABLE customers ADD COLUMN IF NOT EXISTS phone VARCHAR(30) DEFAULT '';
      -- Orders placed before EPS were confirmed by hand; do not show them as unpaid.
      UPDATE orders SET payment_status = 'paid' WHERE payment_status IS NULL OR (payment_status = 'unpaid' AND merchant_txn_id IS NULL);

      -- Homepage carousel slides, editable from the admin panel.
      CREATE TABLE IF NOT EXISTS banners (
        id SERIAL PRIMARY KEY,
        image TEXT NOT NULL DEFAULT '',
        link TEXT DEFAULT '',
        alt_text VARCHAR(255) DEFAULT '',
        sort_order INTEGER DEFAULT 0,
        active BOOLEAN DEFAULT true,
        created_at TIMESTAMP DEFAULT NOW()
      );

      -- Customer review / chat screenshots for the homepage
      CREATE TABLE IF NOT EXISTS customer_screenshots (
        id SERIAL PRIMARY KEY,
        image_url TEXT NOT NULL,
        caption VARCHAR(255) DEFAULT '',
        sort_order INTEGER DEFAULT 0,
        active BOOLEAN DEFAULT true,
        created_at TIMESTAMP DEFAULT NOW()
      );
    `);

    // The old Unsplash-photo demo products were removed: the catalogue now comes
    // from the logo and reseller seeds below, which use PNG logos.

    // Admin sign-in uses ADMIN_KEY (env var); the old admin_users table is kept
    // but no longer read.

    // Check settings
    const settingsCount = await client.query('SELECT COUNT(*) FROM settings');
    if (parseInt(settingsCount.rows[0].count) === 0) {
      const defaults = {
        siteName: 'PixelSub',
        siteDescription: 'Premium Digital Products & Subscriptions',
        logoUrl: '', currency: '৳', whatsapp: '', facebook: '', instagram: '', youtube: ''
      };
      for (const [key, value] of Object.entries(defaults)) {
        await client.query('INSERT INTO settings (key, value) VALUES ($1, $2)', [key, value]);
      }
      console.log('✅ Created default settings');
    }

    // One-time: add the logo-based sample products. The flag stops it re-adding
    // products an admin later deletes.
    const seeded = await client.query("SELECT value FROM settings WHERE key = 'logoProductsSeeded'");
    if (seeded.rows.length === 0) {
      const added = await require('./lib/logo-products').seedLogoProducts(client);
      await client.query("INSERT INTO settings (key, value) VALUES ('logoProductsSeeded', '1')");
      console.log(`✅ Added ${added} logo sample products`);
    }

    // One-time: orders paid before the Purchase marks existed were already
    // reported to Meta (under an older event ID), so never report them again.
    const metaMarked = await client.query("SELECT value FROM settings WHERE key = 'metaPurchaseMarksAdded'");
    if (metaMarked.rows.length === 0) {
      await client.query(
        `UPDATE orders SET meta_purchase_sent_at = COALESCE(paid_at, created_at),
                          meta_browser_purchase_at = COALESCE(paid_at, created_at)
          WHERE payment_status = 'paid'`
      );
      await client.query("INSERT INTO settings (key, value) VALUES ('metaPurchaseMarksAdded', '1')");
    }

    // One-time: the catalogue imported from reseller.pixelsub.shop.
    const resellerSeeded = await client.query("SELECT value FROM settings WHERE key = 'resellerProductsSeeded'");
    if (resellerSeeded.rows.length === 0) {
      const { insertProducts } = require('./lib/logo-products');
      const { RESELLER_PRODUCTS } = require('./lib/reseller-products');
      const added = await insertProducts(client, RESELLER_PRODUCTS);
      await client.query("INSERT INTO settings (key, value) VALUES ('resellerProductsSeeded', '1')");
      console.log(`✅ Added ${added} reseller catalogue products`);
    }

    // Localhost only (in-memory dev DB): keep a short catalogue of five products.
    // The live Railway database is never touched by this.
    if (USE_DEV_DB) {
      const keep = ['Claude Pro', 'ElevenLabs Creator', 'Adobe Express Premium', 'Crunchyroll Premium', 'CapCut Pro'];
      const drop = await client.query(
        `SELECT id FROM products WHERE name NOT IN (${keep.map((_, i) => `$${i + 1}`).join(', ')})`, keep);
      for (const { id } of drop.rows) {
        await client.query('DELETE FROM product_plans WHERE product_id = $1', [id]);
        await client.query('DELETE FROM products WHERE id = $1', [id]);
      }
      console.log(`✅ Dev catalogue: kept ${keep.length} products, removed ${drop.rows.length}`);
    }

    console.log('✅ Database initialized successfully');
  } catch (err) {
    console.error('❌ DB init error:', err.message);
  } finally {
    client.release();
  }
}

// ===== Middleware =====
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
// Sessions live in Postgres (survive deploys/restarts) and last a year for
// customers, renewed on every visit, so a browser stays signed in. Admin rights
// inside a session expire after ADMIN_SESSION_MS regardless (see below).
const CUSTOMER_SESSION_MS = 365 * 24 * 60 * 60 * 1000;
const ADMIN_SESSION_MS = 12 * 60 * 60 * 1000;
const { PgSessionStore, loadSessionSecret } = require('./lib/pg-session-store');
const sessionReady = (async () => {
  let secret = SESSION_SECRET;
  try { if (pool) secret = await loadSessionSecret(pool); } catch (e) { console.error('Session secret load failed:', e.message); }
  return session({
    secret,
    store: pool ? new PgSessionStore(pool, { ttlMs: CUSTOMER_SESSION_MS }) : undefined,
    resave: false,
    saveUninitialized: false,
    rolling: true, // each visit pushes the expiry forward
    cookie: {
      maxAge: CUSTOMER_SESSION_MS,
      httpOnly: true,
      sameSite: 'lax',
      secure: IS_PROD
    }
  });
})();
app.use((req, res, next) => {
  sessionReady.then(mw => mw(req, res, next), next);
});
// Admin rights expire on their own even though the cookie lasts a year.
app.use((req, res, next) => {
  if (req.session && req.session.isAdmin && !(req.session.adminUntil > Date.now())) {
    delete req.session.isAdmin;
    delete req.session.adminUntil;
  }
  next();
});

app.use(rememberAdClick);

// ===== Asset versions vs. caching =====
// Pages link CSS/JS as file.css?v=<version>. During a deploy the new HTML can
// reach the browser while the old server still answers the CSS request; the old
// file then gets cached (browser + Cloudflare) under the new version for hours
// and the page looks broken. So: a version this server's own pages use is
// cached for a long time; any version it doesn't know is sent with no-store.
const KNOWN_ASSET_VERSIONS = new Set();
for (const dir of ['public', 'admin']) {
  try {
    for (const f of fs.readdirSync(path.join(__dirname, dir))) {
      if (!f.endsWith('.html')) continue;
      const html = fs.readFileSync(path.join(__dirname, dir, f), 'utf8');
      for (const m of html.matchAll(/\.(?:css|js)\?v=([\w.-]+)/g)) KNOWN_ASSET_VERSIONS.add(m[1]);
    }
  } catch (e) { /* folder missing — nothing to collect */ }
}
const assetCache = (res, filePath) => {
  // Logos and payment badges rarely change: let browsers keep them a week
  // instead of re-checking every image on every visit.
  if (/\.(png|webp|jpe?g|svg|gif|ico)$/i.test(filePath)) {
    res.setHeader('Cache-Control', 'public, max-age=604800, stale-while-revalidate=86400');
    return;
  }
  if (!/\.(css|js)$/i.test(filePath)) return;
  const v = res.req && res.req.query ? String(res.req.query.v || '') : '';
  if (!v) return; // unversioned: keep express's default (revalidate)
  res.setHeader('Cache-Control', KNOWN_ASSET_VERSIONS.has(v)
    ? 'public, max-age=31536000, immutable'
    : 'no-store, private, max-age=0');
};

// ===== SEO =====
// Public address used in canonical links, the sitemap and structured data.
const SITE_URL = String(process.env.SITE_URL || 'https://pixelsub.shop').replace(/\/+$/, '');

// "🎬 CapCut Pro — Subscription" -> "capcut-pro-subscription". Same rule as
// productSlug() in public/script.js.
function productSlug(name) {
  return String(name || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'product';
}
const productPath = p => `/${productSlug(p.name)}-${p.id}`;
const absUrl = u => !u ? `${SITE_URL}/og-image.png` : /^https?:\/\//i.test(u) ? u : `${SITE_URL}/${String(u).replace(/^\/+/, '')}`;
const escAttr = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const plainText = s => String(s || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
// Bangla buying guides, built by scripts/build-guides.js.
const GUIDES_DIR = path.join(__dirname, 'public', 'guides');

app.get('/robots.txt', (req, res) => {
  res.type('text/plain').send([
    'User-agent: *',
    'Allow: /',
    'Disallow: /admin',
    'Disallow: /api/',
    'Disallow: /checkout',
    'Disallow: /account',
    'Disallow: /login',
    'Disallow: /order-status',
    'Disallow: /payment/',
    '',
    `Sitemap: ${SITE_URL}/sitemap.xml`,
    ''
  ].join('\n'));
});

app.get('/sitemap.xml', async (req, res) => {
  const urls = [{ loc: `${SITE_URL}/`, priority: '1.0' }];
  for (const page of ['about.html', 'warranty.html', 'refund.html', 'privacy.html', 'terms.html']) {
    urls.push({ loc: `${SITE_URL}/${page}`, priority: '0.3' });
  }
  urls.push({ loc: `${SITE_URL}/guides/`, priority: '0.6' });
  try {
    fs.readdirSync(GUIDES_DIR)
      .filter(f => f.endsWith('.html') && f !== 'index.html')
      .forEach(f => urls.push({ loc: `${SITE_URL}/guides/${f.slice(0, -5)}`, priority: '0.7' }));
  } catch (e) { console.error('Sitemap guides failed:', e.message); }
  if (HAS_DB) {
    try {
      const rows = (await pool.query('SELECT id, name FROM products WHERE active IS NOT FALSE ORDER BY id')).rows;
      rows.forEach(p => urls.push({ loc: SITE_URL + productPath(p), priority: '0.8' }));
    } catch (e) { console.error('Sitemap products failed:', e.message); }
  }
  res.type('application/xml').send(
    '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    urls.map(u => `  <url><loc>${escAttr(u.loc)}</loc><priority>${u.priority}</priority></url>`).join('\n') +
    '\n</urlset>\n'
  );
});

// Product pages get their own title, description, canonical link, social
// preview and Product structured data in the HTML itself, so search engines
// and link previews see them without running the page's JavaScript.
// Pretty address: /capcut-pro-subscription-14 (old product.html?id=14 still works).
let productTemplate = null;
async function sendProductPage(req, res, id) {
  if (!productTemplate) productTemplate = fs.readFileSync(path.join(__dirname, 'public', 'product.html'), 'utf8');
  let html = productTemplate;
  try {
    const row = HAS_DB && Number.isInteger(id)
      ? (await pool.query('SELECT * FROM products WHERE id = $1 AND active IS NOT FALSE', [id])).rows[0]
      : null;
    if (row) {
      const [plans, faqs] = await Promise.all([
        pool.query('SELECT price FROM product_plans WHERE product_id = $1 AND active = true', [id]).then(r => r.rows),
        pool.query('SELECT question, answer FROM product_faqs WHERE product_id = $1 ORDER BY sort_order ASC, id ASC', [id]).then(r => r.rows)
      ]);
      const prices = plans.map(p => parseFloat(p.price)).filter(n => n > 0);
      const low = prices.length ? Math.min(...prices) : parseFloat(row.price) || 0;
      const high = prices.length ? Math.max(...prices) : low;
      const name = String(row.name || '').trim();
      const cleanName = name.replace(/^[^\p{L}\p{N}]+/u, '').trim() || name;
      const url = SITE_URL + productPath(row);
      const desc = (plainText(row.description) || `${cleanName} অরিজিনাল প্রিমিয়াম অ্যাকাউন্ট বাংলাদেশে সেরা দামে।`).slice(0, 150) +
        ` ৳${Math.round(low)} থেকে শুরু। bKash/Nagad/কার্ডে পেমেন্ট, দ্রুত ডেলিভারি, ওয়ারেন্টি সহ।`;
      const title = `${cleanName} কিনুন বাংলাদেশে — ৳${Math.round(low)} থেকে | PixelSub`;
      const image = absUrl(row.image);
      const ld = {
        '@context': 'https://schema.org', '@type': 'Product',
        name: cleanName, description: desc, image: [image], sku: `PS-${row.id}`, url,
        brand: { '@type': 'Brand', name: 'PixelSub' },
        offers: prices.length > 1
          ? { '@type': 'AggregateOffer', priceCurrency: 'BDT', lowPrice: low, highPrice: high, offerCount: prices.length,
              availability: row.in_stock === false ? 'https://schema.org/OutOfStock' : 'https://schema.org/InStock', url }
          : { '@type': 'Offer', priceCurrency: 'BDT', price: low,
              availability: row.in_stock === false ? 'https://schema.org/OutOfStock' : 'https://schema.org/InStock', url }
      };
      // Breadcrumb (Home > product) and the product's own FAQs, which the
      // page shows in its FAQ tab. Reviews are admin-entered testimonials, so
      // they are deliberately not marked up as ratings.
      const graph = [ld, {
        '@context': 'https://schema.org', '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'PixelSub', item: `${SITE_URL}/` },
          { '@type': 'ListItem', position: 2, name: cleanName, item: url }
        ]
      }];
      const faqItems = faqs
        .map(f => ({ q: plainText(f.question), a: plainText(f.answer) }))
        .filter(f => f.q && f.a);
      if (faqItems.length) {
        graph.push({
          '@context': 'https://schema.org', '@type': 'FAQPage',
          mainEntity: faqItems.map(f => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } }))
        });
      }
      const head = [
        `<title>${escAttr(title)}</title>`,
        `<meta name="description" content="${escAttr(desc)}">`,
        `<link rel="canonical" href="${escAttr(url)}">`,
        `<meta property="og:type" content="product">`,
        `<meta property="og:site_name" content="PixelSub">`,
        `<meta property="og:title" content="${escAttr(title)}">`,
        `<meta property="og:description" content="${escAttr(desc)}">`,
        `<meta property="og:url" content="${escAttr(url)}">`,
        `<meta property="og:image" content="${escAttr(image)}">`,
        `<meta name="twitter:card" content="summary_large_image">`,
        ...graph.map(g => `<script type="application/ld+json">${JSON.stringify(g).replace(/</g, '\\u003c')}</script>`)
      ].join('\n  ');
      html = html
        .replace(/<title>[\s\S]*?<\/title>\s*/, '')
        .replace(/<meta name="description"[^>]*>\s*/, '')
        .replace('</head>', `  ${head}\n</head>`);
    } else {
      html = html.replace('</head>', '  <meta name="robots" content="noindex">\n</head>');
    }
  } catch (e) {
    console.error('Product SEO render failed:', e.message);
  }
  res.type('html').set('Cache-Control', 'no-cache').send(html);
}

app.get(['/product.html', '/product'], (req, res) => sendProductPage(req, res, parseInt(req.query.id, 10)));
app.get(/^\/([a-z0-9-]+)-(\d+)$/, (req, res) => sendProductPage(req, res, parseInt(req.params[1], 10)));

// Guides answer at /guides/<slug> (no .html), the address used in the sitemap.
app.get(/^\/guides\/[a-z0-9-]+\.html$/, (req, res) =>
  res.redirect(301, req.path === '/guides/index.html' ? '/guides/' : req.path.slice(0, -5)));
app.use('/guides', express.static(GUIDES_DIR, { extensions: ['html'], setHeaders: assetCache }));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));
app.use('/admin', express.static(path.join(__dirname, 'admin'), { setHeaders: assetCache }));

// An order link carries the order's private token (?id=..&t=..). The Pixel sends
// the page address to Meta, so the token must never be in the address of a page
// that is shown: move it to a cookie scripts can't read, then open the clean
// address. Links customers saved earlier keep working the same way.
const orderCookie = id => `ps_order_${id}`;
function openOrderPage(res, id, token) {
  if (/^[\w-]{10,100}$/.test(token)) {
    res.cookie(orderCookie(id), token, {
      maxAge: 365 * 24 * 60 * 60 * 1000, httpOnly: true, sameSite: 'lax', secure: IS_PROD,
      path: `/api/order-status/${id}`
    });
  }
  res.set('Cache-Control', 'no-store');
  res.redirect(303, `/order-status.html?id=${id}`);
}
// The token from the request itself, or from the cookie set above.
const orderTokenOk = (req, id, expected, given) =>
  tokenMatches(expected, given) || tokenMatches(expected, readCookie(req, orderCookie(id)));

// Meta's crawlers open addresses the Pixel reported, and already know older
// order links. They have no business on a customer's order.
app.use(['/order-status.html', '/api/order-status'], (req, res, next) => {
  if (/meta-external|facebookexternalhit|facebot|facebookcatalog/i.test(req.headers['user-agent'] || '')) {
    return res.status(403).type('text/plain').send('Forbidden');
  }
  next();
});
app.get('/order-status.html', (req, res, next) => {
  if (req.query.t === undefined) return next();
  const id = parseInt(req.query.id, 10);
  if (!Number.isInteger(id)) return res.redirect(303, '/');
  openOrderPage(res, id, String(req.query.t));
});

app.use(express.static(path.join(__dirname, 'public'), { setHeaders: assetCache }));

// ===== DB guard =====
// Without a database every /api route would throw an opaque 500. Say so clearly instead.
const DB_FREE_ROUTES = ['/pricing'];

app.use('/api', (req, res, next) => {
  if (DB_FREE_ROUTES.includes(req.path)) return next();
  if (!HAS_DB) {
    return res.status(503).json({
      error: 'Database not configured. Set DATABASE_URL in .env and restart the server.'
    });
  }
  next();
});

// ===== Rate limiters =====
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many login attempts. Please try again in 15 minutes.' }
});

const orderLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many orders submitted. Please try again later.' }
});

// ===== File Upload Config =====
// Files are held in memory and written to the database, not to disk — see the
// uploads table comment for why.
const ALLOWED_IMAGE_EXT = /^\.(jpe?g|png|gif|webp|svg)$/i;
const ALLOWED_IMAGE_MIME = /^image\/(jpeg|png|gif|webp|svg\+xml)$/i;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const extOk = ALLOWED_IMAGE_EXT.test(path.extname(file.originalname));
    const mimeOk = ALLOWED_IMAGE_MIME.test(file.mimetype);
    if (extOk && mimeOk) return cb(null, true);
    // Record why, so the route can explain the rejection instead of just
    // reporting "no file uploaded".
    req.uploadRejection = 'Only JPG, PNG, GIF, WEBP or SVG images are allowed.';
    cb(null, false);
  }
});

// ===== Auth Middleware =====
function requireAuth(req, res, next) {
  if (req.session && req.session.isAdmin) return next();
  res.status(401).json({ error: 'Unauthorized' });
}

// ===== AUTH API =====
// Constant-time comparison of the submitted key against ADMIN_KEY. Hashing both
// first gives equal-length buffers, so the key length isn't leaked either.
function adminKeyMatches(submitted) {
  if (!ADMIN_KEY || typeof submitted !== 'string' || !submitted) return false;
  const a = crypto.createHash('sha256').update(submitted.trim()).digest();
  const b = crypto.createHash('sha256').update(ADMIN_KEY).digest();
  return crypto.timingSafeEqual(a, b);
}

app.post('/api/login', loginLimiter, (req, res) => {
  if (!ADMIN_KEY) {
    return res.status(503).json({ error: 'ADMIN_KEY সেট করা নেই — Railway → Variables-এ ADMIN_KEY যোগ করে রিডিপ্লয় করুন।' });
  }
  if (!adminKeyMatches(req.body && req.body.key)) {
    return res.status(401).json({ error: 'Invalid admin key' });
  }
  // New session id on sign-in so a cookie planted before login can't be reused.
  req.session.regenerate((err) => {
    if (err) return res.status(500).json({ error: 'Session error' });
    req.session.isAdmin = true;
    req.session.adminUntil = Date.now() + ADMIN_SESSION_MS;
    req.session.save(() => res.json({ success: true }));
  });
});

app.get('/api/logout', (req, res) => {
  req.session.destroy();
  res.json({ success: true });
});

app.get('/api/auth-check', (req, res) => {
  res.json({ authenticated: !!(req.session && req.session.isAdmin) });
});

// ===== CUSTOMER ACCOUNTS =====
// Email + password, or "Continue with Google" (enabled when GOOGLE_CLIENT_ID and
// GOOGLE_CLIENT_SECRET are set). The customer id lives in the same session cookie
// as the admin flag; the two never grant each other anything.
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
const GOOGLE_CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET || '';
const GOOGLE_ENABLED = !!(GOOGLE_CLIENT_ID && GOOGLE_CLIENT_SECRET);

const accountLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many attempts. Please try again in 15 minutes.' }
});

const publicCustomer = c => ({
  id: c.id, name: c.name, email: c.email, phone: c.phone || '',
  hasPassword: !!c.password_hash, google: !!c.google_id, createdAt: c.created_at || null
});

// New session id on sign-in so a cookie planted before login can't be reused.
function signInCustomer(req, customerId) {
  return new Promise((resolve, reject) => {
    const wasAdmin = !!req.session.isAdmin;
    const adminUntil = req.session.adminUntil;
    req.session.regenerate(err => {
      if (err) return reject(err);
      req.session.customerId = customerId;
      if (wasAdmin) { req.session.isAdmin = true; req.session.adminUntil = adminUntil; }
      req.session.save(e => (e ? reject(e) : resolve()));
    });
  });
}

app.get('/api/account/config', (req, res) => {
  res.json({ google: GOOGLE_ENABLED });
});

app.post('/api/account/register', accountLimiter, async (req, res) => {
  try {
    const name = String(req.body.name || '').trim().slice(0, 255);
    const email = String(req.body.email || '').trim().toLowerCase().slice(0, 255);
    const password = String(req.body.password || '');
    if (!name) return res.status(400).json({ error: 'Please enter your name.' });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Please enter a valid email address.' });
    if (password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters.' });

    const exists = await pool.query('SELECT id FROM customers WHERE email = $1', [email]);
    if (exists.rows.length > 0) return res.status(409).json({ error: 'An account with this email already exists. Please sign in.' });

    const hash = await bcrypt.hash(password, 10);
    const created = await pool.query(
      'INSERT INTO customers (name, email, password_hash) VALUES ($1,$2,$3) RETURNING *',
      [name, email, hash]
    );
    await signInCustomer(req, created.rows[0].id);
    res.json(publicCustomer(created.rows[0]));
  } catch (e) {
    console.error('Register failed:', e.message);
    res.status(500).json({ error: 'Could not create the account. Please try again.' });
  }
});

app.post('/api/account/login', accountLimiter, async (req, res) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const found = await pool.query('SELECT * FROM customers WHERE email = $1', [email]);
    const c = found.rows[0];
    // Same message for "no such account" and "wrong password".
    if (!c || !c.password_hash || !(await bcrypt.compare(password, c.password_hash))) {
      const googleOnly = c && !c.password_hash && c.google_id;
      return res.status(401).json({ error: googleOnly ? 'This account uses Google. Please continue with Google.' : 'Incorrect email or password.' });
    }
    await signInCustomer(req, c.id);
    res.json(publicCustomer(c));
  } catch (e) {
    console.error('Login failed:', e.message);
    res.status(500).json({ error: 'Could not sign in. Please try again.' });
  }
});

app.post('/api/account/logout', (req, res) => {
  delete req.session.customerId;
  res.json({ success: true });
});

app.get('/api/account/me', async (req, res) => {
  try {
    if (!req.session.customerId) return res.json({ customer: null });
    const found = await pool.query('SELECT * FROM customers WHERE id = $1', [req.session.customerId]);
    res.json({ customer: found.rows[0] ? publicCustomer(found.rows[0]) : null });
  } catch (e) { res.status(500).json({ error: 'Could not load account.' }); }
});

// Profile edit: name and phone. Email stays fixed (it identifies the account).
app.put('/api/account/profile', accountLimiter, async (req, res) => {
  try {
    if (!req.session.customerId) return res.status(401).json({ error: 'Please sign in.' });
    const name = String(req.body.name || '').trim().slice(0, 255);
    const phone = String(req.body.phone || '').trim().slice(0, 30);
    if (!name) return res.status(400).json({ error: 'নাম খালি রাখা যাবে না।' });
    if (phone && !/^\+?[0-9][0-9 -]{6,20}$/.test(phone)) return res.status(400).json({ error: 'সঠিক ফোন নম্বর দিন।' });
    const saved = await pool.query('UPDATE customers SET name = $1, phone = $2 WHERE id = $3 RETURNING *', [name, phone, req.session.customerId]);
    if (!saved.rows[0]) return res.status(404).json({ error: 'Account not found.' });
    res.json(publicCustomer(saved.rows[0]));
  } catch (e) {
    console.error('Profile update failed:', e.message);
    res.status(500).json({ error: 'Could not save. Please try again.' });
  }
});

// Change password. Accounts made with Google have none yet, so they can set
// one without a current password; everyone else must give the current one.
app.post('/api/account/password', accountLimiter, async (req, res) => {
  try {
    if (!req.session.customerId) return res.status(401).json({ error: 'Please sign in.' });
    const current = String(req.body.current || '');
    const next = String(req.body.next || '');
    if (next.length < 8) return res.status(400).json({ error: 'নতুন পাসওয়ার্ড কমপক্ষে ৮ অক্ষরের হতে হবে।' });
    const c = (await pool.query('SELECT * FROM customers WHERE id = $1', [req.session.customerId])).rows[0];
    if (!c) return res.status(404).json({ error: 'Account not found.' });
    if (c.password_hash && !(await bcrypt.compare(current, c.password_hash))) {
      return res.status(400).json({ error: 'বর্তমান পাসওয়ার্ড ঠিক নেই।' });
    }
    const hash = await bcrypt.hash(next, 10);
    await pool.query('UPDATE customers SET password_hash = $1 WHERE id = $2', [hash, c.id]);
    res.json({ success: true });
  } catch (e) {
    console.error('Password change failed:', e.message);
    res.status(500).json({ error: 'Could not change the password. Please try again.' });
  }
});

// Only orders placed while signed in to this account. Matching by email alone
// would let anyone who registers with someone else's email read their deliveries.
app.get('/api/account/orders', async (req, res) => {
  try {
    if (!req.session.customerId) return res.status(401).json({ error: 'Please sign in.' });
    const load = () => pool.query(
      'SELECT id, items, delivery, total, status, payment_status, created_at, paid_at, access_token FROM orders WHERE customer_id = $1 ORDER BY created_at DESC',
      [req.session.customerId]
    );
    let result = await load();

    // Catch up recent unpaid orders with EPS (customer may have closed the tab
    // before returning from the payment page), same as the order status page.
    const recentUnpaid = result.rows.filter(o =>
      o.payment_status === 'unpaid' && Date.now() - new Date(o.created_at).getTime() < 3 * 60 * 60 * 1000);
    if (recentUnpaid.length) {
      for (const o of recentUnpaid.slice(0, 5)) await settleOrderPayment(o.id, req).catch(() => {});
      result = await load();
    }

    res.json(result.rows.map(o => {
      const items = asArray(o.items);
      const delivery = asArray(o.delivery);
      const paid = o.payment_status === 'paid';
      return {
        id: o.id,
        total: parseFloat(o.total),
        status: o.status,
        paymentStatus: o.payment_status,
        createdAt: o.created_at,
        paidAt: o.paid_at,
        items: items.map((it, i) => {
          const d = delivery[i] || {};
          const delivered = d.status === 'delivered';
          return {
            name: it.name, plan: it.plan, qty: it.qty, device: it.device ? (DEVICES[it.device]?.label || it.device) : null,
            type: it.deliveryType || 'shared',
            delivered,
            deliveredAt: delivered ? (d.at || null) : null,
            // Account details only on a paid order — the customer's own data.
            delivery: paid && delivered ? (d.text || '') : ''
          };
        }),
        link: o.access_token ? `/order-status.html?id=${o.id}&t=${encodeURIComponent(o.access_token)}` : null
      };
    }));
  } catch (e) {
    console.error('Account orders failed:', e.message);
    res.status(500).json({ error: 'Could not load orders.' });
  }
});

// --- Google sign-in (OAuth 2.0 authorization code flow) ---
function googleRedirectUri(req) {
  return `${(process.env.SITE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '')}/auth/google/callback`;
}

app.get('/auth/google', (req, res) => {
  if (!GOOGLE_ENABLED) return res.redirect('/login.html?error=google_off');
  const state = crypto.randomBytes(16).toString('hex');
  req.session.googleState = state;
  const params = new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID,
    redirect_uri: googleRedirectUri(req),
    response_type: 'code',
    scope: 'openid email profile',
    state,
    prompt: 'select_account'
  });
  res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params}`);
});

app.get('/auth/google/callback', async (req, res) => {
  const fail = code => res.redirect(`/login.html?error=${code}`);
  try {
    const expected = req.session.googleState;
    delete req.session.googleState;
    if (!GOOGLE_ENABLED || !req.query.code || !expected || req.query.state !== expected) return fail('google');

    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code: String(req.query.code),
        client_id: GOOGLE_CLIENT_ID,
        client_secret: GOOGLE_CLIENT_SECRET,
        redirect_uri: googleRedirectUri(req),
        grant_type: 'authorization_code'
      }),
      signal: AbortSignal.timeout(15000)
    });
    const tokens = await tokenRes.json();
    if (!tokenRes.ok || !tokens.access_token) return fail('google');

    const infoRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
      signal: AbortSignal.timeout(15000)
    });
    const info = await infoRes.json();
    if (!infoRes.ok || !info.sub || !info.email || info.email_verified === false) return fail('google');

    const email = String(info.email).toLowerCase();
    let found = await pool.query('SELECT * FROM customers WHERE google_id = $1', [info.sub]);
    let customer = found.rows[0];
    if (!customer) {
      // Google has verified the email, so it is safe to attach to an existing account.
      found = await pool.query('SELECT * FROM customers WHERE email = $1', [email]);
      if (found.rows[0]) {
        customer = (await pool.query('UPDATE customers SET google_id = $1 WHERE id = $2 RETURNING *', [info.sub, found.rows[0].id])).rows[0];
      } else {
        customer = (await pool.query(
          'INSERT INTO customers (name, email, google_id) VALUES ($1,$2,$3) RETURNING *',
          [String(info.name || email.split('@')[0]).slice(0, 255), email, info.sub]
        )).rows[0];
      }
    }
    await signInCustomer(req, customer.id);
    res.redirect('/account.html');
  } catch (e) {
    console.error('Google sign-in failed:', e.message);
    fail('google');
  }
});

// ===== Row mappers =====
const DELIVERY_TYPES = ['shared', 'personal'];

// Devices a customer can pick on "device select" products. Shared plans are
// phone-only; personal plans allow computers too. Keep in sync with script.js.
const DEVICES = {
  android: { label: 'Android phone', mobile: true },
  iphone: { label: 'iPhone', mobile: true },
  windows: { label: 'Windows PC', mobile: false },
  mac: { label: 'MacBook', mobile: false }
};

const { PLAN_DELIVERY, planAccess, planDelivery, lineDeliveryType } = require('./lib/delivery');

// Only a plain #rgb / #rrggbb colour is stored or sent, so it is safe in a style attribute.
const cleanColor = (v) => {
  const s = String(v || '').trim();
  return /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(s) ? s.toLowerCase() : '';
};

// Only plain http(s) links or paths on this site (e.g. /tutorials/x.mp4) are
// kept, so a stored value can never become a javascript: URL on the page.
const cleanUrl = v => {
  const s = String(v || '').trim().slice(0, 500);
  return /^(https?:\/\/|\/(?![\/\\]))[^\s"'<>]*$/i.test(s) ? s : '';
};

function mapProduct(row, req) {
  const isAdmin = !!(req && req.session && req.session.isAdmin);
  return {
    deliveryType: row.delivery_type === 'personal' ? 'personal' : 'shared',
    deviceSelect: row.device_select === true,
    // Present only for supplier-managed products: null = unlimited, else units left.
    ...(row.supplier_stock === null || row.supplier_stock === undefined
      ? {}
      : { supplierStock: row.supplier_stock < 0 ? null : row.supplier_stock }),
    // The bot's own product identifier is only useful to the admin.
    ...(isAdmin ? { botProductKey: row.bot_product_key || '' } : {}),
    id: row.id, name: row.name, category: row.category,
    price: parseFloat(row.price),
    originalPrice: row.original_price ? parseFloat(row.original_price) : null,
    image: row.image, badge: row.badge, description: row.description,
    imageBg: cleanColor(row.image_bg) || null,
    tutorialUrl: cleanUrl(row.tutorial_url),
    featured: row.featured, bestSeller: row.best_seller, active: row.active,
    showFirst: row.show_first === true,
    // Older rows predate the column, so treat null as in stock.
    inStock: row.in_stock !== false
  };
}

// Cost is only sent to the admin, never to the storefront.
function mapPlan(row, withCost = false) {
  const validity = row.validity || '';
  const pkg = row.package_type || '';
  return {
    ...(withCost === true ? { cost: row.cost !== null && row.cost !== undefined ? parseFloat(row.cost) : null } : {}),
    id: row.id,
    validity,
    packageType: pkg,
    // What the storefront shows on the plan row.
    label: [validity, pkg].filter(Boolean).join(' — ') || 'Standard',
    sublabel: row.sublabel || '',
    price: parseFloat(row.price),
    originalPrice: row.original_price ? parseFloat(row.original_price) : null,
    sortOrder: row.sort_order,
    delivery: planDelivery(row), // auto (bot) | manual (admin)
    // Shown on the product page while this plan is selected.
    description: row.description || '',
    // Plans with their own supplier key carry their own stock.
    ...(row.supplier_stock === null || row.supplier_stock === undefined
      ? {}
      : { supplierStock: row.supplier_stock < 0 ? null : row.supplier_stock, inStock: row.supplier_stock !== 0 }),
    ...(withCost === true ? { botProductKey: row.bot_product_key || '' } : {})
  };
}

// ===== PRODUCTS API =====
app.get('/api/products', async (req, res) => {
  try {
    // Pinned first, then in-stock before sold-out, then oldest to newest.
    // Sinking sold-out items keeps the top of each list buyable.
    // Hidden products (e.g. unticked on the Supplier page) are left out of the
    // store; the admin still sees them.
    const isAdmin = !!(req.session && req.session.isAdmin);
    const result = await pool.query(
      `SELECT * FROM products ${isAdmin ? '' : 'WHERE active IS NOT FALSE'} ORDER BY show_first DESC, in_stock DESC, id ASC`
    );
    if (!isAdmin) return res.json(result.rows.map(r => mapProduct(r, req)));
    // Admin: also which supplier IDs each product sells through its plans.
    const planKeys = new Map();
    (await pool.query("SELECT product_id, bot_product_key FROM product_plans WHERE active = true AND bot_product_key <> ''")).rows
      .forEach(r => {
        const key = String(r.bot_product_key || '').trim();
        if (!/^\d+$/.test(key)) return;
        if (!planKeys.has(r.product_id)) planKeys.set(r.product_id, []);
        planKeys.get(r.product_id).push(key);
      });
    res.json(result.rows.map(r => ({ ...mapProduct(r, req), planBotKeys: planKeys.get(r.id) || [] })));
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Returns the product plus its plans, FAQs and reviews so the detail page
// needs a single request.
app.get('/api/products/:id', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid product id' });

    const result = await pool.query('SELECT * FROM products WHERE id = $1', [id]);
    const hidden = result.rows[0] && result.rows[0].active === false && !(req.session && req.session.isAdmin);
    if (result.rows.length === 0 || hidden) return res.status(404).json({ error: 'Not found' });

    const [plans, faqs, reviews] = await Promise.all([
      pool.query(
        'SELECT * FROM product_plans WHERE product_id = $1 AND active = true ORDER BY sort_order ASC, id ASC',
        [id]
      ),
      pool.query(
        'SELECT * FROM product_faqs WHERE product_id = $1 ORDER BY sort_order ASC, id ASC',
        [id]
      ),
      pool.query(
        'SELECT * FROM product_reviews WHERE product_id = $1 ORDER BY created_at DESC',
        [id]
      )
    ]);

    res.json({
      ...mapProduct(result.rows[0], req),
      plans: plans.rows.map(r => mapPlan(r, !!(req.session && req.session.isAdmin))),
      faqs: faqs.rows.map(r => ({ id: r.id, question: r.question, answer: r.answer })),
      reviews: reviews.rows.map(r => ({
        id: r.id, author: r.author, rating: r.rating, body: r.body, createdAt: r.created_at
      }))
    });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// After a product is saved: a supplier-linked product takes its stock from the
// bot right away (the form's In stock box is ignored for it); a product that is
// no longer linked gets its stock back under admin control.
async function applySupplierStock(row) {
  if (!row) return row;
  const planLinked = (await pool.query(
    "SELECT bot_product_key FROM product_plans WHERE product_id = $1 AND bot_product_key <> ''", [row.id]
  )).rows.some(r => /^\d+$/.test(String(r.bot_product_key || '').trim()));
  if (isSupplierLinked(row) || planLinked) {
    try { await syncSupplierStock(30000); } catch (e) { console.error('Supplier stock sync failed:', e.message); }
  } else if (row.supplier_stock !== null && row.supplier_stock !== undefined) {
    await pool.query('UPDATE products SET supplier_stock = NULL WHERE id = $1', [row.id]);
  } else {
    return row;
  }
  return (await pool.query('SELECT * FROM products WHERE id = $1', [row.id])).rows[0] || row;
}

app.post('/api/products', requireAuth, async (req, res) => {
  try {
    const { name, category, price, originalPrice, image, badge, description, featured, bestSeller, showFirst, inStock, deliveryType, botProductKey, deviceSelect, imageBg, tutorialUrl } = req.body;
    const result = await pool.query(
      'INSERT INTO products (name, category, price, original_price, image, badge, description, featured, best_seller, show_first, in_stock, delivery_type, bot_product_key, device_select, image_bg, tutorial_url) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING *',
      [name || 'Untitled', category || 'software', price || 0, originalPrice || null, image || '', badge || null, description || '', featured || false, bestSeller || false, showFirst || false, inStock !== false, 'personal' /* delivery is chosen per plan now */, String(botProductKey || '').trim().slice(0, 255), deviceSelect === true, cleanColor(imageBg), cleanUrl(tutorialUrl)]
    );
    const row = await applySupplierStock(result.rows[0]);
    res.json(mapProduct(row, req));
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.put('/api/products/:id', requireAuth, async (req, res) => {
  try {
    const { name, category, price, originalPrice, image, badge, description, featured, bestSeller, showFirst, inStock, deliveryType, botProductKey, deviceSelect, imageBg, tutorialUrl } = req.body;
    const result = await pool.query(
      'UPDATE products SET name=$1, category=$2, price=$3, original_price=$4, image=$5, badge=$6, description=$7, featured=$8, best_seller=$9, show_first=$10, in_stock=$11, delivery_type=$12, bot_product_key=$13, device_select=$14, image_bg=$16, tutorial_url=$17 WHERE id=$15 RETURNING *',
      [name, category, parseFloat(price) || 0, originalPrice ? parseFloat(originalPrice) : null, image, badge || null, description, featured || false, bestSeller || false, showFirst || false, inStock !== false, 'personal' /* delivery is chosen per plan now */, String(botProductKey || '').trim().slice(0, 255), deviceSelect === true, req.params.id, cleanColor(imageBg), cleanUrl(tutorialUrl)]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Not found' });
    res.json(mapProduct(await applySupplierStock(result.rows[0]), req));
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.delete('/api/products/:id', requireAuth, async (req, res) => {
  try {
    await pool.query('DELETE FROM products WHERE id = $1', [req.params.id]);
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ===== PLANS API =====
// Plans replace the whole set for a product in one call: the admin form edits
// them as a list, so diffing individual rows would add nothing.
app.put('/api/products/:id/plans', requireAuth, async (req, res) => {
  const client = await pool.connect();
  try {
    const productId = parseInt(req.params.id, 10);
    if (!Number.isInteger(productId)) return res.status(400).json({ error: 'Invalid product id' });

    const plans = Array.isArray(req.body.plans) ? req.body.plans : null;
    if (!plans) return res.status(400).json({ error: 'plans must be an array' });
    if (plans.length > 20) return res.status(400).json({ error: 'Too many plans (max 20)' });

    for (const p of plans) {
      if (!String(p.validity || '').trim()) {
        return res.status(400).json({ error: 'Every plan needs a validity (e.g. "1 Month")' });
      }
      if (!(Number(p.price) >= 0)) {
        return res.status(400).json({ error: `Plan "${p.validity}" needs a valid price` });
      }
    }

    const exists = await client.query('SELECT id FROM products WHERE id = $1', [productId]);
    if (exists.rows.length === 0) return res.status(404).json({ error: 'Product not found' });

    await client.query('BEGIN');
    await client.query('DELETE FROM product_plans WHERE product_id = $1', [productId]);

    for (let i = 0; i < plans.length; i++) {
      const p = plans[i];
      await client.query(
        'INSERT INTO product_plans (product_id, validity, package_type, sublabel, price, original_price, sort_order, delivery_mode, cost, bot_product_key, description) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
        [
          productId,
          String(p.validity).trim().slice(0, 100),
          String(p.packageType || '').trim().slice(0, 100),
          String(p.sublabel || '').trim().slice(0, 150),
          Number(p.price),
          p.originalPrice ? Number(p.originalPrice) : null,
          i,
          PLAN_DELIVERY.includes(p.delivery) ? p.delivery : 'auto',
          p.cost !== null && p.cost !== undefined && p.cost !== '' && Number(p.cost) >= 0 ? Number(p.cost) : null,
          String(p.botProductKey || '').trim().slice(0, 255),
          String(p.description || '').trim().slice(0, 5000)
        ]
      );
    }
    await client.query('COMMIT');

    // Plans were re-created, so their bot stock is blank: fill it in now.
    try { await syncSupplierStock(30000); } catch (e) { console.error('Supplier stock sync failed:', e.message); }

    const saved = await client.query(
      'SELECT * FROM product_plans WHERE product_id = $1 ORDER BY sort_order ASC, id ASC',
      [productId]
    );
    res.json(saved.rows.map(r => mapPlan(r, true)));
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    res.status(500).json({ error: e.message });
  } finally {
    client.release();
  }
});

// ===== FAQ API =====
app.put('/api/products/:id/faqs', requireAuth, async (req, res) => {
  const client = await pool.connect();
  try {
    const productId = parseInt(req.params.id, 10);
    if (!Number.isInteger(productId)) return res.status(400).json({ error: 'Invalid product id' });

    const faqs = Array.isArray(req.body.faqs) ? req.body.faqs : null;
    if (!faqs) return res.status(400).json({ error: 'faqs must be an array' });
    if (faqs.length > 50) return res.status(400).json({ error: 'Too many FAQs (max 50)' });

    const clean = faqs
      .map(f => ({ question: String(f.question || '').trim(), answer: String(f.answer || '').trim() }))
      .filter(f => f.question);

    await client.query('BEGIN');
    await client.query('DELETE FROM product_faqs WHERE product_id = $1', [productId]);
    for (let i = 0; i < clean.length; i++) {
      await client.query(
        'INSERT INTO product_faqs (product_id, question, answer, sort_order) VALUES ($1,$2,$3,$4)',
        [productId, clean[i].question, clean[i].answer, i]
      );
    }
    await client.query('COMMIT');

    const saved = await client.query(
      'SELECT * FROM product_faqs WHERE product_id = $1 ORDER BY sort_order ASC, id ASC',
      [productId]
    );
    res.json(saved.rows.map(r => ({ id: r.id, question: r.question, answer: r.answer })));
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    res.status(500).json({ error: e.message });
  } finally {
    client.release();
  }
});

// ===== REVIEWS API =====
app.put('/api/products/:id/reviews', requireAuth, async (req, res) => {
  const client = await pool.connect();
  try {
    const productId = parseInt(req.params.id, 10);
    if (!Number.isInteger(productId)) return res.status(400).json({ error: 'Invalid product id' });

    const reviews = Array.isArray(req.body.reviews) ? req.body.reviews : null;
    if (!reviews) return res.status(400).json({ error: 'reviews must be an array' });
    if (reviews.length > 100) return res.status(400).json({ error: 'Too many reviews (max 100)' });

    const clean = reviews
      .map(r => ({
        author: String(r.author || '').trim().slice(0, 150),
        rating: Math.min(Math.max(parseInt(r.rating, 10) || 5, 1), 5),
        body: String(r.body || '').trim()
      }))
      .filter(r => r.author);

    await client.query('BEGIN');
    await client.query('DELETE FROM product_reviews WHERE product_id = $1', [productId]);
    for (const r of clean) {
      await client.query(
        'INSERT INTO product_reviews (product_id, author, rating, body) VALUES ($1,$2,$3,$4)',
        [productId, r.author, r.rating, r.body]
      );
    }
    await client.query('COMMIT');

    const saved = await client.query(
      'SELECT * FROM product_reviews WHERE product_id = $1 ORDER BY created_at DESC',
      [productId]
    );
    res.json(saved.rows.map(r => ({
      id: r.id, author: r.author, rating: r.rating, body: r.body, createdAt: r.created_at
    })));
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    res.status(500).json({ error: e.message });
  } finally {
    client.release();
  }
});

// ===== UPLOAD API =====
app.post('/api/upload', requireAuth, (req, res) => {
  upload.single('image')(req, res, async (err) => {
    if (err) {
      const tooBig = err.code === 'LIMIT_FILE_SIZE';
      return res.status(400).json({
        error: tooBig ? 'Image is larger than 5 MB.' : 'Upload failed.'
      });
    }
    if (!req.file) {
      return res.status(400).json({ error: req.uploadRejection || 'No file uploaded' });
    }

    try {
      const result = await pool.query(
        'INSERT INTO uploads (filename, mime_type, size_bytes, data) VALUES ($1,$2,$3,$4) RETURNING id',
        [
          req.file.originalname.slice(0, 255),
          req.file.mimetype,
          req.file.size,
          req.file.buffer
        ]
      );
      res.json({ url: `/uploads/${result.rows[0].id}` });
    } catch (e) {
      console.error('Upload failed:', e.message);
      res.status(500).json({ error: 'Could not save image.' });
    }
  });
});

// Serves an uploaded image. Cached hard because the id makes each URL unique —
// a replaced image gets a new id, so a stale cache can never be served.
app.get('/uploads/:id', async (req, res, next) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id)) return next();
  if (!HAS_DB) return res.status(503).send('Database not configured');

  try {
    const result = await pool.query(
      'SELECT mime_type, data FROM uploads WHERE id = $1',
      [id]
    );
    if (result.rows.length === 0) return res.status(404).send('Not found');

    const { mime_type, data } = result.rows[0];
    res.set({
      'Content-Type': mime_type,
      'Cache-Control': 'public, max-age=31536000, immutable',
      // SVGs can carry script; block it since these are served same-origin.
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:",
      'X-Content-Type-Options': 'nosniff'
    });
    res.send(data);
  } catch (e) {
    console.error('Image fetch failed:', e.message);
    res.status(500).send('Error loading image');
  }
});

// ===== SETTINGS API =====
app.get('/api/settings', async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM settings');
    const settings = {};
    // bot* keys hold the delivery bot's URL and secret key — never public.
    result.rows.forEach(row => { if (!row.key.startsWith('bot')) settings[row.key] = row.value; });
    res.json(settings);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/settings', requireAuth, async (req, res) => {
  try {
    for (const [key, value] of Object.entries(req.body)) {
      // Bot credentials are managed only through /api/integration.
      if (key.startsWith('bot')) continue;
      await pool.query(
        'INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = $2',
        [key, value]
      );
    }
    const result = await pool.query('SELECT * FROM settings');
    const settings = {};
    result.rows.forEach(row => { if (!row.key.startsWith('bot')) settings[row.key] = row.value; });
    res.json(settings);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ===== ORDERS API =====
// Payment is online only, through EPS. Orders are created unpaid, the customer
// is sent to EPS, and the order is confirmed only after the server has asked EPS
// whether the payment really succeeded. Then:
//   * "personal" products are delivered automatically through the Telegram bot API
//   * "shared" products wait for an admin to deliver them from the admin panel
const eps = require('./lib/eps');
const bot = require('./lib/bot');

const statusLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 200,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please wait a moment.' }
});

function siteBaseUrl(req) {
  return (process.env.SITE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
}

function asArray(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string') { try { const v = JSON.parse(value); return Array.isArray(v) ? v : []; } catch (e) { return []; } }
  return [];
}

async function getBotConfig() {
  const r = await pool.query("SELECT key, value FROM settings WHERE key IN ('botApiUrl','botApiKey','botBodyTemplate')");
  const m = Object.fromEntries(r.rows.map(x => [x.key, x.value]));
  return { url: String(m.botApiUrl || '').trim(), key: String(m.botApiKey || '').trim(), template: m.botBodyTemplate || '' };
}

function tokenMatches(expected, given) {
  const a = Buffer.from(String(expected || ''));
  const b = Buffer.from(String(given || ''));
  return a.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b);
}

app.post('/api/orders', orderLimiter, async (req, res) => {
  try {
    const { customerPhone, customerName, customerEmail, note, items } = req.body;

    // --- Who is ordering ---
    // Signed in: details come from the account and the order shows under My Account.
    // Guest: name, email and phone come from the checkout form; the order page
    // link (with its access token) is how they get back to it.
    let account = null;
    if (req.session && req.session.customerId) {
      account = (await pool.query('SELECT name, email, phone FROM customers WHERE id = $1', [req.session.customerId])).rows[0] || null;
      if (!account) delete req.session.customerId;
    }
    let email, name, phone;
    if (account) {
      email = account.email;
      name = String(account.name || '').trim() || email.split('@')[0];
      // The phone saved in My Account is used when the request has none.
      phone = String(customerPhone || account.phone || '').trim();
    } else {
      // Guests only need a WhatsApp number; name and email are optional.
      phone = String(customerPhone || '').trim().slice(0, 30);
      if (!/^\+?[0-9][0-9 -]{6,20}$/.test(phone)) return res.status(400).json({ error: 'সঠিক WhatsApp নম্বর দিন (যেমন 01XXXXXXXXX)।', field: 'phone' });
      name = String(customerName || '').trim().slice(0, 255) || 'Guest';
      email = String(customerEmail || '').trim().toLowerCase().slice(0, 255);
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) email = '';
    }
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'Your cart is empty.' });
    }
    if (items.length > 50) {
      return res.status(400).json({ error: 'Too many items in one order.' });
    }
    if (!eps.isConfigured()) {
      return res.status(503).json({ error: 'Online payment is not available right now. Please contact support.' });
    }

    // --- Price the order from the database, ignoring any client-sent price ---
    const ids = [...new Set(items.map(i => parseInt(i.productId ?? i.id, 10)).filter(Number.isInteger))];
    if (ids.length === 0) {
      return res.status(400).json({ error: 'No valid products in cart.' });
    }

    const lookup = await pool.query(
      'SELECT id, name, price, in_stock, delivery_type, bot_product_key, device_select FROM products WHERE id = ANY($1::int[]) AND active IS NOT FALSE',
      [ids]
    );
    const priceMap = new Map(lookup.rows.map(r => [r.id, r]));

    // Plans referenced by the cart. Fetched with their product_id so a planId
    // cannot be borrowed from a different product.
    const planIds = [...new Set(items.map(i => parseInt(i.planId, 10)).filter(Number.isInteger))];
    const planMap = new Map();
    if (planIds.length > 0) {
      const planRows = await pool.query(
        'SELECT * FROM product_plans WHERE id = ANY($1::int[]) AND active = true',
        [planIds]
      );
      planRows.rows.forEach(r => planMap.set(r.id, r));
    }

    let total = 0;
    const pricedItems = [];

    for (const item of items) {
      const productId = parseInt(item.productId ?? item.id, 10);
      const product = priceMap.get(productId);
      if (!product) {
        return res.status(400).json({ error: `Product ${productId} is unavailable.` });
      }
      // Checked here, not just hidden in the UI: a stale cart or a direct
      // request could otherwise order something that has sold out.
      if (product.in_stock === false) {
        return res.status(409).json({ error: `${product.name} is out of stock.` });
      }

      const qty = Math.min(Math.max(parseInt(item.qty, 10) || 1, 1), 99);
      const planId = parseInt(item.planId, 10);

      let unitPrice;
      let unitCost = null;
      let planLabel = null;

      if (Number.isInteger(planId)) {
        const plan = planMap.get(planId);
        if (!plan) {
          return res.status(400).json({ error: 'A selected plan is no longer available.' });
        }
        if (plan.product_id !== productId) {
          return res.status(400).json({ error: 'Plan does not belong to that product.' });
        }
        if (plan.supplier_stock === 0) {
          return res.status(409).json({ error: `${product.name} (${[plan.validity, plan.package_type].filter(Boolean).join(' — ')}) এর স্টক শেষ হয়ে গেছে।` });
        }
        unitPrice = parseFloat(plan.price);
        if (plan.cost !== null && plan.cost !== undefined) unitCost = parseFloat(plan.cost);
        planLabel = [plan.validity, plan.package_type].filter(Boolean).join(' — ') || null;
      } else {
        // Product has no plans configured — use its own price.
        unitPrice = parseFloat(product.price);
      }

      // Device choice, only for products that ask for it (e.g. CapCut).
      let device = null;
      if (product.device_select) {
        device = Object.prototype.hasOwnProperty.call(DEVICES, item.device) ? item.device : null;
        if (!device) {
          return res.status(400).json({ error: `Please choose your device for ${product.name}.` });
        }
        const plan = Number.isInteger(planId) ? planMap.get(planId) : null;
        if (planAccess(plan) === 'shared' && !DEVICES[device].mobile) {
          return res.status(400).json({ error: `Shared ${product.name} works on phones only. Choose Android or iPhone.` });
        }
      }

      // The plan's Delivery setting decides: auto -> bot, manual -> admin.
      // A product sold without plans goes to the bot.
      const deliveryType = lineDeliveryType(product, Number.isInteger(planId) ? planMap.get(planId) : null);

      total += unitPrice * qty;
      pricedItems.push({
        productId, name: product.name, qty,
        planId: Number.isInteger(planId) ? planId : null,
        plan: planLabel,
        price: unitPrice, lineTotal: unitPrice * qty,
        // Our cost per unit at order time (admin profit stats only).
        cost: unitCost,
        // Snapshot at order time so later edits to the product cannot change how
        // an already-paid order gets delivered.
        deliveryType,
        // The plan's own supplier product wins over the product's.
        botProductKey: String((Number.isInteger(planId) && planMap.get(planId).bot_product_key) || product.bot_product_key || '').trim(),
        device
      });
    }

    if (!(total > 0)) {
      return res.status(400).json({ error: 'Order total must be greater than zero.' });
    }

    // Supplier-delivered lines: make sure the bot can actually fill them before
    // the customer pays. If the bot can't be reached, the stored stock state
    // (checked above) stands and delivery will report any shortage.
    const need = new Map();
    for (const it of pricedItems) {
      const key = String(it.botProductKey || '').trim();
      if (it.deliveryType !== 'personal' || !/^\d+$/.test(key)) continue;
      const cur = need.get(key) || { qty: 0, name: it.plan ? `${it.name} (${it.plan})` : it.name };
      cur.qty += it.qty;
      need.set(key, cur);
    }
    if (need.size > 0) {
      let stockMap = null;
      try { stockMap = await getSupplierStockMap(15000); } catch (e) { console.error('Stock check skipped:', e.message); }
      if (stockMap) {
        for (const [key, { qty, name }] of need) {
          const left = Object.prototype.hasOwnProperty.call(stockMap, key) ? stockMap[key] : 0;
          if (left === null) continue; // unlimited
          if (left <= 0) {
            syncSupplierStockQuietly(15000);
            return res.status(409).json({ error: `${name} এর স্টক শেষ হয়ে গেছে।` });
          }
          if (left < qty) {
            return res.status(409).json({ error: `${name} — মাত্র ${left}টি স্টকে আছে।` });
          }
        }
      }
    }

    const delivery = pricedItems.map((it, index) => ({
      index, type: it.deliveryType, status: 'pending', text: '', error: ''
    }));
    // EPS wants a unique, digits-only id of at least 10 digits: time (13) + 6 random digits.
    const merchantTxnId = `${Date.now()}${String(crypto.randomInt(0, 1000000)).padStart(6, '0')}`;
    const accessToken = crypto.randomBytes(24).toString('base64url');

    const inserted = await pool.query(
      `INSERT INTO orders (customer_name, customer_email, customer_phone, note, payment_method,
         items, total, status, payment_status, merchant_txn_id, access_token, delivery, customer_id, meta_ctx)
       VALUES ($1,$2,$3,$4,'eps',$5,$6,'pending','unpaid',$7,$8,$9,$10,$11) RETURNING id`,
      [
        name.slice(0, 255), email.slice(0, 255), phone.slice(0, 50),
        String(note || '').slice(0, 1000), JSON.stringify(pricedItems), total,
        merchantTxnId, accessToken, JSON.stringify(delivery),
        account ? req.session.customerId : null, // null = guest order
        JSON.stringify(metaClientContext(req))
      ]
    );
    const orderId = inserted.rows[0].id;

    // --- Hand the customer over to EPS ---
    const base = siteBaseUrl(req);
    const back = result => `${base}/payment/eps/${result}?order=${orderId}&t=${encodeURIComponent(accessToken)}`;
    try {
      const payment = await eps.initializePayment({
        merchantTransactionId: merchantTxnId,
        orderId,
        amount: total,
        // EPS requires an email; a guest who gave none gets a placeholder on the shop's domain.
        customer: { name, email: email || `guest@${String(req.hostname || 'pixelsub.shop').replace(/^www\./, '')}`, phone },
        productName: pricedItems.map(i => i.name).join(', '),
        itemCount: pricedItems.length,
        urls: { success: back('success'), fail: back('fail'), cancel: back('cancel') },
        ip: req.ip
      });
      if (payment.epsTransactionId) {
        await pool.query('UPDATE orders SET eps_txn_id = $1 WHERE id = $2', [payment.epsTransactionId, orderId]);
      }
      res.json({ orderId, token: accessToken, redirectUrl: payment.redirectUrl });
    } catch (e) {
      console.error('EPS initialize failed:', e.message);
      await pool.query("UPDATE orders SET payment_status = 'failed', status = 'cancelled' WHERE id = $1", [orderId]);
      res.status(502).json({ error: 'Could not start the payment. Please try again in a moment.' });
    }
  } catch (e) {
    console.error('Order creation failed:', e.message);
    res.status(500).json({ error: 'Could not place order. Please try again.' });
  }
});

// Confirms with EPS whether an order was paid and, the first time it is seen as
// paid, kicks off delivery. Safe to call repeatedly and from several places
// (return URL, status polling): the UPDATE ... WHERE payment_status = 'unpaid'
// lets exactly one caller claim the payment.
async function settleOrderPayment(orderId, req) {
  const found = await pool.query('SELECT * FROM orders WHERE id = $1', [orderId]);
  const order = found.rows[0];
  if (!order || !order.merchant_txn_id || order.payment_status !== 'unpaid') return order;

  let check;
  try {
    check = await eps.checkPayment(order.merchant_txn_id);
  } catch (e) {
    console.error(`EPS status check failed for order ${orderId}:`, e.message);
    return order;
  }
  if (!check.paid) return order;

  // Amounts are fixed server-side when the payment is initialised, but verify
  // anyway whenever EPS tells us what it charged.
  if (Number.isFinite(check.amount) && Math.abs(check.amount - Number(order.total)) > 0.01) {
    console.error(`EPS amount mismatch on order ${orderId}: paid ${check.amount}, expected ${order.total}`);
    await pool.query("UPDATE orders SET payment_status = 'mismatch' WHERE id = $1 AND payment_status = 'unpaid'", [orderId]);
    return (await pool.query('SELECT * FROM orders WHERE id = $1', [orderId])).rows[0];
  }

  const claimed = await pool.query(
    `UPDATE orders SET payment_status = 'paid', paid_at = NOW(),
       eps_txn_id = COALESCE($2, eps_txn_id),
       status = CASE WHEN status IN ('pending','cancelled') THEN 'confirmed' ELSE status END
     WHERE id = $1 AND payment_status = 'unpaid' RETURNING *`,
    [orderId, check.epsTransactionId]
  );

  if (claimed.rows.length > 0) {
    const paid = claimed.rows[0];
    notifyPaidOrder(paid);
    sendMetaPurchaseEvent(paid); // not awaited; never blocks the payment flow
    // Not awaited: the bot can be slow and the customer's page polls for the result.
    fulfillOrder(orderId).catch(err => console.error(`Fulfil order ${orderId} failed:`, err.message));
    return paid;
  }
  return (await pool.query('SELECT * FROM orders WHERE id = $1', [orderId])).rows[0];
}

function blankDelivery(items, delivery) {
  while (delivery.length < items.length) {
    delivery.push({ index: delivery.length, type: items[delivery.length].deliveryType || 'shared', status: 'pending', text: '', error: '' });
  }
  return delivery;
}

// Delivers every personal item that has not been delivered yet via the bot.
// Shared items are left for an admin. Failures are recorded per item so the
// admin can see why and retry.
const fulfilling = new Set();

async function fulfillOrder(orderId) {
  if (fulfilling.has(orderId)) return;
  fulfilling.add(orderId);
  try {
    const found = await pool.query('SELECT * FROM orders WHERE id = $1', [orderId]);
    const order = found.rows[0];
    if (!order || order.payment_status !== 'paid') return;

    const items = asArray(order.items);
    const delivery = blankDelivery(items, asArray(order.delivery));

    const todo = items.map((it, i) => i).filter(i => items[i].deliveryType === 'personal' && delivery[i].status !== 'delivered');
    if (todo.length > 0) {
      const cfg = await getBotConfig();
      for (const i of todo) {
        const it = items[i];
        try {
          const text = await bot.deliver(cfg, {
            orderId, itemIndex: i, productId: it.productId, productName: it.name,
            // Stable per order (same on retries) but unique even if order ids restart.
            // Hashed so the customer's order-page token itself is never sent out.
            orderTag: order.access_token
              ? crypto.createHash('sha256').update(String(order.access_token)).digest('hex').slice(0, 10)
              : '',
            productKey: it.botProductKey, plan: it.plan, quantity: it.qty, amount: it.lineTotal, device: it.device || '',
            customer: { name: order.customer_name, email: order.customer_email, phone: order.customer_phone }
          });
          delivery[i] = { ...delivery[i], status: 'delivered', text, error: '', by: 'bot', at: new Date().toISOString() };
        } catch (e) {
          console.error(`Bot delivery failed for order ${orderId} item ${i}:`, e.message);
          delivery[i] = { ...delivery[i], status: 'failed', error: e.message.slice(0, 500) };
          tgNotify(`⚠️ <b>Bot delivery ব্যর্থ</b> — Order #${orderId}\n📦 ${tgEsc(it.name)}${it.plan ? ` — ${tgEsc(it.plan)}` : ''}\n📱 <code>${tgEsc(order.customer_phone || '')}</code>\n❗ ${tgEsc(e.message.slice(0, 300))}\n\nAdmin → Orders থেকে Retry বা হাতে ডেলিভারি দিন।`);
        }
        await pool.query('UPDATE orders SET delivery = $1 WHERE id = $2', [JSON.stringify(delivery), orderId]);
      }
    }
    await syncOrderStatus(orderId);
  } finally {
    fulfilling.delete(orderId);
  }
}

// A paid order is "delivered" once every line is delivered, otherwise "confirmed".
async function syncOrderStatus(orderId) {
  const found = await pool.query('SELECT payment_status, status, delivery, items FROM orders WHERE id = $1', [orderId]);
  const o = found.rows[0];
  if (!o || o.payment_status !== 'paid' || o.status === 'cancelled') return;
  const delivery = asArray(o.delivery);
  const count = asArray(o.items).length;
  const all = count > 0 && delivery.length >= count && delivery.slice(0, count).every(d => d.status === 'delivered');
  const next = all ? 'delivered' : 'confirmed';
  if (next !== o.status) await pool.query('UPDATE orders SET status = $1 WHERE id = $2', [next, orderId]);
}

// ===== EPS bridge for the Telegram bot =====
// EPS accepts requests only from this site's registered domain, so the bot does
// not call EPS itself: it calls these endpoints, and this site talks to EPS.
// Protected by a shared secret (BOT_EPS_SECRET, same value on both services),
// sent by the bot in the `x-bot-secret` header.
const BOT_EPS_SECRET = String(process.env.BOT_EPS_SECRET || '').trim();
// Public URL of the bot service, so a returning customer lands on the bot's own
// return page (e.g. https://pixelsub-bot.up.railway.app).
const BOT_PUBLIC_URL = String(process.env.BOT_PUBLIC_URL || '').trim().replace(/\/+$/, '');

const botEpsLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests.' }
});

function requireBotSecret(req, res, next) {
  if (!BOT_EPS_SECRET) return res.status(503).json({ error: 'BOT_EPS_SECRET is not set on the website.' });
  if (!tokenMatches(BOT_EPS_SECRET, req.get('x-bot-secret'))) return res.status(401).json({ error: 'Unauthorized' });
  if (!eps.isConfigured()) return res.status(503).json({ error: 'EPS is not configured on the website.' });
  next();
}

const asciiOnly = (v, max) => String(v ?? '').replace(/[^\x20-\x7e]/g, '').trim().slice(0, max);
const validMtid = v => /^\d{10,30}$/.test(String(v || ''));

app.post('/api/bot-eps/initialize', botEpsLimiter, requireBotSecret, async (req, res) => {
  const b = req.body || {};
  const merchantTransactionId = String(b.merchantTransactionId || '');
  const orderId = asciiOnly(b.orderId, 64);
  const amount = Number(b.bdtAmount);
  if (!validMtid(merchantTransactionId)) return res.status(400).json({ error: 'Invalid merchantTransactionId' });
  if (!orderId) return res.status(400).json({ error: 'Missing orderId' });
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1000000) return res.status(400).json({ error: 'Invalid bdtAmount' });

  const c = b.customer || {};
  const back = result => `${SITE_URL}/payment/eps-bot/${result}/${merchantTransactionId}`;
  try {
    const payment = await eps.initializePayment({
      merchantTransactionId,
      orderId,
      amount,
      customer: {
        name: asciiOnly(c.name, 60) || 'Pixelsub Customer',
        email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(c.email || '')) ? String(c.email) : 'customer@pixelsub.shop',
        phone: /^\+?\d{10,15}$/.test(String(c.phone || '')) ? String(c.phone) : '01700000000'
      },
      productName: asciiOnly(b.productName, 100) || orderId,
      itemCount: 1,
      urls: { success: back('success'), fail: back('fail'), cancel: back('cancel') },
      ip: req.ip
    });
    res.json({ redirectUrl: payment.redirectUrl, transactionId: payment.epsTransactionId });
  } catch (e) {
    console.error('Bot EPS initialize failed:', orderId, e.message);
    res.status(502).json({ error: e.message || 'EPS initialize failed' });
  }
});

app.get('/api/bot-eps/status/:mtid', botEpsLimiter, requireBotSecret, async (req, res) => {
  if (!validMtid(req.params.mtid)) return res.status(400).json({ error: 'Invalid merchantTransactionId' });
  try {
    res.json(await eps.rawTransactionStatus(req.params.mtid));
  } catch (e) {
    console.error('Bot EPS status failed:', req.params.mtid, e.message);
    res.status(502).json({ error: e.message || 'EPS status failed' });
  }
});

// EPS sends bot customers back here (it must be this domain); we pass them on to
// the bot's own return page, which confirms the payment and delivers in Telegram.
app.all('/payment/eps-bot/:result(success|fail|cancel)/:mtid', (req, res) => {
  const { result, mtid } = req.params;
  if (!validMtid(mtid)) return res.redirect('/');
  if (BOT_PUBLIC_URL) {
    const qs = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '';
    return res.redirect(303, `${BOT_PUBLIC_URL}/api/webhook/eps/return/${result}/${mtid}${qs}`);
  }
  const ok = result === 'success';
  res.type('html').send(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
<title>PixelSub</title><body style="font-family:system-ui;text-align:center;padding:48px 20px">
<h2>${ok ? 'Payment received' : result === 'cancel' ? 'Payment cancelled' : 'Payment failed'}</h2>
<p>${ok ? 'Your order will arrive in Telegram automatically in a minute or two.' : 'You can go back to Telegram and try again.'}</p></body>`);
});

// The customer lands here after paying (or not) on EPS. We ignore whatever EPS put
// in the query string and ask EPS directly.
app.get('/payment/eps/:result(success|fail|cancel)', async (req, res) => {
  const orderId = parseInt(req.query.order, 10);
  const token = String(req.query.t || '');
  if (!HAS_DB || !Number.isInteger(orderId)) return res.redirect('/');

  try {
    const found = await pool.query('SELECT access_token FROM orders WHERE id = $1', [orderId]);
    if (found.rows.length === 0 || !tokenMatches(found.rows[0].access_token, token)) return res.redirect('/');

    const order = await settleOrderPayment(orderId, req);
    if (order && order.payment_status === 'unpaid' && req.params.result !== 'success') {
      await pool.query(
        "UPDATE orders SET payment_status = 'failed', status = 'cancelled' WHERE id = $1 AND payment_status = 'unpaid'",
        [orderId]
      );
    }
  } catch (e) {
    console.error('EPS return handling failed:', e.message);
  }
  openOrderPage(res, orderId, token);
});

// ===== Track orders by WhatsApp number =====
// Guests order with only a WhatsApp number. Here they get back to their orders
// (and the invoice / delivery page) by entering that number. Anyone who knows a
// number can see its orders, so lookups are rate limited per IP.
function phoneKey(raw) {
  let d = String(raw || '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith('880')) d = '0' + d.slice(3);           // +8801XXXXXXXXX → 01XXXXXXXXX
  if (d.length === 10 && d.startsWith('1')) d = '0' + d;   // 1XXXXXXXXX → 01XXXXXXXXX
  return d;
}

const trackLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'অনেকবার চেষ্টা করা হয়েছে। ১৫ মিনিট পর আবার চেষ্টা করুন।' }
});

app.post('/api/track-orders', trackLimiter, async (req, res) => {
  const key = phoneKey(req.body && req.body.phone);
  if (key.length < 10 || key.length > 15) return res.status(400).json({ error: 'সঠিক WhatsApp নম্বর দিন (যেমন 01XXXXXXXXX)।' });
  try {
    // Narrow by the last 8 digits in SQL, then compare the full normalised number.
    const tail = key.slice(-8);
    const rows = (await pool.query(
      `SELECT id, access_token, customer_phone, items, total, status, payment_status, created_at
         FROM orders
        WHERE customer_phone LIKE $1
        ORDER BY id DESC
        LIMIT 200`,
      ['%' + tail.split('').join('%') + '%']
    )).rows.filter(o => phoneKey(o.customer_phone) === key);

    const orders = rows
      // Abandoned payment attempts only clutter the list.
      .filter(o => !(o.payment_status !== 'paid' && o.status === 'cancelled'))
      .slice(0, 50)
      .map(o => ({
        id: o.id,
        token: o.access_token || '',
        createdAt: o.created_at,
        total: Number(o.total),
        status: o.status,
        paymentStatus: o.payment_status,
        items: asArray(o.items).map(it => ({ name: String(it.name || ''), plan: String(it.plan || ''), qty: Number(it.qty || it.quantity || 1) }))
      }))
      .filter(o => o.token);
    res.json({ orders });
  } catch (e) {
    console.error('Track orders failed:', e.message);
    res.status(500).json({ error: 'এখন খোঁজা যাচ্ছে না। একটু পর আবার চেষ্টা করুন।' });
  }
});

// The order page asks here before sending the browser Purchase. Only the first
// page view of a paid order gets a yes, so reloading the page or opening the
// order on another device sends nothing. After 24 hours the answer is always no:
// Meta only merges browser and server events that arrive within 48 hours.
app.post('/api/order-status/:id/purchase-event', statusLimiter, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid order' });
    const found = await pool.query('SELECT access_token FROM orders WHERE id = $1', [id]);
    if (!found.rows[0] || !orderTokenOk(req, id, found.rows[0].access_token, req.body && req.body.t)) {
      return res.status(404).json({ error: 'Order not found' });
    }
    const claimed = await pool.query(
      `UPDATE orders SET meta_browser_purchase_at = NOW()
        WHERE id = $1 AND payment_status = 'paid' AND meta_browser_purchase_at IS NULL
          AND paid_at > $2 RETURNING total`,
      [id, new Date(Date.now() - 24 * 60 * 60 * 1000)]
    );
    if (claimed.rows.length === 0) return res.json({ send: false });
    res.json({ send: true, eventId: purchaseEventId(id), value: parseFloat(claimed.rows[0].total), currency: 'BDT' });
  } catch (e) {
    console.error('Purchase event check failed:', e.message);
    res.status(500).json({ error: 'Could not check the order.' });
  }
});

// What the customer may see about their own order. The access token (given at
// checkout, kept in a cookie by openOrderPage) stands in for a login.
app.get('/api/order-status/:id', statusLimiter, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid order' });

    const found = await pool.query('SELECT * FROM orders WHERE id = $1', [id]);
    let order = found.rows[0];
    if (!order || !orderTokenOk(req, id, order.access_token, req.query.t)) {
      return res.status(404).json({ error: 'Order not found' });
    }

    // If the customer closed the tab before returning from EPS, catch the payment
    // up here. Only for recent unpaid orders so old ones don't hit EPS forever.
    if (order.payment_status === 'unpaid' && Date.now() - new Date(order.created_at).getTime() < 3 * 60 * 60 * 1000) {
      order = (await settleOrderPayment(id, req)) || order;
    }

    const items = asArray(order.items);
    const delivery = asArray(order.delivery);
    // Support WhatsApp from admin Settings, printed on the invoice.
    let supportWhatsapp = '';
    try {
      const s = await pool.query("SELECT value FROM settings WHERE key = 'whatsapp'");
      supportWhatsapp = String((s.rows[0] && s.rows[0].value) || '').trim().slice(0, 40);
    } catch (e) { /* invoice still shows without it */ }
    // Tutorial videos of the ordered products, shown once an item is delivered.
    const tutorials = new Map();
    try {
      const ids = [...new Set(items.map(it => parseInt(it.productId, 10)).filter(Number.isInteger))];
      if (ids.length) {
        const t = await pool.query('SELECT id, tutorial_url FROM products WHERE id = ANY($1::int[])', [ids]);
        t.rows.forEach(r => { const u = cleanUrl(r.tutorial_url); if (u) tutorials.set(r.id, u); });
      }
    } catch (e) { /* order page still shows without them */ }
    res.json({
      supportWhatsapp,
      id: order.id,
      status: order.status,
      paymentStatus: order.payment_status,
      total: parseFloat(order.total),
      createdAt: order.created_at,
      // Invoice details. The token already proves this is the customer's own order.
      paidAt: order.paid_at || null,
      paymentMethod: order.payment_method || 'eps',
      paymentRef: order.eps_txn_id || order.merchant_txn_id || '',
      customer: { name: order.customer_name || '', email: order.customer_email || '', phone: order.customer_phone || '' },
      items: items.map((it, i) => {
        const d = delivery[i] || {};
        return {
          name: it.name, plan: it.plan, qty: it.qty, device: it.device ? (DEVICES[it.device]?.label || it.device) : null,
          price: Number(it.price) || 0,
          lineTotal: Number(it.lineTotal) || (Number(it.price) || 0) * (Number(it.qty) || 1),
          type: it.deliveryType || 'shared',
          delivered: d.status === 'delivered',
          // Account details are only revealed on a paid order.
          delivery: order.payment_status === 'paid' && d.status === 'delivered' ? (d.text || '') : '',
          tutorialUrl: order.payment_status === 'paid' && d.status === 'delivered' ? (tutorials.get(parseInt(it.productId, 10)) || '') : ''
        };
      })
    });
  } catch (e) {
    console.error('Order status failed:', e.message);
    res.status(500).json({ error: 'Could not load order.' });
  }
});

// ===== CUSTOMERS (admin) =====
// Every registered customer with their order count and how much they have paid.
// Password hashes never leave the server.
app.get('/api/customers', requireAuth, async (req, res) => {
  try {
    const [people, orders] = await Promise.all([
      pool.query('SELECT id, name, email, phone, google_id, password_hash, created_at FROM customers ORDER BY created_at DESC, id DESC LIMIT 10000'),
      pool.query('SELECT customer_id, total, payment_status, created_at FROM orders WHERE customer_id IS NOT NULL')
    ]);
    const stats = new Map();
    for (const o of orders.rows) {
      const s = stats.get(o.customer_id) || { orders: 0, paidOrders: 0, spent: 0, lastOrderAt: null };
      s.orders++;
      if (o.payment_status === 'paid') { s.paidOrders++; s.spent += parseFloat(o.total) || 0; }
      if (!s.lastOrderAt || new Date(o.created_at) > new Date(s.lastOrderAt)) s.lastOrderAt = o.created_at;
      stats.set(o.customer_id, s);
    }
    res.json(people.rows.map(c => ({
      id: c.id, name: c.name, email: c.email, phone: c.phone || '',
      signIn: c.google_id && c.password_hash ? 'google+email' : c.google_id ? 'google' : 'email',
      joinedAt: c.created_at,
      ...(stats.get(c.id) || { orders: 0, paidOrders: 0, spent: 0, lastOrderAt: null })
    })));
  } catch (e) {
    console.error('Customer list failed:', e.message);
    res.status(500).json({ error: 'Could not load customers.' });
  }
});

// Guest customers: people who ordered without an account, using only a WhatsApp
// number. Their orders already keep that number, so each unique number (same
// normalisation as order tracking) becomes one guest with its order stats.
app.get('/api/guest-customers', requireAuth, async (req, res) => {
  try {
    const rows = (await pool.query(
      `SELECT customer_name, customer_email, customer_phone, total, status, payment_status, created_at
         FROM orders
        WHERE customer_id IS NULL AND COALESCE(customer_phone, '') <> ''
        ORDER BY created_at ASC, id ASC`
    )).rows;
    const guests = new Map();
    for (const o of rows) {
      const key = phoneKey(o.customer_phone);
      if (key.length < 7) continue;
      const g = guests.get(key) || { phone: String(o.customer_phone).trim(), name: '', email: '', orders: 0, paidOrders: 0, spent: 0, firstOrderAt: o.created_at, lastOrderAt: o.created_at };
      // Abandoned payment attempts don't count as orders, but still save the number.
      if (!(o.payment_status !== 'paid' && o.status === 'cancelled')) g.orders++;
      if (o.payment_status === 'paid') { g.paidOrders++; g.spent += parseFloat(o.total) || 0; }
      // Latest non-empty name / email wins.
      const name = String(o.customer_name || '').trim();
      if (name && name !== 'Guest') g.name = name;
      const email = String(o.customer_email || '').trim();
      if (email && !/^guest@/i.test(email)) g.email = email;
      g.phone = String(o.customer_phone).trim();
      g.lastOrderAt = o.created_at;
      guests.set(key, g);
    }
    res.json([...guests.values()].sort((a, b) => new Date(b.lastOrderAt) - new Date(a.lastOrderAt)));
  } catch (e) {
    console.error('Guest customer list failed:', e.message);
    res.status(500).json({ error: 'Could not load guest customers.' });
  }
});

app.get('/api/orders', requireAuth, async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM orders ORDER BY created_at DESC');
    // The access token is the customer's key to their delivery details.
    res.json(result.rows.map(({ access_token, ...rest }) => rest));
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Sales and profit from paid orders, overall and per product. Profit uses the
// cost saved on each order line; a line sold before its plan had a cost is
// counted as "no cost" so it doesn't inflate profit silently.
app.get('/api/stats/sales', requireAuth, async (req, res) => {
  try {
    const result = await pool.query(
      "SELECT items FROM orders WHERE payment_status = 'paid' AND COALESCE(status, '') <> 'cancelled'"
    );
    const totals = { orders: 0, units: 0, revenue: 0, cost: 0, profit: 0, missingCost: 0 };
    const byProduct = new Map();
    for (const o of result.rows) {
      // Orders placed before cost tracking existed have no "cost" key on their
      // lines; they stay on the Orders page but are left out of these stats.
      const lines = asArray(o.items).filter(it => it && Object.prototype.hasOwnProperty.call(it, 'cost'));
      if (lines.length === 0) continue;
      totals.orders++;
      for (const it of lines) {
        const qty = Number(it.qty) || 1;
        const revenue = Number(it.lineTotal) || (Number(it.price) || 0) * qty;
        const hasCost = it.cost !== null && it.cost !== undefined && it.cost !== '';
        const cost = hasCost ? Number(it.cost) * qty : 0;
        const key = it.productId || it.name;
        const p = byProduct.get(key) || { productId: it.productId || null, name: it.name || '', units: 0, revenue: 0, cost: 0, profit: 0, missingCost: 0 };
        p.units += qty; p.revenue += revenue;
        if (hasCost) { p.cost += cost; p.profit += revenue - cost; } else { p.missingCost += qty; }
        byProduct.set(key, p);
        totals.units += qty; totals.revenue += revenue;
        if (hasCost) { totals.cost += cost; totals.profit += revenue - cost; } else { totals.missingCost += qty; }
      }
    }
    res.json({ totals, products: [...byProduct.values()].sort((a, b) => b.revenue - a.revenue) });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// ===== Telegram order alerts (owner's personal bot) =====
// TELEGRAM_NOTIFY_TOKEN (from @BotFather) is set in Railway -> Variables. The
// chat to send to is found from the admin panel ("Connect") and kept in the
// settings table as botNotifyChatId (bot* keys are never public).
const TG_TOKEN = String(process.env.TELEGRAM_NOTIFY_TOKEN || '').trim();
const tgEsc = s => String(s ?? '').replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

async function tgCall(method, body) {
  if (!TG_TOKEN) throw new Error('TELEGRAM_NOTIFY_TOKEN is not set');
  const r = await fetch(`https://api.telegram.org/bot${TG_TOKEN}/${method}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}), signal: AbortSignal.timeout(15000)
  });
  const data = await r.json().catch(() => ({}));
  if (!data.ok) throw new Error(data.description || `Telegram error ${r.status}`);
  return data.result;
}

async function tgChatId() {
  if (!HAS_DB) return '';
  const r = await pool.query("SELECT value FROM settings WHERE key = 'botNotifyChatId'");
  return r.rows[0] ? String(r.rows[0].value || '') : '';
}

// Never throws: a Telegram problem must not break checkout or delivery.
async function tgNotify(html) {
  try {
    if (!TG_TOKEN) return false;
    const chatId = await tgChatId();
    if (!chatId) return false;
    await tgCall('sendMessage', { chat_id: chatId, text: html, parse_mode: 'HTML', disable_web_page_preview: true });
    return true;
  } catch (e) {
    console.error('Telegram notify failed:', e.message);
    return false;
  }
}

function waLink(phone) {
  let p = String(phone || '').replace(/[^0-9]/g, '');
  if (/^01\d{9}$/.test(p)) p = '88' + p;
  return p ? `https://wa.me/${p}` : '';
}

function orderAlertText(o) {
  const items = asArray(o.items);
  const manual = items.filter(it => it.deliveryType !== 'personal');
  const head = manual.length ? '✋ <b>নতুন order — Manual delivery লাগবে</b>' : '🛒 <b>নতুন order (Auto delivery)</b>';
  const lines = items.map(it => {
    const kind = it.deliveryType === 'personal' ? '🤖 Auto' : '✋ Manual';
    const dev = it.device ? ` · ${tgEsc(DEVICES[it.device]?.label || it.device)}` : '';
    return `• ${tgEsc(it.name)}${it.plan ? ` — ${tgEsc(it.plan)}` : ''} ×${Number(it.qty) || 1}${dev}\n   ৳${Math.round(Number(it.lineTotal) || 0)} · ${kind}`;
  });
  const wa = waLink(o.customer_phone);
  const when = new Date(o.paid_at || o.created_at || Date.now()).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  return [
    head,
    '',
    `🧾 Order <b>#${o.id}</b> · ${tgEsc(when)}`,
    `👤 ${tgEsc(o.customer_name || 'Guest')}`,
    o.customer_phone ? `📱 WhatsApp: <code>${tgEsc(o.customer_phone)}</code>${wa ? ` — <a href="${wa}">chat খুলুন</a>` : ''}` : '📱 নম্বর নেই',
    o.customer_email ? `✉️ ${tgEsc(o.customer_email)}` : null,
    '',
    '📦 <b>Items</b>',
    ...lines,
    '',
    `💰 মোট: <b>৳${Math.round(Number(o.total) || 0)}</b> · Paid (${tgEsc(String(o.payment_method || 'eps').toUpperCase())})`,
    (o.eps_txn_id || o.merchant_txn_id) ? `🔖 Ref: <code>${tgEsc(o.eps_txn_id || o.merchant_txn_id)}</code>` : null,
    o.note ? `📝 নোট: ${tgEsc(o.note)}` : null,
    '',
    `🔗 <a href="${SITE_URL}/admin">Admin panel</a>`
  ].filter(l => l !== null).join('\n');
}

// Called from payment settlement, so it must never throw.
function notifyPaidOrder(order) {
  if (!TG_TOKEN || !order) return;
  try { tgNotify(orderAlertText(order)); } catch (e) { console.error('Order alert build failed:', e.message); }
}

app.get('/api/telegram/status', requireAuth, async (req, res) => {
  try {
    const chatId = await tgChatId();
    let botName = '';
    if (TG_TOKEN) { try { botName = (await tgCall('getMe')).username || ''; } catch (e) { return res.json({ token: true, tokenError: e.message, chatId }); } }
    res.json({ token: !!TG_TOKEN, botName, chatId });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Finds the owner's chat: either the Telegram ID typed in the admin panel, or
// the chat that most recently messaged the bot (after /start). A confirmation
// message is sent first, and the chat is saved only if it arrives.
app.post('/api/telegram/connect', requireAuth, async (req, res) => {
  try {
    let chatId = String((req.body && req.body.chatId) || '').trim();
    let who = '';
    if (chatId) {
      if (!/^-?\d{5,20}$/.test(chatId)) return res.status(400).json({ error: 'Telegram ID শুধু সংখ্যা হয় (যেমন 123456789)।' });
    } else {
      let updates;
      try {
        updates = await tgCall('getUpdates', { limit: 50 });
      } catch (e) {
        if (/webhook/i.test(e.message)) {
          return res.status(409).json({ error: 'এই bot অন্য একটা সার্ভিসে (webhook) যুক্ত, তাই মেসেজ পড়া যাচ্ছে না। নিচের ঘরে আপনার Telegram ID বসিয়ে Connect চাপুন।', needId: true });
        }
        throw e;
      }
      const msg = [...updates].reverse().map(u => u.message || u.edited_message).find(m => m && m.chat && m.chat.type === 'private');
      if (!msg) return res.status(404).json({ error: 'Bot কোনো মেসেজ পায়নি। Bot-কে /start পাঠিয়ে আবার চাপুন, অথবা নিচের ঘরে আপনার Telegram ID বসান।', needId: true });
      chatId = String(msg.chat.id);
      who = [msg.chat.first_name, msg.chat.last_name].filter(Boolean).join(' ') || msg.chat.username || '';
    }
    try {
      await tgCall('sendMessage', { chat_id: chatId, text: '✅ <b>PixelSub</b> যুক্ত হয়েছে। এখন থেকে নতুন order-এর খবর এখানে আসবে।', parse_mode: 'HTML' });
    } catch (e) {
      return res.status(400).json({
        error: /chat not found|bot was blocked|can't initiate/i.test(e.message)
          ? 'এই ID-তে মেসেজ পাঠানো গেল না। আগে Telegram-এ bot-টা খুলে যেকোনো একটা মেসেজ পাঠান, তারপর আবার Connect চাপুন।'
          : e.message,
        needId: true
      });
    }
    await pool.query(
      "INSERT INTO settings (key, value) VALUES ('botNotifyChatId', $1) ON CONFLICT (key) DO UPDATE SET value = $1",
      [chatId]
    );
    res.json({ chatId, name: who || chatId });
  } catch (e) { res.status(400).json({ error: e.message }); }
});

app.post('/api/telegram/test', requireAuth, async (req, res) => {
  const sample = {
    id: 0, customer_name: 'Test Customer', customer_phone: '01700000000', customer_email: '',
    payment_method: 'eps', total: 200, paid_at: new Date(), eps_txn_id: 'TEST123',
    items: [{ name: 'CapCut Pro', plan: '1 Month — Shared', qty: 1, lineTotal: 200, deliveryType: 'shared' }]
  };
  const ok = await tgNotify('🧪 <i>এটা একটা টেস্ট মেসেজ</i>\n\n' + orderAlertText(sample));
  if (!ok) return res.status(400).json({ error: TG_TOKEN ? 'পাঠানো যায়নি — আগে Connect করুন' : 'TELEGRAM_NOTIFY_TOKEN সেট করা নেই' });
  res.json({ success: true });
});

// ===== Accounting sync =====
// The owner's PC accounting app (a local HTML file) pulls paid website orders
// from here. It uses its own read-only key, derived from ADMIN_KEY so there is
// nothing extra to configure; changing ADMIN_KEY changes this key too.
function accountingSyncKey() {
  if (!ADMIN_KEY) return '';
  return crypto.createHmac('sha256', ADMIN_KEY).update('pixelsub-accounting-sync').digest('base64url').slice(0, 32);
}
function accountingKeyMatches(submitted) {
  const key = accountingSyncKey();
  if (!key || typeof submitted !== 'string' || !submitted) return false;
  const a = crypto.createHash('sha256').update(submitted.trim()).digest();
  const b = crypto.createHash('sha256').update(key).digest();
  return crypto.timingSafeEqual(a, b);
}

app.get('/api/accounting/key', requireAuth, (req, res) => {
  res.json({ key: accountingSyncKey() });
});

// The accounting file is opened from disk (origin "null"), so this endpoint
// allows any origin; the key in the header is what protects it. No cookies.
app.options('/api/accounting/sales', (req, res) => {
  res.set({
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET',
    'Access-Control-Allow-Headers': 'X-Sync-Key',
    'Access-Control-Max-Age': '86400'
  });
  res.sendStatus(204);
});

const dhakaDate = d => new Date(d).toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });

app.get('/api/accounting/sales', statusLimiter, async (req, res) => {
  res.set('Access-Control-Allow-Origin', '*');
  if (!accountingKeyMatches(req.get('X-Sync-Key'))) return res.status(401).json({ error: 'Wrong sync key' });
  try {
    const result = await pool.query(
      "SELECT id, customer_name, customer_phone, items, total, payment_method, paid_at, created_at FROM orders WHERE payment_status = 'paid' AND COALESCE(status, '') <> 'cancelled' ORDER BY id ASC"
    );
    const sales = [];
    for (const o of result.rows) {
      const when = o.paid_at || o.created_at;
      asArray(o.items).forEach((it, i) => {
        const qty = Number(it.qty) || 1;
        const lineTotal = Number(it.lineTotal) || (Number(it.price) || 0) * qty;
        sales.push({
          ref: `W${o.id}-${i}`,
          orderId: o.id,
          date: dhakaDate(when),
          customer: o.customer_name && o.customer_name !== 'Guest' ? o.customer_name : (o.customer_phone || ''),
          phone: o.customer_phone || '',
          product: it.plan ? `${it.name} — ${it.plan}` : it.name,
          qty,
          price: qty ? lineTotal / qty : lineTotal,
          cost: it.cost !== null && it.cost !== undefined && it.cost !== '' ? Number(it.cost) : null,
          total: lineTotal,
          method: String(o.payment_method || 'eps').toUpperCase()
        });
      });
    }
    res.json({ sales });
  } catch (e) {
    console.error('Accounting sync failed:', e.message);
    res.status(500).json({ error: 'Could not load sales' });
  }
});

const ALLOWED_ORDER_STATUSES =['pending', 'confirmed', 'delivered', 'cancelled'];

app.put('/api/orders/:id/status', requireAuth, async (req, res) => {
  try {
    const { status } = req.body;
    if (!ALLOWED_ORDER_STATUSES.includes(status)) {
      return res.status(400).json({ error: 'Invalid status.' });
    }
    await pool.query('UPDATE orders SET status = $1 WHERE id = $2', [status, req.params.id]);
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Admin delivers a shared product: the text (e.g. login details) is shown to the
// customer on their order page and the line is marked delivered.
app.put('/api/orders/:id/items/:index/delivery', requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const index = parseInt(req.params.index, 10);
    const text = String(req.body.text || '').trim().slice(0, 5000);
    if (!Number.isInteger(id) || !Number.isInteger(index)) return res.status(400).json({ error: 'Invalid request.' });
    if (!text) return res.status(400).json({ error: 'Enter the delivery details to send to the customer.' });

    const found = await pool.query('SELECT * FROM orders WHERE id = $1', [id]);
    const order = found.rows[0];
    if (!order) return res.status(404).json({ error: 'Order not found.' });
    if (order.payment_status !== 'paid') return res.status(409).json({ error: 'This order has not been paid.' });

    const items = asArray(order.items);
    if (index < 0 || index >= items.length) return res.status(400).json({ error: 'No such item.' });

    const delivery = blankDelivery(items, asArray(order.delivery));
    delivery[index] = { ...delivery[index], status: 'delivered', text, error: '', by: 'admin', at: new Date().toISOString() };

    await pool.query('UPDATE orders SET delivery = $1 WHERE id = $2', [JSON.stringify(delivery), id]);
    await syncOrderStatus(id);
    const updated = await pool.query('SELECT * FROM orders WHERE id = $1', [id]);
    const { access_token, ...rest } = updated.rows[0];
    res.json(rest);
  } catch (e) {
    console.error('Manual delivery failed:', e.message);
    res.status(500).json({ error: 'Could not save delivery.' });
  }
});

// Re-runs the bot for personal items that failed or never ran.
app.post('/api/orders/:id/retry-delivery', requireAuth, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid order.' });
    await settleOrderPayment(id, req); // in case the payment is still unconfirmed
    await fulfillOrder(id);
    const updated = await pool.query('SELECT * FROM orders WHERE id = $1', [id]);
    if (updated.rows.length === 0) return res.status(404).json({ error: 'Order not found.' });
    const { access_token, ...rest } = updated.rows[0];
    res.json(rest);
  } catch (e) {
    console.error('Retry delivery failed:', e.message);
    res.status(500).json({ error: 'Retry failed.' });
  }
});

// ===== BOT / PAYMENT INTEGRATION SETTINGS =====
// Kept apart from /api/settings, which is public.
app.get('/api/integration', requireAuth, async (req, res) => {
  try {
    const cfg = await getBotConfig();
    res.json({
      botApiUrl: cfg.url,
      botApiKeySet: !!cfg.key,
      botBodyTemplate: cfg.template,
      eps: { configured: eps.isConfigured(), env: eps.config().env }
    });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/integration', requireAuth, async (req, res) => {
  try {
    const { botApiUrl, botApiKey, clearBotApiKey, botBodyTemplate } = req.body;
    const url = String(botApiUrl || '').trim();
    if (url && !/^https?:\/\//i.test(url)) {
      return res.status(400).json({ error: 'Bot API URL must start with http:// or https://' });
    }
    const template = String(botBodyTemplate || '').trim();
    if (template) {
      try { JSON.parse(template); } catch (e) { return res.status(400).json({ error: 'Body template must be valid JSON.' }); }
    }
    const upsert = (key, value) => pool.query(
      'INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = $2', [key, value]
    );
    await upsert('botApiUrl', url);
    await upsert('botBodyTemplate', template);
    // A blank key field means "leave it as it is"; only an explicit clear removes it.
    if (clearBotApiKey) await upsert('botApiKey', '');
    else if (String(botApiKey || '').trim()) await upsert('botApiKey', String(botApiKey).trim());
    // New bot settings: pull its stock straight away (in the background).
    syncSupplierStockQuietly(0);
    res.json({ success: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// ===== SUPPLIER (Reseller API) CATALOGUE =====
// Admin-only list of the supplier's products, used by the admin "Supplier" page
// to start a new store product. Cached briefly: the supplier allows 120 req/min.
let supplierCache = { at: 0, url: '', list: null };
const SUPPLIER_CACHE_MS = 30 * 1000;

app.get('/api/supplier/products', requireAuth, async (req, res) => {
  try {
    const cfg = await getBotConfig();
    const fresh = req.query.refresh === '1';
    if (!fresh && supplierCache.list && supplierCache.url === cfg.url && Date.now() - supplierCache.at < SUPPLIER_CACHE_MS) {
      return res.json({ products: supplierCache.list, cached: true });
    }
    const list = await bot.listResellerProducts(cfg);
    supplierCache = { at: Date.now(), url: cfg.url, list };
    res.json({ products: list, cached: false });
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

// Tick / untick on the Supplier page.
//   connected: true  -> show the linked store product again, or create one from
//                       the supplier's data (Personal delivery, supplier ID as
//                       the bot product key)
//   connected: false -> hide every store product linked to that supplier ID.
//                       Nothing is deleted, so ticking again restores it as-is.
app.post('/api/supplier/products/:supplierId/connect', requireAuth, async (req, res) => {
  try {
    const supplierId = String(req.params.supplierId || '').trim();
    if (!/^\d+$/.test(supplierId)) return res.status(400).json({ error: 'Invalid supplier product ID' });
    const connected = req.body && req.body.connected === true;

    // bot_product_key is stored trimmed (see POST/PUT /api/products).
    const linked = await pool.query('SELECT * FROM products WHERE bot_product_key = $1 ORDER BY id ASC', [supplierId]);

    if (!connected) {
      if (linked.rows.length) await pool.query('UPDATE products SET active = false WHERE bot_product_key = $1', [supplierId]);
      return res.json({ connected: false, product: null });
    }

    // Already sold as a plan of another product (e.g. one CapCut product with
    // several supplier plans): don't create a duplicate product for it.
    if (!linked.rows.length) {
      const viaPlan = await pool.query(
        'SELECT p.* FROM products p JOIN product_plans pl ON pl.product_id = p.id WHERE pl.bot_product_key = $1 ORDER BY p.id ASC LIMIT 1',
        [supplierId]
      );
      if (viaPlan.rows.length) {
        return res.json({ connected: true, created: false, product: mapProduct(viaPlan.rows[0], req) });
      }
    }

    if (linked.rows.length) {
      const updated = await pool.query('UPDATE products SET active = true WHERE id = $1 RETURNING *', [linked.rows[0].id]);
      return res.json({ connected: true, created: false, product: mapProduct(await applySupplierStock(updated.rows[0]), req) });
    }

    // Not in the store yet: build it from the supplier's catalogue.
    const cfg = await getBotConfig();
    let list = supplierCache.list && supplierCache.url === cfg.url ? supplierCache.list : null;
    if (!list || !list.some(p => String(p.id) === supplierId)) {
      list = await bot.listResellerProducts(cfg);
      supplierCache = { at: Date.now(), url: cfg.url, list };
    }
    const sp = list.find(p => String(p.id) === supplierId);
    if (!sp) return res.status(404).json({ error: 'Supplier product not found' });

    const inStock = sp.stock === null || (sp.inStock !== false && sp.stock > 0);
    const created = await pool.query(
      `INSERT INTO products (name, category, price, image, description, in_stock, delivery_type, bot_product_key, active)
       VALUES ($1, 'software', $2, '', '', $3, 'personal', $4, true) RETURNING *`,
      [sp.name.slice(0, 255), Number(sp.price) || 0, inStock, supplierId]
    );
    res.json({ connected: true, created: true, product: mapProduct(await applySupplierStock(created.rows[0]), req) });
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

// ===== SUPPLIER STOCK SYNC =====
// Stock for supplier-linked products comes only from the bot (GET /stock):
// a "personal" product whose Bot product key is a supplier ID gets its
// In stock / Stock out state and count from there, never from a manual toggle.
let supplierStockCache = { at: 0, url: '', map: null };

async function getSupplierStockMap(maxAgeMs = 30000) {
  const cfg = await getBotConfig();
  if (!bot.isResellerUrl(cfg.url) || !cfg.key) return null;
  if (supplierStockCache.map && supplierStockCache.url === cfg.url && Date.now() - supplierStockCache.at < maxAgeMs) {
    return supplierStockCache.map;
  }
  const map = await bot.getResellerStock(cfg);
  supplierStockCache = { at: Date.now(), url: cfg.url, map };
  return map;
}

// Delivery is chosen per plan, so any product with a numeric Bot product key
// is linked to the supplier.
const isSupplierLinked = (row) => /^\d+$/.test(String(row.bot_product_key || '').trim());

let lastStockSyncError = '';
async function syncSupplierStock(maxAgeMs = 30000) {
  if (!HAS_DB) return;
  const map = await getSupplierStockMap(maxAgeMs);
  if (!map) return;

  const rows = (await pool.query(
    'SELECT id, delivery_type, bot_product_key, in_stock, supplier_stock FROM products'
  )).rows;
  const plans = (await pool.query(
    'SELECT id, product_id, bot_product_key, supplier_stock FROM product_plans WHERE active = true'
  )).rows;
  // Stock the bot has for one supplier ID: null = unlimited, missing = 0.
  const stockOf = key => (Object.prototype.hasOwnProperty.call(map, key) ? map[key] : 0);

  // In a product where any plan has its own supplier key, every plan gets its
  // own stock (from its key, else the product's key). Other plans are cleared.
  const productKeyOf = new Map(rows.map(r => [r.id, String(r.bot_product_key || '').trim()]));
  const plansByProduct = new Map();
  for (const pl of plans) {
    const key = String(pl.bot_product_key || '').trim();
    if (!plansByProduct.has(pl.product_id)) plansByProduct.set(pl.product_id, []);
    plansByProduct.get(pl.product_id).push({ id: pl.id, key: /^\d+$/.test(key) ? key : '', stored: pl.supplier_stock });
  }
  for (const [productId, list] of plansByProduct) {
    const perPlan = list.some(p => p.key);
    const productKey = productKeyOf.get(productId) || '';
    for (const p of list) {
      const key = p.key || (/^\d+$/.test(productKey) ? productKey : '');
      const stored = perPlan && key ? (stockOf(key) === null ? -1 : stockOf(key)) : null;
      if (p.stored !== stored) {
        await pool.query('UPDATE product_plans SET supplier_stock = $1 WHERE id = $2', [stored, p.id]);
      }
    }
  }

  for (const row of rows) {
    const productKey = productKeyOf.get(row.id) || '';
    const productPlans = plansByProduct.get(row.id) || [];
    if (productPlans.some(p => p.key)) {
      // Plan-level keys: the product is in stock while any plan is. A plan
      // without its own key uses the product's key, or is always available.
      // Plans sharing one supplier key draw on the same stock: count it once.
      let total = 0; let unlimited = false; let any = false;
      const counted = new Set();
      for (const p of productPlans) {
        const key = p.key || (/^\d+$/.test(productKey) ? productKey : '');
        if (key) { if (counted.has(key)) continue; counted.add(key); }
        const qty = key ? stockOf(key) : null;
        if (qty === null) { unlimited = true; any = true; } else { total += qty; if (qty > 0) any = true; }
      }
      const stored = unlimited ? -1 : total;
      if (row.in_stock !== any || row.supplier_stock !== stored) {
        await pool.query('UPDATE products SET in_stock = $1, supplier_stock = $2 WHERE id = $3', [any, stored, row.id]);
      }
      continue;
    }
    if (!isSupplierLinked(row)) {
      // No longer linked (key removed or switched to Shared): hand stock back to the admin.
      if (row.supplier_stock !== null && row.supplier_stock !== undefined) {
        await pool.query('UPDATE products SET supplier_stock = NULL WHERE id = $1', [row.id]);
      }
      continue;
    }
    const key = String(row.bot_product_key).trim();
    // A supplier ID missing from /stock can't be ordered, so treat it as 0.
    const qty = Object.prototype.hasOwnProperty.call(map, key) ? map[key] : 0;
    const stored = qty === null ? -1 : qty;
    const inStock = qty === null || qty > 0;
    if (row.in_stock !== inStock || row.supplier_stock !== stored) {
      await pool.query('UPDATE products SET in_stock = $1, supplier_stock = $2 WHERE id = $3', [inStock, stored, row.id]);
    }
  }
}

function syncSupplierStockQuietly(maxAgeMs) {
  return syncSupplierStock(maxAgeMs)
    .then(() => { lastStockSyncError = ''; })
    .catch(err => {
      // Log each distinct failure once instead of every minute.
      if (err.message !== lastStockSyncError) console.error('Supplier stock sync failed:', err.message);
      lastStockSyncError = err.message;
    });
}

// Admin "sync now" (also used by the Supplier page's Refresh).
app.post('/api/supplier/stock/sync', requireAuth, async (req, res) => {
  try {
    await syncSupplierStock(0);
    res.json({ success: true });
  } catch (err) { res.status(502).json({ error: err.message }); }
});

// ===== BANNERS API =====
function mapBanner(row) {
  return {
    id: row.id,
    image: row.image,
    link: row.link || '',
    altText: row.alt_text || '',
    sortOrder: row.sort_order
  };
}

app.get('/api/banners', async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT * FROM banners WHERE active = true ORDER BY sort_order ASC, id ASC'
    );
    res.json(result.rows.map(mapBanner));
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Replaces the whole set, like plans — the admin edits them as one list.
app.put('/api/banners', requireAuth, async (req, res) => {
  const client = await pool.connect();
  try {
    const banners = Array.isArray(req.body.banners) ? req.body.banners : null;
    if (!banners) return res.status(400).json({ error: 'banners must be an array' });
    if (banners.length > 12) return res.status(400).json({ error: 'Too many banners (max 12)' });

    const clean = banners
      .map(b => ({
        image: String(b.image || '').trim(),
        link: String(b.link || '').trim().slice(0, 500),
        altText: String(b.altText || '').trim().slice(0, 255)
      }))
      .filter(b => b.image);

    await client.query('BEGIN');
    await client.query('DELETE FROM banners');
    for (let i = 0; i < clean.length; i++) {
      await client.query(
        'INSERT INTO banners (image, link, alt_text, sort_order) VALUES ($1,$2,$3,$4)',
        [clean[i].image, clean[i].link, clean[i].altText, i]
      );
    }
    await client.query('COMMIT');

    const saved = await client.query('SELECT * FROM banners ORDER BY sort_order ASC, id ASC');
    res.json(saved.rows.map(mapBanner));
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    res.status(500).json({ error: e.message });
  } finally {
    client.release();
  }
});

// ===== PRICING API =====
// Single source of truth for plan/type multipliers so the UI can't drift from the server.
app.get('/api/pricing', (req, res) => {
  res.json({ plans: PLAN_MULTIPLIERS, types: TYPE_MULTIPLIERS });
});

// ===== Customer Screenshots (Reviews) =====
app.get('/api/customer-screenshots', async (req, res) => {
  if (!HAS_DB) return res.json([]);
  try {
    const result = await pool.query('SELECT * FROM customer_screenshots WHERE active = true ORDER BY sort_order ASC, id DESC');
    res.json(result.rows);
  } catch (e) { res.status(500).json({ error: 'Failed to load screenshots' }); }
});

app.post('/api/customer-screenshots', requireAuth, async (req, res) => {
  const { image_url, caption } = req.body;
  if (!image_url) return res.status(400).json({ error: 'Image URL required' });
  try {
    const result = await pool.query(
      'INSERT INTO customer_screenshots (image_url, caption) VALUES ($1, $2) RETURNING *',
      [image_url, caption || '']
    );
    res.json(result.rows[0]);
  } catch (e) { res.status(500).json({ error: 'Failed to save screenshot' }); }
});

app.delete('/api/customer-screenshots/:id', requireAuth, async (req, res) => {
  try {
    await pool.query('DELETE FROM customer_screenshots WHERE id = $1', [req.params.id]);
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: 'Failed to delete' }); }
});

// ===== Catch-all =====
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
app.get('/product', (req, res) => res.sendFile(path.join(__dirname, 'public', 'product.html')));
app.get('/checkout', (req, res) => res.sendFile(path.join(__dirname, 'public', 'checkout.html')));

// ===== Start Server =====
async function start() {
  if (HAS_DB) {
    await initDB();
  } else {
    console.log('⚠️  No DATABASE_URL set — /api routes will return 503 until you add one to .env');
  }
  app.listen(PORT, () => {
    console.log(`\n  ⚡ PixelSub Server running at http://localhost:${PORT}`);
    console.log(`  📦 Admin Panel: http://localhost:${PORT}/admin\n`);
  });

  // Keep supplier-linked stock in step with the bot (its limit is 120 req/min;
  // once a minute is well inside it).
  if (HAS_DB) {
    syncSupplierStockQuietly(0);
    setInterval(() => syncSupplierStockQuietly(0), 60 * 1000).unref();
    runOrderAutomation();
    setInterval(runOrderAutomation, 60 * 1000).unref();
  }
}

// ===== Order automation (runs every minute) =====
// 1. An order still unpaid 15 minutes after it was placed is cancelled. EPS is
//    asked first, so a customer who paid but never came back to the site gets
//    their order confirmed and delivered instead. If EPS can't be reached the
//    order is left for the next run.
// 2. Paid orders that aren't marked delivered/cancelled get their status
//    recomputed, so an order shows "delivered" as soon as every item is.
const UNPAID_CANCEL_MINUTES = 15;
let orderAutomationRunning = false;

async function runOrderAutomation() {
  if (orderAutomationRunning) return;
  orderAutomationRunning = true;
  try {
    const stale = await pool.query(
      `SELECT id, merchant_txn_id FROM orders
        WHERE payment_status = 'unpaid' AND created_at < $1
        ORDER BY id LIMIT 50`,
      [new Date(Date.now() - UNPAID_CANCEL_MINUTES * 60 * 1000)]
    );
    for (const o of stale.rows) {
      try {
        if (o.merchant_txn_id) {
          let check;
          try { check = await eps.checkPayment(o.merchant_txn_id); } catch (e) { continue; }
          if (check.paid) { await settleOrderPayment(o.id, null); continue; }
        }
        const r = await pool.query(
          "UPDATE orders SET payment_status = 'failed', status = 'cancelled' WHERE id = $1 AND payment_status = 'unpaid'",
          [o.id]
        );
        if (r.rowCount > 0) console.log(`Order ${o.id}: unpaid after ${UNPAID_CANCEL_MINUTES} min, cancelled.`);
      } catch (e) {
        console.error(`Auto-cancel check failed for order ${o.id}:`, e.message);
      }
    }

    const open = await pool.query(
      "SELECT id FROM orders WHERE payment_status = 'paid' AND COALESCE(status, '') NOT IN ('delivered', 'cancelled')"
    );
    for (const o of open.rows) {
      try { await syncOrderStatus(o.id); } catch (e) { console.error(`Status sync failed for order ${o.id}:`, e.message); }
    }
  } catch (e) {
    console.error('Order automation failed:', e.message);
  } finally {
    orderAutomationRunning = false;
  }
}

start();
