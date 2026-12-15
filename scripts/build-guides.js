// Builds public/guides/*.html from the content below. After editing it run: node scripts/build-guides.js
const fs = require('fs');
const path = require('path');
const outDir = process.argv[2] || path.join(__dirname, '..', 'public', 'guides');
const SITE = 'https://pixelsub.shop';
const TODAY = '2026-12-15';

const ORDER_STEPS = `
<h2>PixelSub থেকে অর্ডার করার ধাপ</h2>
<ol>
  <li><strong>প্রোডাক্ট বেছে নিন</strong> — প্রোডাক্ট পেজে গিয়ে আপনার দরকারি প্ল্যান (মেয়াদ ও প্যাকেজ) সিলেক্ট করুন।</li>
  <li><strong>চেকআউট</strong> — নাম, ফোন নম্বর ও ইমেইল দিয়ে অর্ডার ফর্ম পূরণ করুন।</li>
  <li><strong>অনলাইনে পেমেন্ট</strong> — EPS পেমেন্ট গেটওয়ে দিয়ে bKash, Nagad, Rocket, কার্ড বা ইন্টারনেট ব্যাংকিংয়ে পেমেন্ট করুন। আলাদা করে TrxID দেওয়ার ঝামেলা নেই।</li>
  <li><strong>ডেলিভারি</strong> — পার্সোনাল প্রোডাক্ট পেমেন্টের পর স্বয়ংক্রিয়ভাবে ডেলিভারি হয়; শেয়ার্ড প্রোডাক্ট আমাদের টিম ডেলিভারি দেয়। অর্ডার পেজে ও হোয়াটসঅ্যাপে আপডেট পাবেন।</li>
</ol>`;

const guides = [
  {
    slug: 'chatgpt-plus-bangladesh',
    title: 'বাংলাদেশে ChatGPT Plus কেনার সহজ উপায় (bKash/Nagad দিয়ে)',
    desc: 'ডুয়াল কারেন্সি কার্ড ছাড়াই বাংলাদেশ থেকে ChatGPT Plus কেনার উপায়। ChatGPT Plus-এ কী পাবেন, কীভাবে অর্ডার করবেন এবং সাধারণ প্রশ্নের উত্তর।',
    product: { name: 'ChatGPT Plus', url: '/chatgpt-plus-1m-apple-pay-gmail-nw-71' },
    body: `
<p class="info-lead">ChatGPT এখন পড়াশোনা, অফিসের কাজ, কন্টেন্ট লেখা আর প্রোগ্রামিংয়ে প্রতিদিনের সঙ্গী। কিন্তু বাংলাদেশ থেকে ChatGPT Plus কিনতে গেলে সবচেয়ে বড় বাধা হলো ডলারে পেমেন্ট।</p>
<h2>বাংলাদেশ থেকে ChatGPT Plus কেনা কঠিন কেন?</h2>
<p>OpenAI সরাসরি শুধু আন্তর্জাতিক কার্ডে পেমেন্ট নেয়। অনেকের ডুয়াল কারেন্সি কার্ড নেই, আবার কার্ড থাকলেও ডলার এন্ডোর্সমেন্ট, ব্যাংকের লিমিট বা পেমেন্ট ডিক্লাইনের মতো ঝামেলা হয়। bKash বা Nagad দিয়ে সরাসরি OpenAI-কে পেমেন্ট করা যায় না।</p>
<h2>সমাধান: টাকায় পেমেন্ট করে ChatGPT Plus</h2>
<p>PixelSub থেকে আপনি টাকায় — bKash, Nagad, Rocket বা দেশি কার্ড দিয়ে — পেমেন্ট করে ChatGPT Plus নিতে পারবেন। ডলার বা আন্তর্জাতিক কার্ডের দরকার নেই, আর প্ল্যানের পুরো মেয়াদে ওয়ারেন্টি থাকে।</p>
<h2>ChatGPT Plus-এ কী কী সুবিধা পাবেন?</h2>
<ul>
  <li>ফ্রি ভার্সনের চেয়ে বেশি উন্নত মডেল ব্যবহারের সুযোগ</li>
  <li>অনেক বেশি মেসেজ ও ব্যবহারের সীমা</li>
  <li>ছবি তৈরি, ফাইল ও ছবি বিশ্লেষণ, ডেটা অ্যানালাইসিস</li>
  <li>ব্যস্ত সময়েও দ্রুত রেসপন্স</li>
</ul>
<p>সুবিধাগুলো সময়ের সাথে OpenAI পরিবর্তন করতে পারে; সর্বশেষ তথ্যের জন্য OpenAI-এর অফিসিয়াল পেজ দেখুন।</p>
${ORDER_STEPS}`,
    faqs: [
      ['বাংলাদেশ থেকে কি bKash দিয়ে ChatGPT Plus কেনা যায়?', 'OpenAI সরাসরি bKash নেয় না। তবে PixelSub থেকে bKash, Nagad, Rocket বা দেশি কার্ডে টাকায় পেমেন্ট করে ChatGPT Plus নিতে পারবেন।'],
      ['ChatGPT Plus কি আমার নিজের অ্যাকাউন্টে চালু হবে?', 'পার্সোনাল প্ল্যান আপনার নিজের ইমেইলে চালু হয়। শেয়ার্ড প্ল্যান কম দামে শেয়ার্ড অ্যাক্সেস দেয়। কোন প্ল্যান কেমন, তা প্রোডাক্ট পেজে লেখা থাকে।'],
      ['মেয়াদের মধ্যে সমস্যা হলে কী হবে?', 'প্ল্যানের পুরো মেয়াদে ওয়ারেন্টি থাকে। কোনো সমস্যা হলে হোয়াটসঅ্যাপে যোগাযোগ করলে আমাদের টিম সমাধান করে দেবে।']
    ]
  },
  {
    slug: 'capcut-pro-bangladesh',
    title: 'CapCut Pro বাংলাদেশে কিনুন — iPhone ও Android-এ প্রিমিয়াম ভিডিও এডিটিং',
    desc: 'বাংলাদেশ থেকে bKash/Nagad দিয়ে CapCut Pro কেনার উপায়। CapCut Pro-তে কী কী সুবিধা, কীভাবে অর্ডার করবেন এবং সাধারণ প্রশ্নের উত্তর।',
    product: { name: 'CapCut Pro', url: '/capcut-pro-subscription-69' },
    body: `
<p class="info-lead">Reels, TikTok, YouTube Shorts বা Facebook ভিডিও — মোবাইলে দ্রুত সুন্দর ভিডিও বানাতে CapCut সবচেয়ে জনপ্রিয় অ্যাপগুলোর একটি। Pro ভার্সনে পাওয়া যায় আরও অনেক প্রিমিয়াম ফিচার।</p>
<h2>CapCut Pro-তে কী কী পাবেন?</h2>
<ul>
  <li>প্রিমিয়াম ইফেক্ট, ফিল্টার, ট্রানজিশন ও টেমপ্লেট</li>
  <li>উন্নত AI টুল — অটো ক্যাপশন, ব্যাকগ্রাউন্ড রিমুভ ইত্যাদি</li>
  <li>প্রিমিয়াম ফন্ট, স্টিকার ও মিউজিক</li>
  <li>বেশি ক্লাউড স্টোরেজ</li>
</ul>
<p>ফিচারগুলো CapCut সময়ের সাথে পরিবর্তন করতে পারে; সর্বশেষ তথ্য CapCut অ্যাপে দেখুন।</p>
<h2>বাংলাদেশ থেকে কেনার ঝামেলা</h2>
<p>অ্যাপ স্টোর বা প্লে স্টোর থেকে সাবস্ক্রিপশন নিতে সাধারণত আন্তর্জাতিক কার্ড লাগে। PixelSub থেকে আপনি bKash, Nagad, Rocket বা দেশি কার্ডে টাকায় পেমেন্ট করে CapCut Pro নিতে পারবেন — ওয়ারেন্টি সহ।</p>
<h2>iPhone নাকি Android?</h2>
<p>প্রোডাক্ট পেজে iPhone ও অন্যান্য ডিভাইসের জন্য আলাদা প্ল্যান থাকলে আপনার ডিভাইস অনুযায়ী সঠিক প্ল্যানটি বেছে নিন। কোনটি নেবেন বুঝতে না পারলে অর্ডারের আগে হোয়াটসঅ্যাপে জিজ্ঞেস করুন।</p>
${ORDER_STEPS}`,
    faqs: [
      ['CapCut Pro কি bKash দিয়ে কেনা যায়?', 'হ্যাঁ, PixelSub থেকে bKash, Nagad, Rocket বা দেশি কার্ডে টাকায় পেমেন্ট করে CapCut Pro নিতে পারবেন।'],
      ['iPhone-এ কি CapCut Pro চলবে?', 'হ্যাঁ। প্রোডাক্ট পেজে আপনার ডিভাইসের জন্য সঠিক প্ল্যানটি বেছে নিন। নিশ্চিত না হলে অর্ডারের আগে হোয়াটসঅ্যাপে জিজ্ঞেস করুন।'],
      ['ডেলিভারির পর সমস্যা হলে কী করব?', 'প্ল্যানের পুরো মেয়াদে ওয়ারেন্টি থাকে। হোয়াটসঅ্যাপে যোগাযোগ করলে আমাদের টিম সমাধান করে দেবে।']
    ]
  },
  {
    slug: 'canva-pro-bangladesh',
    title: 'Canva Pro বাংলাদেশে কিনুন — ডিজাইনের প্রিমিয়াম সব টুল এক জায়গায়',
    desc: 'বাংলাদেশ থেকে bKash/Nagad দিয়ে Canva Pro কেনার উপায়। Canva Pro-তে কী কী সুবিধা, কাদের জন্য দরকারি এবং কীভাবে অর্ডার করবেন।',
    product: { name: 'Canva Pro', url: '/canva-pro-1month-73' },
    body: `
<p class="info-lead">সোশ্যাল মিডিয়া পোস্ট, ব্যানার, থাম্বনেইল, প্রেজেন্টেশন বা লোগো — ডিজাইনার না হয়েও সুন্দর ডিজাইন বানাতে Canva সবচেয়ে সহজ টুল। Canva Pro-তে খুলে যায় লাখো প্রিমিয়াম টেমপ্লেট ও টুল।</p>
<h2>Canva Pro-তে কী কী পাবেন?</h2>
<ul>
  <li>প্রিমিয়াম টেমপ্লেট, ছবি, ভিডিও ও এলিমেন্ট</li>
  <li>এক ক্লিকে Background Remover</li>
  <li>Magic Resize — এক ডিজাইন বিভিন্ন সাইজে রূপান্তর</li>
  <li>Brand Kit — নিজের লোগো, রং ও ফন্ট সংরক্ষণ</li>
  <li>বেশি ক্লাউড স্টোরেজ ও AI ডিজাইন টুল</li>
</ul>
<p>ফিচারগুলো Canva সময়ের সাথে পরিবর্তন করতে পারে; সর্বশেষ তথ্য Canva-এর অফিসিয়াল সাইটে দেখুন।</p>
<h2>কাদের জন্য Canva Pro দরকারি?</h2>
<p>অনলাইন ব্যবসা, ফেসবুক পেজ, কন্টেন্ট ক্রিয়েটর, শিক্ষার্থী ও ফ্রিল্যান্সার — যাদের নিয়মিত ডিজাইন বানাতে হয়, তাদের জন্য Canva Pro অনেক সময় বাঁচায়।</p>
<h2>বাংলাদেশ থেকে কেনার উপায়</h2>
<p>Canva-তে সরাসরি সাবস্ক্রিপশন নিতে আন্তর্জাতিক কার্ড লাগে। PixelSub থেকে bKash, Nagad, Rocket বা দেশি কার্ডে টাকায় পেমেন্ট করে Canva Pro নিতে পারবেন — ওয়ারেন্টি সহ।</p>
${ORDER_STEPS}`,
    faqs: [
      ['Canva Pro কি bKash দিয়ে কেনা যায়?', 'হ্যাঁ, PixelSub থেকে bKash, Nagad, Rocket বা দেশি কার্ডে টাকায় পেমেন্ট করে Canva Pro নিতে পারবেন।'],
      ['Canva Pro কি মোবাইল ও কম্পিউটার দুটোতেই চলে?', 'হ্যাঁ, একই Canva অ্যাকাউন্টে লগইন করে মোবাইল অ্যাপ ও ব্রাউজার দুই জায়গাতেই Pro ফিচার ব্যবহার করা যায়।'],
      ['মেয়াদের মধ্যে Pro চলে গেলে কী হবে?', 'প্ল্যানের পুরো মেয়াদে ওয়ারেন্টি থাকে। হোয়াটসঅ্যাপে যোগাযোগ করলে আমাদের টিম সমাধান করে দেবে।']
    ]
  }
];

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const ld = o => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>`;

function page({ url, title, desc, type, schema, nav, main }) {
  return `<!DOCTYPE html>
<html lang="bn">
<head>
  <!-- Google Tag Manager (GTM-TQBXH3C6). Meta Pixel stays in the page code below; do not add it again in GTM. -->
  <script async src="https://www.googletagmanager.com/gtm.js?id=GTM-TQBXH3C6"></script>
  <script>
    window.dataLayer = window.dataLayer || [];
    function gtag(){dataLayer.push(arguments);}
    gtag('js', new Date());
  </script>
  <!-- Generated by scripts/build-guides.js: edit that file, not this one. -->
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${esc(title)} | PixelSub</title>
  <meta name="description" content="${esc(desc)}">
  <link rel="canonical" href="${url}">
  <meta name="robots" content="index, follow, max-image-preview:large">
  <meta property="og:site_name" content="PixelSub">
  <meta property="og:locale" content="bn_BD">
  <meta property="og:type" content="${type}">
  <meta property="og:url" content="${url}">
  <meta property="og:title" content="${esc(title)}">
  <meta property="og:description" content="${esc(desc)}">
  <meta property="og:image" content="${SITE}/og-image.png">
  <meta name="twitter:card" content="summary_large_image">
  ${schema.map(ld).join('\n  ')}
  <link rel="icon" href="/favicon.ico?v=4" sizes="any">
  <link rel="icon" type="image/png" sizes="48x48" href="/favicon-48.png?v=4">
  <link rel="icon" type="image/png" sizes="192x192" href="/favicon-192.png?v=4">
  <link rel="apple-touch-icon" sizes="192x192" href="/favicon-192.png?v=4">
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.1/css/all.min.css">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Hind+Siliguri:wght@400;500;600;700&family=Inter:wght@400;500;600;700;800;900&family=Poppins:wght@400;500;600;700;800&display=swap">
  <link rel="stylesheet" href="/style.css?v=20261202b">
  <link rel="stylesheet" href="/theme.css?v=20261210c">
  <style>
    .guide-cta{margin:28px 0 8px;padding:20px;border-radius:14px;background:#eef4ff;display:flex;gap:14px;align-items:center;justify-content:space-between;flex-wrap:wrap}
    .guide-cta p{margin:0;font-weight:600}
    .guide-cta a{background:#2563eb;color:#fff;padding:10px 18px;border-radius:10px;text-decoration:none;font-weight:600}
    .guide-faq details{border:1px solid #e5e7eb;border-radius:10px;padding:12px 14px;margin:10px 0}
    .guide-faq summary{cursor:pointer;font-weight:600}
    .info-card .guide-list{list-style:none;padding:0;margin-left:0}
    .guide-list li{border:1px solid #e5e7eb;border-radius:12px;padding:16px;margin:12px 0}
    .guide-list a{font-weight:700;font-size:1.05rem;text-decoration:none}
    .guide-list p{margin:6px 0 0}
    .guide-crumbs{font-size:.9rem;margin-bottom:10px}
    .info-card ol{list-style:decimal;padding-left:1.4em}
    .info-card ol li{margin:6px 0}
  </style>
</head>
<body>
  <header class="header" id="header">
    <div class="container header-inner">
      <div class="header-left">
        <a href="/" class="logo">
          <div class="logo-icon logo-icon-image"><img src="/logo.png" alt="PixelSub"></div>
          <span>PixelSub</span>
        </a>
      </div>
      <div class="header-actions">
        <a href="/" class="login-btn"><i class="fas fa-arrow-left"></i> Back to Shop</a>
      </div>
    </div>
  </header>

  <section class="checkout-page">
    <div class="container info-wrap">
      <nav class="info-nav" aria-label="গাইড">
${nav}
      </nav>
      <article class="info-card">
${main}
      </article>
    </div>
  </section>
  <script src="/motion.js?v=20261202a" defer></script>
</body>
</html>
`;
}

const navFor = active => [
  `          <a href="/guides/"${active === '' ? ' class="active"' : ''}>সব গাইড</a>`,
  ...guides.map(g => `          <a href="/guides/${g.slug}"${active === g.slug ? ' class="active"' : ''}>${esc(g.product.name)}</a>`)
].join('\n');

const crumb = (items) => ({
  '@context': 'https://schema.org', '@type': 'BreadcrumbList',
  itemListElement: items.map(([name, item], i) => ({ '@type': 'ListItem', position: i + 1, name, item }))
});

fs.mkdirSync(outDir, { recursive: true });

for (const g of guides) {
  const url = `${SITE}/guides/${g.slug}`;
  const schema = [
    {
      '@context': 'https://schema.org', '@type': 'Article',
      headline: g.title, description: g.desc, inLanguage: 'bn-BD',
      image: `${SITE}/og-image.png`, datePublished: TODAY, dateModified: TODAY,
      mainEntityOfPage: url,
      author: { '@type': 'Organization', name: 'PixelSub', url: `${SITE}/` },
      publisher: { '@type': 'Organization', name: 'PixelSub', logo: { '@type': 'ImageObject', url: `${SITE}/favicon-192.png` } }
    },
    crumb([['PixelSub', `${SITE}/`], ['গাইড', `${SITE}/guides/`], [g.product.name, url]]),
    {
      '@context': 'https://schema.org', '@type': 'FAQPage',
      mainEntity: g.faqs.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } }))
    }
  ];
  const main = `        <div class="guide-crumbs"><a href="/">PixelSub</a> › <a href="/guides/">গাইড</a> › ${esc(g.product.name)}</div>
        <h1>${esc(g.title)}</h1>
${g.body}
        <div class="guide-cta">
          <p>${esc(g.product.name)}-এর প্ল্যান ও বর্তমান দাম দেখুন</p>
          <a href="${g.product.url}">${esc(g.product.name)} কিনুন →</a>
        </div>
        <h2>সাধারণ প্রশ্ন (FAQ)</h2>
        <div class="guide-faq">
${g.faqs.map(([q, a], i) => `          <details${i === 0 ? ' open' : ''}><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('\n')}
        </div>
        <p>আরও প্রশ্ন থাকলে <a href="/#support-cta">হোয়াটসঅ্যাপে যোগাযোগ করুন</a> অথবা আমাদের <a href="/warranty.html">ওয়ারেন্টি</a> ও <a href="/refund.html">রিফান্ড পলিসি</a> দেখুন।</p>`;
  fs.writeFileSync(path.join(outDir, `${g.slug}.html`),
    page({ url, title: g.title, desc: g.desc, type: 'article', schema, nav: navFor(g.slug), main }), 'utf8');
  console.log('wrote', g.slug);
}

{
  const url = `${SITE}/guides/`;
  const title = 'গাইড ও টিপস — বাংলাদেশে প্রিমিয়াম সাবস্ক্রিপশন কেনার উপায়';
  const desc = 'ChatGPT Plus, CapCut Pro, Canva Pro সহ প্রিমিয়াম সাবস্ক্রিপশন বাংলাদেশ থেকে bKash/Nagad দিয়ে কেনার সহজ বাংলা গাইড।';
  const schema = [crumb([['PixelSub', `${SITE}/`], ['গাইড', url]])];
  const main = `        <div class="guide-crumbs"><a href="/">PixelSub</a> › গাইড</div>
        <h1>গাইড ও টিপস</h1>
        <p class="info-lead">ডলার বা আন্তর্জাতিক কার্ড ছাড়াই বাংলাদেশ থেকে জনপ্রিয় প্রিমিয়াম সাবস্ক্রিপশন কেনার সহজ বাংলা গাইড।</p>
        <ul class="guide-list">
${guides.map(g => `          <li><a href="/guides/${g.slug}">${esc(g.title)}</a><p>${esc(g.desc)}</p></li>`).join('\n')}
        </ul>`;
  fs.writeFileSync(path.join(outDir, 'index.html'),
    page({ url, title, desc, type: 'website', schema, nav: navFor(''), main }), 'utf8');
  console.log('wrote index');
}

