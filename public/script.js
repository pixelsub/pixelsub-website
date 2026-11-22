/* ============================================
   PixelSub — Interactive Functionality
   Cart, Carousel, Search, Modals & More
   ============================================ */

// ============ Product Data (fallback for local file testing) ============
const fallbackProducts = [
  { id: 1, name: "ChatGPT Plus Subscription", category: "ai-tools", price: 650, originalPrice: 1200, image: "https://images.unsplash.com/photo-1677442136019-21780ecad995?w=400&h=400&fit=crop", badge: "hot", description: "Access GPT-4o, DALL·E, and advanced features.", featured: true, bestSeller: true },
  { id: 2, name: "Canva Pro Premium", category: "graphics-tools", price: 150, originalPrice: 350, image: "https://images.unsplash.com/photo-1611532736597-de2d4265fba3?w=400&h=400&fit=crop", badge: "sale", description: "Unlock all Canva Pro features.", featured: true, bestSeller: true },
  { id: 6, name: "Office 365 Pro Plus", category: "software", price: 499, originalPrice: 650, image: "https://images.unsplash.com/photo-1633419461186-7d40a38105ec?w=400&h=400&fit=crop", badge: "sale", description: "Microsoft Office 365.", featured: true, bestSeller: true }
];

let products = [];

// Pricing multipliers — overwritten by /api/pricing so the server stays authoritative.
let pricing = {
  plans: { '1-month': 1, '3-months': 2.5, '6-months': 4.5, '1-year': 8 },
  types: { shared: 1, personal: 1.8 }
};

// Resolves once products (and pricing) are loaded. Pages that need product data
// await this instead of racing the DOMContentLoaded handler below.
let resolveProductsReady;
const productsReady = new Promise(resolve => { resolveProductsReady = resolve; });

async function loadProducts() {
  try {
    const res = await fetch('/api/products');
    if (res.ok) {
      const data = await res.json();
      products = data.filter(p => p.active !== false);
    } else {
      products = fallbackProducts;
    }
  } catch (e) {
    products = fallbackProducts;
  }

  try {
    const res = await fetch('/api/pricing');
    if (res.ok) pricing = await res.json();
  } catch (e) { /* keep defaults */ }

  resolveProductsReady(products);
  return products;
}

// Escapes a value for use inside an HTML attribute.
function escapeAttr(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

// ============ Site Branding ============
// Logo and site name live in settings so they can be changed from the admin
// panel without editing markup. Every .logo element on the page is updated.
let siteSettings = {};

async function applyBranding() {
  try {
    const res = await fetch('/api/settings');
    if (!res.ok) return;
    siteSettings = await res.json();
  } catch (e) {
    return;
  }

  const name = siteSettings.siteName || 'PixelSub';
  const logoUrl = siteSettings.logoUrl || '';

  document.querySelectorAll('.logo').forEach(logo => {
    const icon = logo.querySelector('.logo-icon');
    const text = logo.querySelector('span');

    if (logoUrl && icon) {
      // Admin has uploaded a custom logo — replace the static one.
      icon.innerHTML = `<img src="${logoUrl}" alt="${name}">`;
      icon.classList.add('logo-icon-image');
      icon.style.background = 'transparent';
    }
    // If no logoUrl, keep the static favicon.png already in the HTML.
    if (text) text.textContent = name;
  });

  // Page title and description follow the site name too.
  if (document.title.includes('PixelSub') && name !== 'PixelSub') {
    document.title = document.title.replace('PixelSub', name);
  }

  applySocialLinks();
  mountWhatsappButton();

  // Set support section WhatsApp link
  const digits = String(siteSettings.whatsapp || '').replace(/[^0-9]/g, '');
  const supportBtn = document.getElementById('supportWhatsappBtn');
  if (supportBtn && digits) {
    supportBtn.href = `https://wa.me/${digits}?text=${encodeURIComponent('হ্যালো, আমার একটা সমস্যা আছে। সাহায্য করুন প্লিজ।')}`;
  }
}

// Floating WhatsApp contact button. Injected rather than written into each
// page's markup so it appears everywhere and only when a number is configured.
function mountWhatsappButton() {
  const digits = String(siteSettings.whatsapp || '').replace(/[^0-9]/g, '');
  if (!digits) return;
  if (document.querySelector('.wa-float')) return;

  const name = siteSettings.siteName || 'PixelSub';
  const message = encodeURIComponent(`হ্যালো ${name}, আপনাদের প্রোডাক্ট সম্পর্কে একটি প্রশ্ন আছে।`);

  const link = document.createElement('a');
  link.className = 'wa-float';
  link.href = `https://wa.me/${digits}?text=${message}`;
  link.target = '_blank';
  link.rel = 'noopener';
  link.setAttribute('aria-label', 'হোয়াটসঅ্যাপে আমাদের সাথে কথা বলুন');
  link.innerHTML = '<i class="fab fa-whatsapp"></i><span>হোয়াটসঅ্যাপ</span>';

  document.body.appendChild(link);
}

// Footer social icons are hardcoded to "#" in the markup; point them at the
// configured URLs and hide the ones that have none.
function applySocialLinks() {
  const map = {
    facebook: siteSettings.facebook,
    instagram: siteSettings.instagram,
    youtube: siteSettings.youtube,
    whatsapp: siteSettings.whatsapp
      ? `https://wa.me/${String(siteSettings.whatsapp).replace(/[^0-9]/g, '')}`
      : ''
  };

  document.querySelectorAll('.footer-social a').forEach(link => {
    const label = (link.getAttribute('aria-label') || '').toLowerCase();
    const url = map[label];
    if (url) {
      link.href = url;
      link.target = '_blank';
      link.rel = 'noopener';
    } else if (label in map) {
      link.hidden = true;
    }
  });
}

// ============ Category Data ============
// Icon colours stay distinct so categories are easy to tell apart, but sit in
// the blue/teal range around the brand rather than a full rainbow.
const categories = [
  { id: "all", name: "সব প্রোডাক্ট", icon: "fas fa-th-large", color: "#1560f0" },
  { id: "ai-tools", name: "এআই টুলস", icon: "fas fa-robot", color: "#0e9bb3" },
  { id: "writing-tools", name: "রাইটিং টুলস", icon: "fas fa-pen-fancy", color: "#5b6ef5" },
  { id: "educational", name: "শিক্ষা", icon: "fas fa-graduation-cap", color: "#e0a11b" },
  { id: "graphics-tools", name: "গ্রাফিক্স টুলস", icon: "fas fa-palette", color: "#7c5cf0" },
  { id: "graphics-resources", name: "গ্রাফিক্স রিসোর্স", icon: "fas fa-pen-nib", color: "#12a37f" },
  { id: "software", name: "সফটওয়্যার ও অ্যাপ", icon: "fas fa-laptop-code", color: "#0d47c4" },
  { id: "vpn", name: "প্রিমিয়াম VPN", icon: "fas fa-shield-alt", color: "#4d87f5" },
  { id: "streaming", name: "স্ট্রিমিং", icon: "fas fa-play-circle", color: "#0e7490" },
  { id: "gaming", name: "গেমিং", icon: "fas fa-gamepad", color: "#12a37f" },
  { id: "marketing", name: "মার্কেটিং টুলস", icon: "fas fa-chart-line", color: "#c98a10" },
  { id: "gift-cards", name: "গিফট কার্ড", icon: "fas fa-gift", color: "#7c5cf0" },
  { id: "web-elements", name: "ওয়েব এলিমেন্টস", icon: "fas fa-code", color: "#0e9bb3" }
];

// ============ Cart State ============
// Carts saved before per-plan pricing used {plan, type, customPrice}. Those
// prices came from multipliers that no longer apply, so such lines are dropped
// rather than shown at a price the server would not honour.
let cart = loadCart();

function loadCart() {
  let saved;
  try {
    saved = JSON.parse(localStorage.getItem('pixelsub_cart')) || [];
  } catch (e) {
    return [];
  }
  if (!Array.isArray(saved)) return [];

  const usable = saved.filter(item => !('type' in item) && !('customPrice' in item));

  if (usable.length !== saved.length) {
    localStorage.setItem('pixelsub_cart', JSON.stringify(usable));
    // Toast containers may not exist yet, so defer the notice.
    document.addEventListener('DOMContentLoaded', () => {
      showToast('দাম পরিবর্তন হওয়ায় আপনার কার্ট খালি করা হয়েছে', 'error');
    });
  }
  return usable;
}

// ============ DOM Ready ============
document.addEventListener('DOMContentLoaded', async () => {
  // Branding runs independently of products so a slow product fetch does not
  // leave the header showing the placeholder logo.
  applyBranding();

  // Banners load independently of products, so start the carousel without
  // waiting for the product list.
  initHeroCarousel();

  await loadProducts();

  renderCategories();
  renderSpecialOffers();
  renderBestSellers();
  renderAllProducts();
  renderFeatures();
  renderCustomerReviews();
  initSearch();
  initCart();
  initScrollEffects();
  initMobileNav();
  updateCartUI();
});

// ============ Hero Carousel ============
// Slides come from uploaded banner images. The gradient slides below are only
// a fallback for when none have been added yet.
const FALLBACK_SLIDES = [
  {
    gradient: "linear-gradient(135deg, #1560f0 0%, #0d47c4 60%, #0a3694 100%)",
    title: "প্রিমিয়াম ডিজিটাল প্রোডাক্ট",
    subtitle: "সেরা টুলস পান অবিশ্বাস্য দামে"
  },
  {
    gradient: "linear-gradient(135deg, #1c2434 0%, #24304a 60%, #141a26 100%)",
    title: "বিশ্বস্ত সাবস্ক্রিপশন",
    subtitle: "ওয়ারেন্টি সহ আসল অ্যাকাউন্ট, দ্রুত ডেলিভারি"
  },
  {
    gradient: "linear-gradient(135deg, #12a37f 0%, #0e8265 60%, #0a6650 100%)",
    title: "বাংলাদেশে সেরা দাম",
    subtitle: "EPS দিয়ে নিরাপদ অনলাইন পেমেন্ট"
  }
];

async function initHeroCarousel() {
  const track = document.getElementById('heroTrack');
  const dotsContainer = document.getElementById('heroDots');
  if (!track || !dotsContainer) return;

  let banners = [];
  try {
    const res = await fetch('/api/banners');
    if (res.ok) banners = await res.json();
  } catch (e) { /* fall through to the gradient slides */ }

  const usingImages = banners.length > 0;
  const slideCount = usingImages ? banners.length : FALLBACK_SLIDES.length;

  if (usingImages) {
    track.innerHTML = banners.map(b => {
      const img = `<img src="${b.image}" alt="${escapeAttr(b.altText)}" loading="lazy">`;
      return `<div class="hero-slide hero-slide-image">${
        b.link ? `<a href="${escapeAttr(b.link)}">${img}</a>` : img
      }</div>`;
    }).join('');
  } else {
    track.innerHTML = FALLBACK_SLIDES.map(slide => `
      <div class="hero-slide" style="background: ${slide.gradient};">
        <div class="hero-slide-content">
          <div class="hero-text-overlay">
            <span class="hero-eyebrow">প্রিমিয়াম অ্যাকাউন্ট</span>
            <h1>${slide.title}</h1>
            <p>${slide.subtitle}</p>
            <a href="#all-products" class="btn btn-primary">এখনই কিনুন <i class="fas fa-arrow-right"></i></a>
          </div>
        </div>
      </div>
    `).join('');
  }

  // A single slide has nothing to page through, so hide the dots.
  dotsContainer.innerHTML = slideCount > 1
    ? Array.from({ length: slideCount }, (_, i) =>
        `<button class="hero-dot ${i === 0 ? 'active' : ''}" data-index="${i}" aria-label="Slide ${i + 1}"></button>`
      ).join('')
    : '';

  let currentSlide = 0;
  const totalSlides = slideCount;

  function goToSlide(index) {
    currentSlide = index;
    track.style.transform = `translateX(-${currentSlide * 100}%)`;
    dotsContainer.querySelectorAll('.hero-dot').forEach((dot, i) => {
      dot.classList.toggle('active', i === currentSlide);
    });
  }

  dotsContainer.addEventListener('click', (e) => {
    const dot = e.target.closest('.hero-dot');
    if (dot) goToSlide(parseInt(dot.dataset.index));
  });

  const carousel = document.querySelector('.hero-carousel');
  if (totalSlides < 2) return;

  // Autoplay never runs for people who asked for reduced motion, and pauses
  // while the pointer or keyboard focus is inside the carousel.
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const start = () => setInterval(() => goToSlide((currentSlide + 1) % totalSlides), 4500);
  let autoplay = reduceMotion ? null : start();
  const pause = () => { clearInterval(autoplay); autoplay = null; };
  const resume = () => { if (!reduceMotion && !autoplay) autoplay = start(); };
  carousel.addEventListener('mouseenter', pause);
  carousel.addEventListener('mouseleave', resume);
  carousel.addEventListener('focusin', pause);
  carousel.addEventListener('focusout', resume);

  let touchStartX = 0;
  carousel.addEventListener('touchstart', (e) => { touchStartX = e.touches[0].clientX; }, { passive: true });
  carousel.addEventListener('touchend', (e) => {
    const diff = touchStartX - e.changedTouches[0].clientX;
    if (Math.abs(diff) > 50) {
      if (diff > 0) goToSlide((currentSlide + 1) % totalSlides);
      else goToSlide((currentSlide - 1 + totalSlides) % totalSlides);
    }
  });
}

// ============ Render Categories ============
function renderCategories() {
  const grid = document.getElementById('categoriesGrid');
  if (!grid) return;
  grid.innerHTML = categories.map(cat => `
    <div class="category-card ${cat.id === 'all' ? 'active' : ''}" data-category="${cat.id}" onclick="filterByCategory('${cat.id}')">
      <div class="category-icon" style="color: ${cat.color}"><i class="${cat.icon}"></i></div>
      <h3>${cat.name}</h3>
    </div>
  `).join('');
}

// ============ Render Special Offers ============
function createOfferCard(product) {
  const badgeHTML = product.badge ? `
    <div class="product-badges">
      <span class="badge badge-${product.badge}">${product.badge === 'sale' ? 'অফার!' : product.badge === 'hot' ? 'হট' : 'নতুন'}</span>
    </div>
  ` : '';
  const priceHTML = product.originalPrice ? `
    <span class="original-price">৳${product.originalPrice.toLocaleString('bn-BD')}</span>
    <span class="current-price">৳${product.price.toLocaleString('bn-BD')}</span>
  ` : `<span class="current-price">৳${product.price.toLocaleString('bn-BD')}</span>`;
  const productUrl = `product.html?id=${product.id}`;
  const sold = product.inStock === false;
  return `
    <div class="product-card ${sold ? 'is-sold-out' : ''}" data-id="${product.id}" data-category="${product.category}">
      <div class="product-image" onclick="window.location.href='${productUrl}'">
        <img src="${product.image}" alt="${product.name}" loading="lazy">
        ${badgeHTML}
        ${sold ? stockOverlay() : ''}
      </div>
      <div class="product-info">
        <h4><a href="${productUrl}">${product.name}</a></h4>
        <div class="product-price">${priceHTML}</div>
        <a class="buy-now-btn" href="${productUrl}">
          <i class="fas fa-eye"></i> বিস্তারিত দেখুন
        </a>
      </div>
    </div>
  `;
}

// Ribbon drawn over the image of a sold-out product.
function stockOverlay() {
  return '<div class="stock-overlay"><span>স্টক নেই</span></div>';
}

function renderSpecialOffers() {
  const slider = document.getElementById('specialOfferSlider');
  if (!slider) return;
  const featured = products.filter(p => p.featured);
  slider.innerHTML = featured.map(p => createOfferCard(p)).join('');
  initProductSlider();
}

// ============ Render Best Sellers ============
function renderBestSellers() {
  const grid = document.getElementById('bestSellersGrid');
  if (!grid) return;
  const best = products.filter(p => p.bestSeller);
  grid.innerHTML = best.map(p => createProductCard(p)).join('');
}

// ============ Render All Products ============
function renderAllProducts(filter = 'all') {
  const grid = document.getElementById('allProductsGrid');
  if (!grid) return;
  const filtered = filter === 'all' ? products : products.filter(p => p.category === filter);
  if (filtered.length === 0) {
    grid.innerHTML = `<div style="grid-column:1/-1;text-align:center;padding:50px;color:#999;"><i class="fas fa-search" style="font-size:2rem;margin-bottom:12px;display:block;opacity:0.4;"></i><p>এই ক্যাটাগরিতে কোনো প্রোডাক্ট পাওয়া যায়নি।</p></div>`;
    return;
  }
  grid.innerHTML = filtered.map(p => createProductCard(p)).join('');
}

// ============ Create Product Card ============
function createProductCard(product) {
  const badgeHTML = product.badge ? `
    <div class="product-badges">
      <span class="badge badge-${product.badge}">${product.badge === 'sale' ? 'অফার!' : product.badge === 'hot' ? 'হট' : 'নতুন'}</span>
    </div>
  ` : '';

  const priceHTML = product.originalPrice ? `
    <span class="original-price">৳${product.originalPrice.toLocaleString('bn-BD')}</span>
    <span class="current-price">৳${product.price.toLocaleString('bn-BD')}</span>
  ` : `<span class="current-price">৳${product.price.toLocaleString('bn-BD')}</span>`;

  const productUrl = `product.html?id=${product.id}`;
  const sold = product.inStock === false;

  return `
    <div class="product-card ${sold ? 'is-sold-out' : ''}" data-id="${product.id}" data-category="${product.category}">
      <div class="product-image" onclick="window.location.href='${productUrl}'">
        <img src="${product.image}" alt="${product.name}" loading="lazy">
        ${badgeHTML}
        ${sold ? stockOverlay() : ''}
      </div>
      <div class="product-info">
        <h4><a href="${productUrl}">${product.name}</a></h4>
        <div class="product-price">${priceHTML}</div>
        <a class="buy-now-btn" href="${productUrl}">
          ${sold ? '<i class="fas fa-eye"></i> বিস্তারিত দেখুন' : '<i class="fas fa-bolt"></i> এখনই কিনুন'}
        </a>
      </div>
    </div>
  `;
}

// ============ Filter by Category ============
function filterByCategory(categoryId) {
  document.querySelectorAll('.category-card').forEach(card => {
    card.classList.toggle('active', card.dataset.category === categoryId);
  });
  const section = document.getElementById('all-products');
  if (section) section.scrollIntoView({ behavior: 'smooth', block: 'start' });
  setTimeout(() => renderAllProducts(categoryId), 300);
}

// ============ Product Slider ============
function initProductSlider() {
  const container = document.querySelector('.product-slider-container');
  if (!container) return;
  const slider = container.querySelector('.product-slider');
  const prevBtn = container.querySelector('.slider-prev');
  const nextBtn = container.querySelector('.slider-next');
  if (!slider || !prevBtn || !nextBtn) return;

  let scrollPos = 0;
  const cardWidth = 260;

  prevBtn.addEventListener('click', () => {
    scrollPos = Math.max(scrollPos - cardWidth, 0);
    slider.style.transform = `translateX(-${scrollPos}px)`;
  });
  nextBtn.addEventListener('click', () => {
    const maxScroll = slider.scrollWidth - container.offsetWidth;
    scrollPos = Math.min(scrollPos + cardWidth, maxScroll);
    slider.style.transform = `translateX(-${scrollPos}px)`;
  });

  let isDragging = false, startX = 0, startScroll = 0;
  slider.addEventListener('mousedown', (e) => { isDragging = true; startX = e.pageX; startScroll = scrollPos; slider.style.cursor = 'grabbing'; });
  document.addEventListener('mousemove', (e) => {
    if (!isDragging) return;
    const diff = startX - e.pageX;
    const maxScroll = slider.scrollWidth - container.offsetWidth;
    scrollPos = Math.max(0, Math.min(startScroll + diff, maxScroll));
    slider.style.transform = `translateX(-${scrollPos}px)`;
  });
  document.addEventListener('mouseup', () => { isDragging = false; slider.style.cursor = 'grab'; });
}

// ============ Render Features ============
function renderFeatures() {
  const grid = document.getElementById('featuresGrid');
  if (!grid) return;
  const features = [
    { icon: "fas fa-bolt", title: "দ্রুত ডেলিভারি", desc: "কেনার পরে ১-১০ মিনিটের মধ্যে আপনার প্রোডাক্ট ডেলিভারি পাবেন।" },
    { icon: "fas fa-headset", title: "২৪/৭ সাপোর্ট", desc: "আমাদের সাপোর্ট টিম সারাক্ষণ আপনার পাশে আছে।" },
    { icon: "fas fa-shield-alt", title: "নিরাপদ পেমেন্ট", desc: "EPS পেমেন্ট গেটওয়ে দিয়ে নিরাপদে অনলাইনে পেমেন্ট করুন। পেমেন্ট নিজে থেকেই কনফার্ম হবে।" },
    { icon: "fas fa-undo", title: "মানি-ব্যাক গ্যারান্টি", desc: "সন্তুষ্ট নন? কেনার ২৪ ঘণ্টার মধ্যে পুরো টাকা ফেরত।" }
  ];
  grid.innerHTML = features.map(f => `
    <div class="feature-card">
      <div class="feature-icon"><i class="${f.icon}"></i></div>
      <h3>${f.title}</h3>
      <p>${f.desc}</p>
    </div>
  `).join('');
}

// ============ Customer Reviews ============
async function renderCustomerReviews() {
  const gallery = document.getElementById('reviewsGallery');
  if (!gallery) return;
  try {
    const res = await fetch('/api/customer-screenshots');
    const screenshots = await res.json();
    if (screenshots.length === 0) {
      document.getElementById('customer-reviews').style.display = 'none';
      return;
    }
    const cards = screenshots.map(s => `
      <div class="review-card" onclick="openReviewImage('${s.image_url}')">
        <img src="${s.image_url}" alt="${s.caption || 'কাস্টমার রিভিউ'}" loading="lazy">
        ${s.caption ? `<p class="review-caption">${s.caption}</p>` : ''}
      </div>
    `).join('');
    // Duplicate cards for seamless infinite scroll
    gallery.innerHTML = `<div class="reviews-track">${cards}${cards}</div>`;
  } catch(e) {
    document.getElementById('customer-reviews').style.display = 'none';
  }
}

// Lightbox for review images
function openReviewImage(src) {
  const overlay = document.createElement('div');
  overlay.className = 'review-lightbox';
  overlay.innerHTML = `
    <div class="review-lightbox-inner" onclick="event.stopPropagation()">
      <img src="${src}" alt="Review">
      <button class="review-lb-close" onclick="this.closest('.review-lightbox').remove(); document.body.style.overflow='';">
        <i class="fas fa-times"></i>
      </button>
    </div>
  `;
  overlay.addEventListener('click', () => { overlay.remove(); document.body.style.overflow = ''; });
  document.body.appendChild(overlay);
  document.body.style.overflow = 'hidden';
}

// ============ Search ============
function initSearch() {
  const input = document.getElementById('searchInput');
  const results = document.getElementById('searchResults');
  if (!input || !results) return;

  input.addEventListener('input', () => {
    const query = input.value.trim().toLowerCase();
    if (query.length < 2) { results.classList.remove('active'); return; }

    const filtered = products.filter(p =>
      p.name.toLowerCase().includes(query) || p.category.toLowerCase().includes(query)
    );

    if (filtered.length > 0) {
      results.innerHTML = filtered.slice(0, 6).map(p => `
        <div class="search-result-item" onclick="window.location.href='product.html?id=${p.id}'">
          <img src="${p.image}" alt="${p.name}">
          <div class="sr-info">
            <h4>${p.name}</h4>
            <p>৳${p.price.toLocaleString('bn-BD')}${
              p.inStock === false ? ' <span class="sr-out">স্টক নেই</span>' : ''
            }</p>
          </div>
        </div>
      `).join('');
    } else {
      results.innerHTML = `<div class="search-no-results">"${query}" এর জন্য কোনো প্রোডাক্ট পাওয়া যায়নি</div>`;
    }
    results.classList.add('active');
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.search-bar')) results.classList.remove('active');
  });
}

// ============ Cart System ============
function initCart() {
  const cartBtn = document.getElementById('cartBtn');
  const cartOverlay = document.getElementById('cartOverlay');
  const cartClose = document.getElementById('cartClose');
  if (cartBtn) cartBtn.addEventListener('click', openCart);
  if (cartOverlay) cartOverlay.addEventListener('click', closeCart);
  if (cartClose) cartClose.addEventListener('click', closeCart);
}

function openCart() {
  document.getElementById('cartOverlay').classList.add('active');
  document.getElementById('cartSidebar').classList.add('active');
  document.body.style.overflow = 'hidden';
  renderCartItems();
}

function closeCart() {
  document.getElementById('cartOverlay').classList.remove('active');
  document.getElementById('cartSidebar').classList.remove('active');
  document.body.style.overflow = '';
}

// A cart line is identified by product + plan, so two plans of the same
// product stay separate lines.
function cartKey(id, planId) {
  return `${id}|${planId ?? 'base'}`;
}

// Adds a product to the cart. `plan` is a plan object from the product page
// ({id, label, price}); omit it for products with no plans.
function addToCart(productId, plan = null) {
  const product = products.find(p => p.id === productId);
  if (!product) return;

  if (product.inStock === false) {
    showToast(`${product.name} এর স্টক নেই`, 'error');
    return;
  }

  const planId = plan?.id ?? null;
  const key = cartKey(productId, planId);
  const existing = cart.find(item => cartKey(item.id, item.planId) === key);

  if (existing) {
    existing.qty += 1;
  } else {
    cart.push({
      id: productId,
      qty: 1,
      planId,
      label: plan?.label ?? null,
      price: plan ? plan.price : product.price
    });
  }

  saveCart();
  updateCartUI();
  showToast(`${product.name} কার্টে যোগ হয়েছে!`, 'success');
  // Meta Pixel - AddToCart event
  if (typeof fbq === 'function') {
    fbq('track', 'AddToCart', { content_name: product.name, content_ids: [product.id], content_type: 'product', value: plan ? plan.price : product.price, currency: 'BDT' });
  }
  const badge = document.querySelector('.cart-badge');
  if (badge) { badge.style.animation = 'pulse 0.3s ease'; setTimeout(() => badge.style.animation = '', 300); }
}

function removeFromCart(key) {
  cart = cart.filter(item => cartKey(item.id, item.planId) !== key);
  saveCart(); updateCartUI(); renderCartItems();
}

function updateQty(key, delta) {
  const item = cart.find(i => cartKey(i.id, i.planId) === key);
  if (!item) return;
  item.qty += delta;
  if (item.qty <= 0) { removeFromCart(key); return; }
  saveCart(); updateCartUI(); renderCartItems();
}

function saveCart() { localStorage.setItem('pixelsub_cart', JSON.stringify(cart)); }

function updateCartUI() {
  const badge = document.querySelector('.cart-badge');
  const totalItems = cart.reduce((sum, item) => sum + item.qty, 0);
  if (badge) { badge.textContent = totalItems; badge.classList.toggle('show', totalItems > 0); }
}

function renderCartItems() {
  const container = document.getElementById('cartItems');
  const subtotalEl = document.getElementById('cartSubtotal');
  if (!container) return;
  if (cart.length === 0) {
    container.innerHTML = `<div class="cart-empty"><i class="fas fa-shopping-cart"></i><p>আপনার কার্ট খালি</p></div>`;
    if (subtotalEl) subtotalEl.textContent = '৳0';
    return;
  }
  let subtotal = 0;
  container.innerHTML = cart.map(item => {
    const product = products.find(p => p.id === item.id);
    if (!product) return '';

    const unitPrice = item.price ?? product.price;
    subtotal += unitPrice * item.qty;

    const key = cartKey(item.id, item.planId);
    const variant = item.label ? `<div class="cart-item-variant">${item.label}</div>` : '';

    return `
      <div class="cart-item">
        <div class="cart-item-image"><img src="${product.image}" alt="${product.name}"></div>
        <div class="cart-item-info">
          <h4>${product.name}</h4>
          ${variant}
          <div class="cart-item-price">৳${unitPrice.toLocaleString('bn-BD')}</div>
          <div class="cart-item-controls">
            <button class="qty-btn" onclick="updateQty('${key}', -1)"><i class="fas fa-minus"></i></button>
            <span class="cart-item-qty">${item.qty}</span>
            <button class="qty-btn" onclick="updateQty('${key}', 1)"><i class="fas fa-plus"></i></button>
          </div>
        </div>
        <button class="cart-item-remove" onclick="removeFromCart('${key}')"><i class="fas fa-trash-alt"></i></button>
      </div>
    `;
  }).join('');
  if (subtotalEl) subtotalEl.textContent = `৳${subtotal.toLocaleString('bn-BD')}`;
}

// ============ Scroll Effects ============
function initScrollEffects() {
  const header = document.querySelector('.header');
  const scrollTopBtn = document.getElementById('scrollTop');
  let lastScroll = 0;
  window.addEventListener('scroll', () => {
    const currentScroll = window.pageYOffset;
    if (currentScroll > 100) {
      header.classList.add('scrolled');
      if (currentScroll > lastScroll && currentScroll > 200) header.classList.add('hidden');
      else header.classList.remove('hidden');
    } else { header.classList.remove('scrolled'); header.classList.remove('hidden'); }
    if (scrollTopBtn) scrollTopBtn.classList.toggle('visible', currentScroll > 400);
    lastScroll = currentScroll;
  });
  if (scrollTopBtn) scrollTopBtn.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
}

// ============ Mobile Navigation ============
function initMobileNav() {
  const toggle = document.getElementById('menuToggle');
  const overlay = document.getElementById('mobileNavOverlay');
  const nav = document.getElementById('mobileNav');
  const close = document.getElementById('mobileNavClose');
  function closeNav() { overlay.classList.remove('active'); nav.classList.remove('active'); document.body.style.overflow = ''; }
  if (toggle) toggle.addEventListener('click', () => { overlay.classList.add('active'); nav.classList.add('active'); document.body.style.overflow = 'hidden'; });
  if (overlay) overlay.addEventListener('click', closeNav);
  if (close) close.addEventListener('click', closeNav);
  nav?.querySelectorAll('a').forEach(link => link.addEventListener('click', closeNav));
}

// ============ Toast Notifications ============
function showToast(message, type = 'success') {
  const container = document.getElementById('toastContainer');
  if (!container) return;
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.innerHTML = `<i class="fas ${type === 'success' ? 'fa-check-circle' : 'fa-exclamation-circle'}"></i><span>${message}</span>`;
  container.appendChild(toast);
  setTimeout(() => toast.remove(), 3000);
}

// ============ Checkout ============
function goToCheckout() {
  if (cart.length === 0) { showToast('আপনার কার্ট খালি!', 'error'); return; }
  closeCart();
  window.location.href = 'checkout.html';
}

// ============ Buy Now (Direct Checkout) ============
function priceFor(basePrice, plan, type) {
  const planMult = pricing.plans[plan] ?? 1;
  const typeMult = pricing.types[type] ?? 1;
  return Math.round(basePrice * planMult * typeMult);
}

// Replaces the cart with a single item and goes straight to checkout.
// `plan` is a plan object from the product page, or null for base pricing.
function buyNow(productId, plan = null) {
  const product = products.find(p => p.id === productId);
  if (!product) return;

  if (product.inStock === false) {
    showToast(`${product.name} এর স্টক নেই`, 'error');
    return;
  }

  cart = [{
    id: productId,
    qty: 1,
    planId: plan?.id ?? null,
    label: plan?.label ?? null,
    price: plan ? plan.price : product.price
  }];
  saveCart();
  window.location.href = 'checkout.html';
}
