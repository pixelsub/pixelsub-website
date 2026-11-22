// Sample digital products that use the logo images in public/products/.
// seedLogoProducts() skips any product whose name already exists, so it is safe to repeat.
// Prices are BDT starting points; edit them in the admin panel.
const PRODUCTS = [
  {
    name: 'ChatGPT Plus', category: 'ai-tools', image: '/products/chatgpt.png', badge: 'hot',
    featured: true, bestSeller: true, delivery: 'personal', botKey: 'chatgpt_plus',
    description: 'নিজের ইমেইলে ChatGPT Plus সাবস্ক্রিপশন। GPT-4o, ইমেজ জেনারেশন ও অ্যাডভান্সড ফিচার সহ। পেমেন্টের সাথে সাথে অটো ডেলিভারি।',
    price: 650, originalPrice: 1200,
    plans: [['১ মাস', 'পার্সোনাল', 650, 1200], ['৩ মাস', 'পার্সোনাল', 1750, 3000]]
  },
  {
    name: 'Claude Pro', category: 'ai-tools', image: '/products/claude-logo.png', badge: 'new',
    featured: true, bestSeller: false, delivery: 'personal', botKey: 'claude_pro',
    description: 'Anthropic Claude Pro অ্যাকাউন্ট — লম্বা ডকুমেন্ট, কোডিং ও রাইটিংয়ের জন্য সেরা। পেমেন্টের পরেই অটো ডেলিভারি।',
    price: 1100, originalPrice: 2200,
    plans: [['১ মাস', 'পার্সোনাল', 1100, 2200]]
  },
  {
    name: 'Crunchyroll Premium', category: 'streaming', image: '/products/crunchyroll.png', badge: 'hot',
    featured: true, bestSeller: false, delivery: 'shared', botKey: '',
    description: 'বিজ্ঞাপন ছাড়া অ্যানিমে দেখুন, নতুন এপিসোড সবার আগে। HD স্ট্রিমিং ও অফলাইন ডাউনলোড।',
    price: 200, originalPrice: 450,
    plans: [['১ মাস', 'শেয়ার্ড', 200, 450], ['৩ মাস', 'শেয়ার্ড', 520, 1200]]
  },
  {
    name: 'Amazon Prime Video', category: 'streaming', image: '/products/prime-video.webp', badge: 'sale',
    featured: false, bestSeller: false, delivery: 'shared', botKey: '',
    description: 'মুভি, ওয়েব সিরিজ ও অরিজিনাল কনটেন্ট দেখুন Prime Video তে। ফুল HD স্ট্রিমিং।',
    price: 180, originalPrice: 400,
    plans: [['১ মাস', 'শেয়ার্ড', 180, 400]]
  },
  {
    name: 'LinkedIn Premium', category: 'marketing', image: '/products/linkedin.webp', badge: null,
    featured: false, bestSeller: false, delivery: 'shared', botKey: '',
    description: 'চাকরি খোঁজা ও নেটওয়ার্কিংয়ের জন্য LinkedIn Premium — InMail, প্রোফাইল ভিউয়ার্স ও লার্নিং কোর্স।',
    price: 700, originalPrice: 1500,
    plans: [['১ মাস', 'শেয়ার্ড', 700, 1500]]
  },
  {
    name: 'Duolingo Super', category: 'educational', image: '/products/duolingo.png', badge: 'new',
    featured: true, bestSeller: false, delivery: 'shared', botKey: '',
    description: 'বিজ্ঞাপন ছাড়া ভাষা শিখুন Duolingo Super দিয়ে — আনলিমিটেড হার্ট, অফলাইন লেসন ও পার্সোনালাইজড প্র্যাকটিস।',
    price: 350, originalPrice: 700,
    plans: [['১ মাস', '', 350, 700], ['১২ মাস', '', 2500, 5000]]
  },
  {
    name: 'Surfshark VPN', category: 'vpn', image: '/products/surfshark.webp', badge: 'new',
    featured: false, bestSeller: false, delivery: 'shared', botKey: '',
    description: 'দ্রুত ও নিরাপদ Surfshark VPN — আনলিমিটেড ডিভাইস, ১০০+ দেশের সার্ভার ও নো-লগ পলিসি।',
    price: 300, originalPrice: 900,
    plans: [['১ মাস', '', 300, 900], ['৬ মাস', '', 1500, 4500]]
  },
  {
    name: 'WeTV VIP', category: 'streaming', image: '/products/wetv.webp', badge: 'new',
    featured: false, bestSeller: false, delivery: 'shared', botKey: '',
    description: 'এশিয়ান ড্রামা, মুভি ও অ্যানিমে দেখুন WeTV VIP তে — বিজ্ঞাপন ছাড়া, নতুন এপিসোড সবার আগে।',
    price: 250, originalPrice: 500,
    plans: [['১ মাস', '', 250, 500]]
  },
  {
    name: 'Wink Premium', category: 'graphics-tools', image: '/products/wink.png', badge: 'new',
    featured: false, bestSeller: false, delivery: 'shared', botKey: '',
    description: 'Wink Premium — এআই দিয়ে ভিডিও এনহ্যান্স, রিটাচ ও এডিট করুন, ওয়াটারমার্ক ছাড়া।',
    price: 300, originalPrice: 650,
    plans: [['১ মাস', '', 300, 650], ['১ বছর', '', 2200, 4500]]
  },
  {
    name: 'PayPal Verified Account', category: 'payment', image: '/products/paypal.webp', badge: null,
    featured: false, bestSeller: false, delivery: 'shared', botKey: '',
    description: 'ভেরিফায়েড PayPal অ্যাকাউন্ট। আমাদের টিম ম্যানুয়ালি ডেলিভারি দেবে; বিস্তারিত জানতে হোয়াটসঅ্যাপে যোগাযোগ করুন।',
    price: 2500, originalPrice: null,
    plans: [['স্ট্যান্ডার্ড', '', 2500, null]]
  },
  {
    name: 'USDT', category: 'payment', image: '/products/usdt.webp', badge: null,
    featured: false, bestSeller: false, delivery: 'shared', botKey: '',
    description: 'USDT কিনুন — আমাদের টিম আপনার দেওয়া ওয়ালেট বা Binance আইডিতে পাঠিয়ে দেবে। অর্ডারের পরে হোয়াটসঅ্যাপে আপনার ওয়ালেট ঠিকানা বা Binance আইডি পাঠান। রেট বাজার অনুযায়ী পরিবর্তন হতে পারে।',
    price: 130, originalPrice: null,
    plans: [['১ USDT', '', 130, null], ['১০ USDT', '', 1300, null]]
  }
];

// Inserts any product whose name is not already in the table (so re-runs are safe).
// Returns how many were added. Product shape: see PRODUCTS above; `inStock` defaults to true.
async function insertProducts(pool, list) {
  let added = 0;
  for (const p of list) {
    const exists = await pool.query('SELECT id FROM products WHERE name = $1', [p.name]);
    if (exists.rows.length > 0) continue;

    const res = await pool.query(
      `INSERT INTO products (name, category, price, original_price, image, badge, description,
         featured, best_seller, in_stock, delivery_type, bot_product_key, device_select)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
      [p.name, p.category, p.price, p.originalPrice, p.image, p.badge, p.description,
       p.featured, p.bestSeller, p.inStock !== false, p.delivery, p.botKey, p.deviceSelect === true]
    );
    for (let i = 0; i < p.plans.length; i++) {
      const [validity, pkg, price, was] = p.plans[i];
      await pool.query(
        'INSERT INTO product_plans (product_id, validity, package_type, price, original_price, sort_order) VALUES ($1,$2,$3,$4,$5,$6)',
        [res.rows[0].id, validity, pkg, price, was, i]
      );
    }
    added++;
  }
  return added;
}

const seedLogoProducts = pool => insertProducts(pool, PRODUCTS);

module.exports = { seedLogoProducts, insertProducts };