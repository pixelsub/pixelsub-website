require('dotenv').config();

const express = require('express');
const session = require('express-session');
const rateLimit = require('express-rate-limit');
const multer = require('multer');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const path = require('path');
const { Pool } = require('pg');

const app = express();
const PORT = process.env.PORT || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

// Behind a proxy (Railway/Render/Heroku) so secure cookies and rate-limit IPs work.
if (IS_PROD) app.set('trust proxy', 1);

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
const META_PIXEL_ID = '2169090577007704';
const META_ACCESS_TOKEN = process.env.FACEBOOK_ACCESS_TOKEN || '';

async function sendMetaPurchaseEvent({ orderId, total, email, phone, name, userAgent, ip }) {
  if (!META_ACCESS_TOKEN) return;
  try {
    const crypto = require('crypto');
    const hashSHA256 = (val) => val ? crypto.createHash('sha256').update(val.trim().toLowerCase()).digest('hex') : undefined;

    const eventData = {
      data: [{
        event_name: 'Purchase',
        event_time: Math.floor(Date.now() / 1000),
        event_id: `order_${orderId}`,
        action_source: 'website',
        user_data: {
          em: hashSHA256(email),
          ph: phone ? hashSHA256(phone.replace(/[^0-9]/g, '')) : undefined,
          fn: name ? hashSHA256(name.split(' ')[0]) : undefined,
          client_ip_address: ip,
          client_user_agent: userAgent,
        },
        custom_data: {
          currency: 'BDT',
          value: parseFloat(total),
          order_id: String(orderId),
        }
      }],
      test_event_code: process.env.META_TEST_CODE || undefined
    };

    const url = `https://graph.facebook.com/v19.0/${META_PIXEL_ID}/events?access_token=${META_ACCESS_TOKEN}`;
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(eventData)
    });
    const result = await response.json();
    console.log('✅ Meta CAPI Purchase sent:', result);
  } catch (err) {
    console.error('❌ Meta CAPI error:', err.message);
  }
}

// ===== Database Setup =====
const HAS_DB = !!process.env.DATABASE_URL;
const pool = HAS_DB
  ? new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: { rejectUnauthorized: false }
    })
  : null;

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

      -- Online payment (EPS) and delivery tracking. Old manual-payment columns
      -- (transaction_id, sender_number) stay so historic orders keep their data.
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_status VARCHAR(20) DEFAULT 'unpaid';
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS merchant_txn_id VARCHAR(100);
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS eps_txn_id VARCHAR(100);
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS access_token VARCHAR(100);
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivery JSONB DEFAULT '[]'::jsonb;
      ALTER TABLE orders ADD COLUMN IF NOT EXISTS paid_at TIMESTAMP;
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

    // Check if products exist
    const productCount = await client.query('SELECT COUNT(*) FROM products');
    if (parseInt(productCount.rows[0].count) === 0) {
      // Seed default products
      const defaultProducts = [
        ['ChatGPT Plus Subscription', 'ai-tools', 650, 1200, 'https://images.unsplash.com/photo-1677442136019-21780ecad995?w=400&h=400&fit=crop', 'hot', 'Access GPT-4o, DALL·E, and advanced features. Fast and reliable.', true, true],
        ['Canva Pro Premium', 'graphics-tools', 150, 350, 'https://images.unsplash.com/photo-1611532736597-de2d4265fba3?w=400&h=400&fit=crop', 'sale', 'Unlock all Canva Pro features — premium templates, brand kit, magic resize & more.', true, true],
        ['Quillbot Premium', 'writing-tools', 179, 400, 'https://images.unsplash.com/photo-1455390582262-044cdead277a?w=400&h=400&fit=crop', 'sale', 'Premium paraphrasing tool with unlimited rewrites and grammar checker.', true, false],
        ['Grammarly Premium', 'writing-tools', 250, 600, 'https://images.unsplash.com/photo-1586281380349-632531db7ed4?w=400&h=400&fit=crop', 'sale', 'Advanced writing assistant with tone detection and plagiarism checker.', false, true],
        ['Udemy Subscription', 'educational', 799, 2499, 'https://images.unsplash.com/photo-1501504905252-473c47e087f8?w=400&h=400&fit=crop', 'hot', 'Access 200,000+ online courses on development, business, design, and more.', true, false],
        ['Office 365 Pro Plus', 'software', 499, 650, 'https://images.unsplash.com/photo-1633419461186-7d40a38105ec?w=400&h=400&fit=crop', 'sale', 'Microsoft Office 365 with Word, Excel, PowerPoint, 1TB OneDrive.', true, true],
        ['Perplexity AI Pro', 'ai-tools', 199, 500, 'https://images.unsplash.com/photo-1620712943543-bcc4688e7485?w=400&h=400&fit=crop', 'new', 'AI-powered search engine with unlimited Pro searches and GPT-4 access.', true, false],
        ['NordVPN Premium', 'vpn', 299, 800, 'https://images.unsplash.com/photo-1563013544-824ae1b704d3?w=400&h=400&fit=crop', 'sale', 'Fast, secure VPN with 5000+ servers and no-logs policy.', false, true],
        ['Adobe Creative Cloud', 'graphics-tools', 999, 2500, 'https://images.unsplash.com/photo-1626785774573-4b799315345d?w=400&h=400&fit=crop', 'hot', 'Full Adobe suite — Photoshop, Illustrator, Premiere Pro, and 20+ apps.', false, true],
        ['Spotify Premium', 'streaming', 120, 250, 'https://images.unsplash.com/photo-1614680376593-902f74cf0d41?w=400&h=400&fit=crop', 'sale', 'Ad-free music streaming, offline downloads, high-quality audio.', false, false],
        ['Netflix Premium', 'streaming', 250, 500, 'https://images.unsplash.com/photo-1574375927938-d5a98e8d7e28?w=400&h=400&fit=crop', 'hot', 'Stream movies, TV shows in 4K Ultra HD on multiple screens.', false, false],
        ['Coursera Plus', 'educational', 599, 1500, 'https://images.unsplash.com/photo-1434030216411-0b793f4b4173?w=400&h=400&fit=crop', 'new', 'Unlimited access to 7,000+ courses from top universities.', false, false],
        ['Hix AI Writer', 'ai-tools', 350, 800, 'https://images.unsplash.com/photo-1655720828018-edd2daec9349?w=400&h=400&fit=crop', 'new', 'AI writing assistant with 120+ tools and browser extension.', false, false],
        ['Windows 11 Pro Key', 'software', 899, 1500, 'https://images.unsplash.com/photo-1624571395728-f1df77ce38d0?w=400&h=400&fit=crop', null, 'Genuine Windows 11 Professional license key.', false, false],
        ['YouTube Premium', 'streaming', 99, 200, 'https://images.unsplash.com/photo-1611162616475-46b635cb6868?w=400&h=400&fit=crop', 'sale', 'Ad-free YouTube, background play, YouTube Music.', false, false],
        ['Envato Elements', 'graphics-resources', 399, 900, 'https://images.unsplash.com/photo-1558655146-9f40138edfeb?w=400&h=400&fit=crop', 'hot', 'Unlimited downloads of templates, graphics, fonts, stock photos.', false, false],
        ['Semrush Pro', 'marketing', 799, 2000, 'https://images.unsplash.com/photo-1460925895917-afdab827c52f?w=400&h=400&fit=crop', null, 'All-in-one SEO and marketing toolkit.', false, false],
        ['Xbox Game Pass Ultimate', 'gaming', 450, 900, 'https://images.unsplash.com/photo-1612287230202-1ff1d85d1bdf?w=400&h=400&fit=crop', 'hot', 'Access hundreds of Xbox and PC games, EA Play, cloud gaming.', false, false],
        ['Skillshare Premium', 'educational', 299, 700, 'https://images.unsplash.com/photo-1513258496099-48168024aec0?w=400&h=400&fit=crop', 'sale', 'Unlimited access to creative and business classes.', false, false],
        ['ExpressVPN Premium', 'vpn', 350, 900, 'https://images.unsplash.com/photo-1510511459019-5dda7724fd87?w=400&h=400&fit=crop', null, 'Ultra-fast VPN with servers in 94 countries.', false, false],
        ['Google Play Gift Card', 'gift-cards', 550, null, 'https://images.unsplash.com/photo-1607252650355-f7fd0460ccdb?w=400&h=400&fit=crop', null, 'Google Play gift card for apps, games, movies.', false, false],
        ['Elementor Pro', 'web-elements', 499, 1200, 'https://images.unsplash.com/photo-1467232004584-a241de8bcf5d?w=400&h=400&fit=crop', 'sale', 'Premium WordPress page builder with 90+ widgets.', false, false]
      ];

      for (const p of defaultProducts) {
        await client.query(
          'INSERT INTO products (name, category, price, original_price, image, badge, description, featured, best_seller) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
          p
        );
      }
      console.log('✅ Seeded 22 default products');
    }

    // Check admin user
    const adminCount = await client.query('SELECT COUNT(*) FROM admin_users');
    if (parseInt(adminCount.rows[0].count) === 0) {
      const username = process.env.ADMIN_USERNAME || 'admin';
      const initialPassword = process.env.ADMIN_PASSWORD;

      if (!initialPassword) {
        console.error(
          '❌ No admin user exists and ADMIN_PASSWORD is not set.\n' +
          '   Set ADMIN_PASSWORD in your .env (or host env vars) and restart to create the first admin.'
        );
      } else {
        const hash = bcrypt.hashSync(initialPassword, 10);
        await client.query('INSERT INTO admin_users (username, password) VALUES ($1, $2)', [username, hash]);
        console.log(`✅ Created admin user "${username}" from ADMIN_PASSWORD`);
      }
    }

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
app.use(session({
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    maxAge: 24 * 60 * 60 * 1000,
    httpOnly: true,
    sameSite: 'lax',
    secure: IS_PROD
  }
}));

app.use('/uploads', express.static(path.join(__dirname, 'uploads')));
app.use('/admin', express.static(path.join(__dirname, 'admin')));
app.use(express.static(path.join(__dirname, 'public')));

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
app.post('/api/login', loginLimiter, async (req, res) => {
  try {
    const { username, password } = req.body;
    const result = await pool.query('SELECT * FROM admin_users WHERE username = $1', [username]);
    if (result.rows.length > 0 && bcrypt.compareSync(password, result.rows[0].password)) {
      req.session.isAdmin = true;
      res.json({ success: true });
    } else {
      res.status(401).json({ error: 'Invalid credentials' });
    }
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get('/api/logout', (req, res) => {
  req.session.destroy();
  res.json({ success: true });
});

app.get('/api/auth-check', (req, res) => {
  res.json({ authenticated: !!(req.session && req.session.isAdmin) });
});

// ===== Row mappers =====
const DELIVERY_TYPES = ['shared', 'personal'];

function mapProduct(row, req) {
  const isAdmin = !!(req && req.session && req.session.isAdmin);
  return {
    deliveryType: row.delivery_type === 'personal' ? 'personal' : 'shared',
    // The bot's own product identifier is only useful to the admin.
    ...(isAdmin ? { botProductKey: row.bot_product_key || '' } : {}),
    id: row.id, name: row.name, category: row.category,
    price: parseFloat(row.price),
    originalPrice: row.original_price ? parseFloat(row.original_price) : null,
    image: row.image, badge: row.badge, description: row.description,
    featured: row.featured, bestSeller: row.best_seller, active: row.active,
    showFirst: row.show_first === true,
    // Older rows predate the column, so treat null as in stock.
    inStock: row.in_stock !== false
  };
}

function mapPlan(row) {
  const validity = row.validity || '';
  const pkg = row.package_type || '';
  return {
    id: row.id,
    validity,
    packageType: pkg,
    // What the storefront shows on the plan row.
    label: [validity, pkg].filter(Boolean).join(' — ') || 'Standard',
    sublabel: row.sublabel || '',
    price: parseFloat(row.price),
    originalPrice: row.original_price ? parseFloat(row.original_price) : null,
    sortOrder: row.sort_order
  };
}

// ===== PRODUCTS API =====
app.get('/api/products', async (req, res) => {
  try {
    // Pinned first, then in-stock before sold-out, then oldest to newest.
    // Sinking sold-out items keeps the top of each list buyable.
    const result = await pool.query(
      'SELECT * FROM products ORDER BY show_first DESC, in_stock DESC, id ASC'
    );
    res.json(result.rows.map(r => mapProduct(r, req)));
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Returns the product plus its plans, FAQs and reviews so the detail page
// needs a single request.
app.get('/api/products/:id', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid product id' });

    const result = await pool.query('SELECT * FROM products WHERE id = $1', [id]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'Not found' });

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
      plans: plans.rows.map(mapPlan),
      faqs: faqs.rows.map(r => ({ id: r.id, question: r.question, answer: r.answer })),
      reviews: reviews.rows.map(r => ({
        id: r.id, author: r.author, rating: r.rating, body: r.body, createdAt: r.created_at
      }))
    });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/products', requireAuth, async (req, res) => {
  try {
    const { name, category, price, originalPrice, image, badge, description, featured, bestSeller, showFirst, inStock, deliveryType, botProductKey } = req.body;
    const result = await pool.query(
      'INSERT INTO products (name, category, price, original_price, image, badge, description, featured, best_seller, show_first, in_stock, delivery_type, bot_product_key) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *',
      [name || 'Untitled', category || 'software', price || 0, originalPrice || null, image || '', badge || null, description || '', featured || false, bestSeller || false, showFirst || false, inStock !== false, DELIVERY_TYPES.includes(deliveryType) ? deliveryType : 'shared', String(botProductKey || '').trim().slice(0, 255)]
    );
    const row = result.rows[0];
    res.json(mapProduct(row, req));
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.put('/api/products/:id', requireAuth, async (req, res) => {
  try {
    const { name, category, price, originalPrice, image, badge, description, featured, bestSeller, showFirst, inStock, deliveryType, botProductKey } = req.body;
    const result = await pool.query(
      'UPDATE products SET name=$1, category=$2, price=$3, original_price=$4, image=$5, badge=$6, description=$7, featured=$8, best_seller=$9, show_first=$10, in_stock=$11, delivery_type=$12, bot_product_key=$13 WHERE id=$14 RETURNING *',
      [name, category, parseFloat(price) || 0, originalPrice ? parseFloat(originalPrice) : null, image, badge || null, description, featured || false, bestSeller || false, showFirst || false, inStock !== false, DELIVERY_TYPES.includes(deliveryType) ? deliveryType : 'shared', String(botProductKey || '').trim().slice(0, 255), req.params.id]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Not found' });
    res.json(mapProduct(result.rows[0], req));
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
        'INSERT INTO product_plans (product_id, validity, package_type, sublabel, price, original_price, sort_order) VALUES ($1,$2,$3,$4,$5,$6,$7)',
        [
          productId,
          String(p.validity).trim().slice(0, 100),
          String(p.packageType || '').trim().slice(0, 100),
          String(p.sublabel || '').trim().slice(0, 150),
          Number(p.price),
          p.originalPrice ? Number(p.originalPrice) : null,
          i
        ]
      );
    }
    await client.query('COMMIT');

    const saved = await client.query(
      'SELECT * FROM product_plans WHERE product_id = $1 ORDER BY sort_order ASC, id ASC',
      [productId]
    );
    res.json(saved.rows.map(mapPlan));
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

// ===== CHANGE PASSWORD =====
app.post('/api/change-password', requireAuth, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    const result = await pool.query('SELECT * FROM admin_users LIMIT 1');
    if (result.rows.length === 0) return res.status(400).json({ error: 'No admin found' });
    if (!bcrypt.compareSync(currentPassword, result.rows[0].password)) {
      return res.status(400).json({ error: 'Current password is incorrect' });
    }
    const hash = bcrypt.hashSync(newPassword, 10);
    await pool.query('UPDATE admin_users SET password = $1 WHERE id = $2', [hash, result.rows[0].id]);
    res.json({ success: true });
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
    const { customerName, customerEmail, customerPhone, note, items } = req.body;

    // --- Validate customer details ---
    const name = String(customerName || '').trim();
    const email = String(customerEmail || '').trim();
    const phone = String(customerPhone || '').trim();

    if (!name || !email || !phone) {
      return res.status(400).json({ error: 'Name, email and phone are required.' });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }
    if (phone.replace(/[^0-9]/g, '').length < 10) {
      return res.status(400).json({ error: 'Please enter a valid phone number.' });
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
      'SELECT id, name, price, in_stock, delivery_type, bot_product_key FROM products WHERE id = ANY($1::int[]) AND active = true',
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
      let planLabel = null;

      if (Number.isInteger(planId)) {
        const plan = planMap.get(planId);
        if (!plan) {
          return res.status(400).json({ error: 'A selected plan is no longer available.' });
        }
        if (plan.product_id !== productId) {
          return res.status(400).json({ error: 'Plan does not belong to that product.' });
        }
        unitPrice = parseFloat(plan.price);
        planLabel = [plan.validity, plan.package_type].filter(Boolean).join(' — ') || null;
      } else {
        // Product has no plans configured — use its own price.
        unitPrice = parseFloat(product.price);
      }

      total += unitPrice * qty;
      pricedItems.push({
        productId, name: product.name, qty,
        planId: Number.isInteger(planId) ? planId : null,
        plan: planLabel,
        price: unitPrice, lineTotal: unitPrice * qty,
        // Snapshot at order time so later edits to the product cannot change how
        // an already-paid order gets delivered.
        deliveryType: product.delivery_type === 'personal' ? 'personal' : 'shared',
        botProductKey: product.bot_product_key || ''
      });
    }

    if (!(total > 0)) {
      return res.status(400).json({ error: 'Order total must be greater than zero.' });
    }

    const delivery = pricedItems.map((it, index) => ({
      index, type: it.deliveryType, status: 'pending', text: '', error: ''
    }));
    const merchantTxnId = `PX${crypto.randomBytes(8).toString('hex').toUpperCase()}`;
    const accessToken = crypto.randomBytes(24).toString('base64url');

    const inserted = await pool.query(
      `INSERT INTO orders (customer_name, customer_email, customer_phone, note, payment_method,
         items, total, status, payment_status, merchant_txn_id, access_token, delivery)
       VALUES ($1,$2,$3,$4,'eps',$5,$6,'pending','unpaid',$7,$8,$9) RETURNING id`,
      [
        name.slice(0, 255), email.slice(0, 255), phone.slice(0, 50),
        String(note || '').slice(0, 1000), JSON.stringify(pricedItems), total,
        merchantTxnId, accessToken, JSON.stringify(delivery)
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
        customer: { name, email, phone },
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
    sendMetaPurchaseEvent({
      orderId, total: paid.total, email: paid.customer_email, phone: paid.customer_phone,
      name: paid.customer_name,
      userAgent: (req && req.headers['user-agent']) || '',
      ip: (req && req.ip) || ''
    });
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
            productKey: it.botProductKey, plan: it.plan, quantity: it.qty, amount: it.lineTotal,
            customer: { name: order.customer_name, email: order.customer_email, phone: order.customer_phone }
          });
          delivery[i] = { ...delivery[i], status: 'delivered', text, error: '', by: 'bot', at: new Date().toISOString() };
        } catch (e) {
          console.error(`Bot delivery failed for order ${orderId} item ${i}:`, e.message);
          delivery[i] = { ...delivery[i], status: 'failed', error: e.message.slice(0, 500) };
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
  res.redirect(`/order-status.html?id=${orderId}&t=${encodeURIComponent(token)}`);
});

// What the customer may see about their own order. The access token (given at
// checkout and in the return URL) stands in for a login: there are no accounts.
app.get('/api/order-status/:id', statusLimiter, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid order' });

    const found = await pool.query('SELECT * FROM orders WHERE id = $1', [id]);
    let order = found.rows[0];
    if (!order || !tokenMatches(order.access_token, req.query.t)) {
      return res.status(404).json({ error: 'Order not found' });
    }

    // If the customer closed the tab before returning from EPS, catch the payment
    // up here. Only for recent unpaid orders so old ones don't hit EPS forever.
    if (order.payment_status === 'unpaid' && Date.now() - new Date(order.created_at).getTime() < 3 * 60 * 60 * 1000) {
      order = (await settleOrderPayment(id, req)) || order;
    }

    const items = asArray(order.items);
    const delivery = asArray(order.delivery);
    res.json({
      id: order.id,
      status: order.status,
      paymentStatus: order.payment_status,
      total: parseFloat(order.total),
      createdAt: order.created_at,
      items: items.map((it, i) => {
        const d = delivery[i] || {};
        return {
          name: it.name, plan: it.plan, qty: it.qty,
          type: it.deliveryType || 'shared',
          delivered: d.status === 'delivered',
          // Account details are only revealed on a paid order.
          delivery: order.payment_status === 'paid' && d.status === 'delivered' ? (d.text || '') : ''
        };
      })
    });
  } catch (e) {
    console.error('Order status failed:', e.message);
    res.status(500).json({ error: 'Could not load order.' });
  }
});

app.get('/api/orders', requireAuth, async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM orders ORDER BY created_at DESC');
    // The access token is the customer's key to their delivery details.
    res.json(result.rows.map(({ access_token, ...rest }) => rest));
  } catch (e) { res.status(500).json({ error: e.message }); }
});

const ALLOWED_ORDER_STATUSES = ['pending', 'confirmed', 'delivered', 'cancelled'];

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
    res.json({ success: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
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
}

start();
