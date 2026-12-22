// ===== Admin Panel JavaScript =====

let allProducts = [];
let allOrders = [];

// Escape untrusted text before putting it in innerHTML. Order fields come
// straight from customers, so they must never be treated as markup.
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

// ===== Init =====
document.addEventListener('DOMContentLoaded', () => {
  checkAuth();
  initLogin();
  initNavigation();
  initSidebar();
  initProductForm();
  initSettingsForm();
  initIntegrationForm();
});

// ===== Auth =====
async function checkAuth() {
  try {
    const res = await fetch('/api/auth-check');
    const data = await res.json();
    if (data.authenticated) {
      showAdmin();
    }
  } catch (e) { /* not logged in */ }
}

function initLogin() {
  document.getElementById('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const key = document.getElementById('loginKey').value;
    const errorEl = document.getElementById('loginError');
    errorEl.textContent = '';

    try {
      const res = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key })
      });

      if (res.ok) {
        document.getElementById('loginKey').value = '';
        showAdmin();
      } else if (res.status === 401) {
        errorEl.textContent = 'Invalid admin key';
      } else {
        // e.g. 503 when the database is not configured, 429 when rate limited —
        // show the real reason instead of blaming the password.
        const data = await res.json().catch(() => ({}));
        errorEl.textContent = data.error || `Login failed (error ${res.status})`;
      }
    } catch (e) {
      errorEl.textContent = 'Server error. Please try again.';
    }
  });
}

async function logout() {
  await fetch('/api/logout');
  document.getElementById('adminApp').style.display = 'none';
  document.getElementById('loginScreen').style.display = 'flex';
  document.getElementById('loginKey').value = '';
}

function showAdmin() {
  document.getElementById('loginScreen').style.display = 'none';
  document.getElementById('adminApp').style.display = 'flex';
  loadDashboard();
}

// ===== Navigation =====
function initNavigation() {
  document.querySelectorAll('.nav-item[data-page]').forEach(item => {
    item.addEventListener('click', (e) => {
      e.preventDefault();
      navigateTo(item.dataset.page);
    });
  });
}

// `resetForm` is false when arriving from editProduct(), which has already
// filled the form — resetting here would wipe the id and save a new product.
function navigateTo(page, { resetForm = true } = {}) {
  // Update nav
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
  const navItem = document.querySelector(`.nav-item[data-page="${page}"]`);
  if (navItem) navItem.classList.add('active');

  // Update pages
  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  const pageEl = document.getElementById(`page-${page}`);
  if (pageEl) pageEl.classList.add('active');

  // Update title
  const titles = {
    'dashboard': 'Dashboard',
    'products': 'Products',
    'orders': 'Orders',
    'customers': 'Customers',
    'guests': 'Guest Customers',
    'add-product': 'Add Product',
    'supplier': 'Supplier',
    'banners': 'Banners',
    'reviews': 'Reviews',
    'settings': 'Settings'
  };
  document.getElementById('pageTitle').textContent = titles[page] || 'Dashboard';

  // Load page data
  if (page === 'dashboard') loadDashboard();
  if (page === 'products') loadProducts();
  if (page === 'orders') loadOrders();
  if (page === 'settings') { loadSettings(); loadIntegration(); loadAccSyncKey(); loadTgStatus(); }
  if (page === 'banners') loadBanners();
  if (page === 'reviews') loadReviewScreenshots();
  if (page === 'add-product' && resetForm) resetProductForm();
  if (page === 'supplier') loadSupplierProducts();
  if (page === 'customers') loadCustomers();
  if (page === 'guests') loadGuests();

  // Close mobile sidebar
  document.getElementById('sidebar').classList.remove('active');
}

// ===== Sidebar Mobile =====
function initSidebar() {
  document.getElementById('sidebarToggle').addEventListener('click', () => {
    document.getElementById('sidebar').classList.toggle('active');
  });
  document.getElementById('sidebarClose').addEventListener('click', () => {
    document.getElementById('sidebar').classList.remove('active');
  });
}

// ===== Dashboard =====
async function loadDashboard() {
  try {
    const res = await fetch('/api/products');
    allProducts = await res.json();

    document.getElementById('statProducts').textContent = allProducts.length;
    const cats = new Set(allProducts.map(p => p.category));
    document.getElementById('statCategories').textContent = cats.size;
    document.getElementById('statFeatured').textContent = allProducts.filter(p => p.featured).length;
    document.getElementById('statBestSellers').textContent = allProducts.filter(p => p.bestSeller).length;

    const outOfStock = allProducts.filter(p => p.inStock === false).length;
    document.getElementById('statInStock').textContent = allProducts.length - outOfStock;
    document.getElementById('statOutStock').textContent = outOfStock;
  } catch (e) {
    showToast('Failed to load dashboard', 'error');
  }
  loadSalesStats();
}

const taka = n => '৳' + Math.round(Number(n) || 0).toLocaleString();

async function loadSalesStats() {
  const tbody = document.getElementById('salesTableBody');
  try {
    const res = await fetch('/api/stats/sales');
    if (!res.ok) throw new Error();
    const { totals, products } = await res.json();

    document.getElementById('statSalesOrders').textContent = totals.orders;
    document.getElementById('statRevenue').textContent = taka(totals.revenue);
    document.getElementById('statCost').textContent = taka(totals.cost);
    const profitEl = document.getElementById('statProfit');
    profitEl.textContent = taka(totals.profit);
    profitEl.style.color = totals.profit < 0 ? '#d13b3b' : '';

    const note = document.getElementById('salesMissingCost');
    if (totals.missingCost > 0) {
      note.textContent = `⚠️ ${totals.missingCost}টা বিক্রির cost দেওয়া ছিল না, তাই সেগুলো profit হিসাবে ধরা হয়নি। Product edit করে plan-এ Cost বসান।`;
      note.style.display = '';
    } else {
      note.style.display = 'none';
    }

    if (!products.length) {
      tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;padding:20px;color:#999;">এখনো কোনো paid order নেই</td></tr>';
      return;
    }
    tbody.innerHTML = products.map(p => `
      <tr>
        <td><strong>${esc(p.name)}</strong></td>
        <td>${p.units}</td>
        <td>${taka(p.revenue)}</td>
        <td>${taka(p.cost)}${p.missingCost ? ` <span title="${p.missingCost}টার cost নেই" style="color:#b26a00;">⚠️</span>` : ''}</td>
        <td><strong style="color:${p.profit < 0 ? '#d13b3b' : '#12a37f'};">${taka(p.profit)}</strong></td>
      </tr>`).join('');
  } catch (e) {
    tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;padding:20px;color:#d13b3b;">Sales stats লোড হয়নি</td></tr>';
  }
}

// ===== Products Table =====
async function loadProducts() {
  try {
    const res = await fetch('/api/products');
    allProducts = await res.json();
    renderProductsTable();
  } catch (e) {
    showToast('Failed to load products', 'error');
  }
}

function renderProductsTable() {
  const tbody = document.getElementById('productsTableBody');
  if (!allProducts.length) {
    tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;padding:30px;color:#999;">No products found</td></tr>';
    return;
  }

  tbody.innerHTML = allProducts.map(p => {
    const badgeHTML = p.badge
      ? `<span class="table-badge ${p.badge}">${p.badge}</span>`
      : '<span style="color:#ccc;">—</span>';

    return `
      <tr>
        <td><img src="${esc(p.image)}" alt="${esc(p.name)}" onerror="this.src='https://via.placeholder.com/44'"></td>
        <td><strong>${esc(p.name)}</strong>${p.showFirst ? ' <span class="pin-tag"><i class="fas fa-thumbtack"></i> first</span>' : ''}${p.active === false ? ' <span class="hidden-tag" title="Unticked on the Supplier page — not shown in the store"><i class="fas fa-eye-slash"></i> Hidden</span>' : ''}</td>
        <td>${esc(p.category)}</td>
        <td><strong style="color:#1560f0;">৳${p.price.toLocaleString()}</strong>${p.originalPrice ? `<br><s style="color:#999;font-size:0.75rem;">৳${p.originalPrice.toLocaleString()}</s>` : ''}</td>
        <td>${badgeHTML}</td>
        <td>${'supplierStock' in p
          ? botStockBadge(p.supplierStock)
          : `<button class="stock-toggle ${p.inStock === false ? 'out' : 'in'}"
                  onclick="toggleStock(${p.id})"
                  title="Click to switch">
            ${p.inStock === false ? 'Stock Out' : 'In Stock'}
          </button>`}
        </td>
        <td>${p.featured ? '<i class="fas fa-star" style="color:#f39c12;"></i>' : '—'}</td>
        <td>
          <div class="table-actions">
            <button class="table-btn edit" onclick="editProduct(${p.id})" title="Edit"><i class="fas fa-pen"></i></button>
            <button class="table-btn delete" onclick="deleteProduct(${p.id})" title="Delete"><i class="fas fa-trash"></i></button>
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

// ===== Repeatable rows: plans, FAQs, reviews =====
// Each section is a list of rows read straight from the DOM on save, so there
// is no separate state to keep in sync.

function addPlanRow(plan = {}) {
  const row = document.createElement('div');
  row.className = 'repeat-row plan-row';
  row.innerHTML = `
    <input type="text" class="plan-validity" placeholder="1 Month *" value="${esc(plan.validity)}">
    <input type="text" class="plan-package" placeholder="Shared" value="${esc(plan.packageType)}">
    <input type="text" class="plan-sublabel" placeholder="30 days access" value="${esc(plan.sublabel)}">
    <input type="number" class="plan-price" placeholder="Price" min="0" step="1" value="${plan.price ?? ''}">
    <input type="number" class="plan-cost" placeholder="Cost" title="আপনার খরচ (শুধু admin দেখে)" min="0" step="any" value="${plan.cost ?? ''}">
    <select class="plan-delivery" title="Who delivers this plan">
      <option value="auto"${plan.delivery === 'manual' ? '' : ' selected'}>🤖 Auto</option>
      <option value="manual"${plan.delivery === 'manual' ? ' selected' : ''}>✋ Manual</option>
    </select>
    <button type="button" class="repeat-remove" title="Remove"><i class="fas fa-trash"></i></button>
    <div class="plan-extra">
      <label><span>Bot product key</span>
        <input type="text" class="plan-botkey" placeholder="খালি = প্রোডাক্টের key" value="${esc(plan.botProductKey)}"
               title="এই প্ল্যান বটের অন্য প্রোডাক্ট হলে তার ID দিন (যেমন CapCut-এর আলাদা প্ল্যান)। খালি রাখলে উপরের প্রোডাক্টের Bot product key ব্যবহার হবে।">
        ${'supplierStock' in plan ? `<small>${plan.supplierStock === null ? 'স্টক: Unlimited' : `স্টক: ${plan.supplierStock}টি`}</small>` : ''}
      </label>
      <label><span>Plan description</span>
        <textarea class="plan-description" placeholder="এই প্ল্যান সিলেক্ট করলে প্রোডাক্ট পেজে এই বিবরণ দেখাবে। খালি রাখলে প্রোডাক্টের বিবরণ দেখাবে।">${esc(plan.description)}</textarea>
      </label>
    </div>
  `;
  row.querySelector('.repeat-remove').addEventListener('click', () => {
    row.remove();
    refreshEmptyStates();
  });
  document.getElementById('planRows').appendChild(row);
  refreshEmptyStates();
}

function addFaqRow(faq = {}) {
  const row = document.createElement('div');
  row.className = 'repeat-row faq-row';
  row.innerHTML = `
    <div class="repeat-stack">
      <input type="text" class="faq-question" placeholder="Question" value="${esc(faq.question)}">
      <textarea class="faq-answer" placeholder="Answer">${esc(faq.answer)}</textarea>
    </div>
    <button type="button" class="repeat-remove" title="Remove"><i class="fas fa-trash"></i></button>
  `;
  row.querySelector('.repeat-remove').addEventListener('click', () => {
    row.remove();
    refreshEmptyStates();
  });
  document.getElementById('faqRows').appendChild(row);
  refreshEmptyStates();
}

function addReviewRow(review = {}) {
  const rating = review.rating ?? 5;
  const row = document.createElement('div');
  row.className = 'repeat-row review-row';
  row.innerHTML = `
    <div class="repeat-stack">
      <div class="repeat-inline">
        <input type="text" class="review-author" placeholder="Reviewer name" value="${esc(review.author)}">
        <select class="review-rating">
          ${[5, 4, 3, 2, 1].map(n =>
            `<option value="${n}" ${n === rating ? 'selected' : ''}>${'★'.repeat(n)} ${n}</option>`
          ).join('')}
        </select>
      </div>
      <textarea class="review-body" placeholder="Review text">${esc(review.body)}</textarea>
    </div>
    <button type="button" class="repeat-remove" title="Remove"><i class="fas fa-trash"></i></button>
  `;
  row.querySelector('.repeat-remove').addEventListener('click', () => {
    row.remove();
    refreshEmptyStates();
  });
  document.getElementById('reviewRows').appendChild(row);
  refreshEmptyStates();
}

function refreshEmptyStates() {
  const sections = [
    ['planRows', 'No plans — the product sells at its single price above.'],
    ['faqRows', 'No questions added.'],
    ['reviewRows', 'No reviews added.']
  ];
  for (const [id, message] of sections) {
    const box = document.getElementById(id);
    if (!box) continue;
    const existing = box.querySelector('.repeat-empty');
    const hasRows = box.querySelector('.repeat-row');
    if (hasRows && existing) existing.remove();
    if (!hasRows && !existing) {
      const p = document.createElement('p');
      p.className = 'repeat-empty';
      p.textContent = message;
      box.appendChild(p);
    }
  }
}

function clearRepeatRows() {
  ['planRows', 'faqRows', 'reviewRows'].forEach(id => {
    const box = document.getElementById(id);
    if (box) box.innerHTML = '';
  });
  refreshEmptyStates();
}

// ===== Banners =====
async function loadBanners() {
  const box = document.getElementById('bannerRows');
  box.innerHTML = '';
  try {
    const res = await fetch('/api/banners');
    if (res.ok) {
      const banners = await res.json();
      banners.forEach(addBannerRow);
    }
  } catch (e) {
    showToast('Failed to load banners', 'error');
  }
  refreshBannerEmpty();
}

function addBannerRow(banner = {}) {
  const row = document.createElement('div');
  row.className = 'repeat-row banner-row';
  row.innerHTML = `
    <div class="banner-thumb">
      <img class="banner-preview" src="${esc(banner.image)}"
           style="${banner.image ? '' : 'display:none;'}" alt="">
      <span class="banner-thumb-empty" style="${banner.image ? 'display:none;' : ''}">
        <i class="fas fa-image"></i>
      </span>
    </div>
    <div class="repeat-stack">
      <div class="image-upload-wrap">
        <input type="file" class="banner-file" accept="image/*">
        <div class="image-upload-label"><i class="fas fa-cloud-upload-alt"></i> Upload Image</div>
      </div>
      <input type="text" class="banner-image" placeholder="Or paste an image URL" value="${esc(banner.image)}">
      <input type="text" class="banner-link" placeholder="Link on click (optional)" value="${esc(banner.link)}">
      <input type="text" class="banner-alt" placeholder="Describe the image (for accessibility)" value="${esc(banner.altText)}">
    </div>
    <div class="banner-actions">
      <button type="button" class="repeat-remove banner-up" title="Move up"><i class="fas fa-arrow-up"></i></button>
      <button type="button" class="repeat-remove banner-down" title="Move down"><i class="fas fa-arrow-down"></i></button>
      <button type="button" class="repeat-remove" title="Remove"><i class="fas fa-trash"></i></button>
    </div>
  `;

  const urlInput = row.querySelector('.banner-image');
  const preview = row.querySelector('.banner-preview');
  const placeholder = row.querySelector('.banner-thumb-empty');

  function showPreview(url) {
    if (url) {
      preview.src = url;
      preview.style.display = 'block';
      placeholder.style.display = 'none';
    } else {
      preview.removeAttribute('src');
      preview.style.display = 'none';
      placeholder.style.display = '';
    }
  }

  urlInput.addEventListener('input', () => showPreview(urlInput.value.trim()));

  row.querySelector('.banner-file').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const formData = new FormData();
    formData.append('image', file);
    try {
      const res = await fetch('/api/upload', { method: 'POST', body: formData });
      const data = await res.json();
      if (res.ok && data.url) {
        urlInput.value = data.url;
        showPreview(data.url);
        showToast('Image uploaded — save banners to apply', 'success');
      } else {
        showToast(data.error || 'Upload failed', 'error');
      }
    } catch (err) {
      showToast('Upload failed', 'error');
    }
  });

  row.querySelector('.banner-up').addEventListener('click', () => {
    const prev = row.previousElementSibling;
    if (prev?.classList.contains('banner-row')) prev.before(row);
  });
  row.querySelector('.banner-down').addEventListener('click', () => {
    const next = row.nextElementSibling;
    if (next?.classList.contains('banner-row')) next.after(row);
  });
  row.querySelector('.banner-actions .repeat-remove:last-child').addEventListener('click', () => {
    row.remove();
    refreshBannerEmpty();
  });

  document.getElementById('bannerRows').appendChild(row);
  refreshBannerEmpty();
}

function refreshBannerEmpty() {
  const box = document.getElementById('bannerRows');
  if (!box) return;
  const existing = box.querySelector('.repeat-empty');
  const hasRows = box.querySelector('.banner-row');
  if (hasRows && existing) existing.remove();
  if (!hasRows && !existing) {
    const p = document.createElement('p');
    p.className = 'repeat-empty';
    p.textContent = 'No banners — the homepage shows its default slides.';
    box.appendChild(p);
  }
}

async function saveBanners() {
  const banners = [...document.querySelectorAll('#bannerRows .banner-row')].map(row => ({
    image: row.querySelector('.banner-image').value.trim(),
    link: row.querySelector('.banner-link').value.trim(),
    altText: row.querySelector('.banner-alt').value.trim()
  }));

  const incomplete = banners.filter(b => !b.image).length;
  if (incomplete) {
    showToast(`${incomplete} banner${incomplete === 1 ? '' : 's'} have no image and will be skipped`, 'error');
  }

  try {
    const res = await fetch('/api/banners', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ banners })
    });
    if (res.ok) {
      showToast('Banners saved!', 'success');
      loadBanners();
    } else if (res.status === 401) {
      showToast('Session expired — log in again', 'error');
    } else {
      const data = await res.json().catch(() => ({}));
      showToast(data.error || 'Failed to save banners', 'error');
    }
  } catch (e) {
    showToast('Server error', 'error');
  }
}

function collectPlans() {
  return [...document.querySelectorAll('#planRows .plan-row')].map(row => ({
    validity: row.querySelector('.plan-validity').value.trim(),
    packageType: row.querySelector('.plan-package').value.trim(),
    sublabel: row.querySelector('.plan-sublabel').value.trim(),
    price: row.querySelector('.plan-price').value,
    originalPrice: null,
    cost: row.querySelector('.plan-cost').value || null,
    delivery: row.querySelector('.plan-delivery').value,
    botProductKey: row.querySelector('.plan-botkey').value.trim(),
    description: row.querySelector('.plan-description').value.trim()
  })).filter(p => p.validity);
}

function collectFaqs() {
  return [...document.querySelectorAll('#faqRows .faq-row')].map(row => ({
    question: row.querySelector('.faq-question').value.trim(),
    answer: row.querySelector('.faq-answer').value.trim()
  })).filter(f => f.question);
}

function collectReviews() {
  return [...document.querySelectorAll('#reviewRows .review-row')].map(row => ({
    author: row.querySelector('.review-author').value.trim(),
    rating: parseInt(row.querySelector('.review-rating').value, 10),
    body: row.querySelector('.review-body').value.trim()
  })).filter(r => r.author);
}

// Stock of a supplier-linked product, read-only: it comes from the bot.
function botStockBadge(stock) {
  const title = 'Live stock from the supplier bot — updates every minute';
  if (stock === null) return `<span class="bot-stock unl" title="${title}"><i class="fas fa-robot"></i> Unlimited</span>`;
  if (stock <= 0) return `<span class="bot-stock out" title="${title}"><i class="fas fa-robot"></i> Stock Out</span>`;
  return `<span class="bot-stock in" title="${title}"><i class="fas fa-robot"></i> ${stock} in stock</span>`;
}

// Flips a product's stock state straight from the table, so marking something
// sold out does not mean opening the edit form.
async function toggleStock(id) {
  const product = allProducts.find(p => p.id === id);
  if (!product) return;
  if ('supplierStock' in product) { showToast('এই প্রোডাক্টের স্টক বট থেকে আসে', 'error'); return; }

  const next = product.inStock === false;

  try {
    const res = await fetch(`/api/products/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...product, inStock: next })
    });

    if (res.ok) {
      product.inStock = next;
      renderProductsTable();
      showToast(`${product.name} is now ${next ? 'in stock' : 'stock out'}`, 'success');
    } else if (res.status === 401) {
      showToast('Session expired — log in again', 'error');
    } else {
      showToast('Could not update stock', 'error');
    }
  } catch (e) {
    showToast('Server error', 'error');
  }
}

// ===== Logo background colour =====
const BG_SWATCHES = ['#ffffff', '#f1f5f9', '#e8efff', '#fef3c7', '#fde2e4', '#dcfce7', '#ede9fe', '#111827'];

// Fills the picker from a saved colour; empty/null = theme default (unticked).
function setImageBg(color) {
  const on = /^#[0-9a-f]{3,6}$/i.test(color || '');
  document.getElementById('pImageBgOn').checked = on;
  const input = document.getElementById('pImageBg');
  input.value = on ? (color.length === 4 ? '#' + [...color.slice(1)].map(c => c + c).join('') : color) : '#e8efff';
  input.disabled = !on;
  refreshImageBgPreview();
}

// Shows the chosen colour behind the image preview.
function refreshImageBgPreview() {
  const on = document.getElementById('pImageBgOn').checked;
  document.getElementById('pImagePreview').style.background = on ? document.getElementById('pImageBg').value : '';
}

function initImageBgPicker() {
  const box = document.getElementById('pImageBgOn');
  const input = document.getElementById('pImageBg');
  box.addEventListener('change', () => { input.disabled = !box.checked; refreshImageBgPreview(); });
  input.addEventListener('input', refreshImageBgPreview);
  const swatches = document.getElementById('pImageBgSwatches');
  swatches.innerHTML = BG_SWATCHES.map(c =>
    `<button type="button" class="bg-swatch" style="background:${c}" data-c="${c}" title="${c}"></button>`).join('');
  swatches.addEventListener('click', (e) => {
    const c = e.target.dataset && e.target.dataset.c;
    if (!c) return;
    box.checked = true; input.disabled = false; input.value = c;
    refreshImageBgPreview();
  });
}

// ===== Product Form =====
function initProductForm() {
  initImageBgPicker();
  // Lock/unlock "In stock" as the supplier ID changes.
  const refreshStockLock = () => {
    const id = parseInt(document.getElementById('editProductId').value, 10);
    setStockControl(allProducts.find(p => p.id === id) || null);
  };
  document.getElementById('pBotKey').addEventListener('input', refreshStockLock);

  document.getElementById('productForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const editId = document.getElementById('editProductId').value;

    const productData = {
      name: document.getElementById('pName').value,
      category: document.getElementById('pCategory').value,
      price: parseFloat(document.getElementById('pPrice').value),
      originalPrice: document.getElementById('pOriginalPrice').value || null,
      image: document.getElementById('pImage').value,
      badge: document.getElementById('pBadge').value || null,
      description: document.getElementById('pDescription').value,
      featured: document.getElementById('pFeatured').checked,
      bestSeller: document.getElementById('pBestSeller').checked,
      showFirst: document.getElementById('pShowFirst').checked,
      inStock: document.getElementById('pInStock').checked,
      botProductKey: document.getElementById('pBotKey').value.trim(),
      deviceSelect: document.getElementById('pDeviceSelect').checked,
      tutorialUrl: document.getElementById('pTutorialUrl').value.trim(),
      imageBg: document.getElementById('pImageBgOn').checked ? document.getElementById('pImageBg').value : ''
    };

    const plans = collectPlans();
    const invalidPlan = plans.find(p => !(Number(p.price) >= 0));
    if (invalidPlan) {
      showToast(`Plan "${invalidPlan.validity}" needs a price`, 'error');
      return;
    }

    try {
      let res;
      if (editId) {
        res = await fetch(`/api/products/${editId}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(productData)
        });
      } else {
        res = await fetch('/api/products', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(productData)
        });
      }

      if (!res.ok) {
        showToast(res.status === 401 ? 'Session expired — log in again' : 'Failed to save product', 'error');
        return;
      }

      // Plans, FAQs and reviews attach to the product, so they are saved after
      // it exists — a new product has no id until now.
      const saved = await res.json();
      const productId = editId || saved.id;
      // Per-product reviews are no longer edited here, so they are left as they are.
      const failed = await saveRelated(productId, plans, collectFaqs(), null);

      if (failed.length) {
        showToast(`Product saved, but ${failed.join(' and ')} failed`, 'error');
      } else {
        showToast(editId ? 'Product updated!' : 'Product added!', 'success');
      }

      resetProductForm();
      navigateTo('products');
    } catch (e) {
      showToast('Server error', 'error');
    }
  });
}

// Saves the related lists (reviews only when given). Returns the names of any that
// failed so the product save is not reported as fully successful when part of it did not land.
async function saveRelated(productId, plans, faqs, reviews) {
  const calls = [
    ['plans', `/api/products/${productId}/plans`, { plans }],
    ['FAQs', `/api/products/${productId}/faqs`, { faqs }],
    ...(Array.isArray(reviews) ? [['reviews', `/api/products/${productId}/reviews`, { reviews }]] : [])
  ];

  const failed = [];
  for (const [name, url, body] of calls) {
    try {
      const res = await fetch(url, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      if (!res.ok) failed.push(name);
    } catch (e) {
      failed.push(name);
    }
  }
  return failed;
}

async function editProduct(id) {
  const product = allProducts.find(p => p.id === id);
  if (!product) return;

  document.getElementById('editProductId').value = product.id;
  document.getElementById('pName').value = product.name;
  document.getElementById('pCategory').value = product.category;
  document.getElementById('pPrice').value = product.price;
  document.getElementById('pOriginalPrice').value = product.originalPrice || '';
  document.getElementById('pImage').value = product.image || '';
  document.getElementById('pBadge').value = product.badge || '';
  document.getElementById('pDescription').value = product.description || '';
  document.getElementById('pFeatured').checked = product.featured;
  document.getElementById('pBestSeller').checked = product.bestSeller;
  document.getElementById('pShowFirst').checked = product.showFirst === true;
  document.getElementById('pInStock').checked = product.inStock !== false;
  document.getElementById('pBotKey').value = product.botProductKey || '';
  document.getElementById('pDeviceSelect').checked = product.deviceSelect === true;
  document.getElementById('pTutorialUrl').value = product.tutorialUrl || '';
  setImageBg(product.imageBg);
  // After the supplier ID is filled, so the lock reads this product.
  setStockControl(product);

  document.getElementById('productFormTitle').textContent = 'Edit Product';
  document.getElementById('productFormBtn').innerHTML = '<i class="fas fa-save"></i> Update Product';

  // Show image preview
  if (product.image) {
    const preview = document.getElementById('pImagePreview');
    preview.src = product.image;
    preview.style.display = 'block';
  }

  navigateTo('add-product', { resetForm: false });
  document.getElementById('pageTitle').textContent = 'Edit Product';

  // The list endpoint omits plans/FAQs/reviews, so fetch the full record.
  clearRepeatRows();
  try {
    const res = await fetch(`/api/products/${id}`);
    if (res.ok) {
      const full = await res.json();
      (full.plans || []).forEach(addPlanRow);
      (full.faqs || []).forEach(addFaqRow);
      refreshEmptyStates();
    }
  } catch (e) {
    showToast('Could not load plans and FAQs', 'error');
  }
}

// The form's "In stock" box is locked for supplier-linked products, and it
// also locks while the form itself has a numeric supplier ID.
function setStockControl(product) {
  const box = document.getElementById('pInStock');
  const note = document.getElementById('pStockNote');
  const formLinked = /^\d+$/.test(document.getElementById('pBotKey').value.trim());
  const linked = (product && 'supplierStock' in product) || formLinked;
  box.disabled = linked;
  if (!note) return;
  if (linked) {
    const s = product && 'supplierStock' in product ? product.supplierStock : undefined;
    note.innerHTML = '<i class="fas fa-robot"></i> স্টক বট থেকে আসে — এখানে বদলানো যায় না।'
      + (s === undefined ? ' Save করলেই বটের স্টক বসে যাবে।' : s === null ? ' এখন: Unlimited' : ` এখন: ${s}টি`);
    note.style.display = 'block';
  } else {
    note.style.display = 'none';
  }
}

function resetProductForm() {
  document.getElementById('productForm').reset();
  // form.reset() restores the `checked` attribute, so In stock stays ticked for
  // a new product — but set it explicitly rather than relying on that.
  document.getElementById('pInStock').checked = true;
  setStockControl(null);
  setImageBg(null);
  document.getElementById('editProductId').value = '';
  document.getElementById('productFormTitle').textContent = 'Add New Product';
  document.getElementById('productFormBtn').innerHTML = '<i class="fas fa-save"></i> Save Product';
  document.getElementById('pImagePreview').style.display = 'none';
  clearRepeatRows();
}

// ===== Supplier (Reseller API) =====
// Lists the supplier's products. Selecting one opens the product page: a new
// product prefilled for Personal (bot) delivery, or the existing store product
// if it is already linked to that supplier ID.
let supplierProducts = [];

// The store product linked to a supplier ID, preferring one that is shown.
function linkedStoreProduct(supplierId) {
  const all = allProducts.filter(p => String(p.botProductKey || '').trim() === String(supplierId));
  return all.find(p => p.active !== false) || all[0] || planLinkedProduct(supplierId);
}

// A product that sells this supplier ID as one of its plans (not its own key).
function planLinkedProduct(supplierId) {
  return allProducts.find(p => (p.planBotKeys || []).includes(String(supplierId)));
}

function isConnected(supplierId) {
  const p = linkedStoreProduct(supplierId);
  return !!(p && p.active !== false);
}

// Tick = show in the store (creates the product the first time).
// Untick = hide from the store; nothing is deleted.
async function toggleSupplierProduct(supplierId, checkbox) {
  const connected = checkbox.checked;
  checkbox.disabled = true;
  try {
    const res = await fetch(`/api/supplier/products/${encodeURIComponent(supplierId)}/connect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ connected })
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) throw new Error('Session expired — log in again');
    if (!res.ok) throw new Error(data.error || `Error ${res.status}`);

    const storeRes = await fetch('/api/products');
    if (storeRes.ok) allProducts = await storeRes.json();
    renderSupplierProducts();
    if (!connected) showToast('স্টোর থেকে সরানো হয়েছে (ডিলিট হয়নি — আবার টিক দিলে ফিরে আসবে)', 'success');
    else if (data.created) showToast('স্টোরে যোগ হয়েছে — দাম, ছবি ও ক্যাটাগরি ঠিক করতে Edit চাপুন', 'success');
    else showToast('আবার স্টোরে দেখানো হচ্ছে', 'success');
  } catch (e) {
    checkbox.checked = !connected;
    showToast(e.message || 'Failed', 'error');
  } finally {
    checkbox.disabled = false;
  }
}

function supplierStockLabel(p) {
  if (p.stock === null) return '<span class="sup-stock unl">Unlimited</span>';
  if (!p.inStock || p.stock <= 0) return '<span class="sup-stock out">Out of stock</span>';
  return `<span class="sup-stock in">${p.stock} in stock</span>`;
}

async function loadSupplierProducts(refresh = false) {
  const status = document.getElementById('supplierStatus');
  const select = document.getElementById('supplierSelect');
  const btn = document.getElementById('supplierSelectBtn');
  const tbody = document.getElementById('supplierTableBody');
  status.className = 'supplier-status';
  status.textContent = 'সাপ্লায়ারের প্রোডাক্ট লোড হচ্ছে…';
  select.disabled = true; btn.disabled = true;

  try {
    // Refresh also pulls the bot's stock into the store right away.
    if (refresh) await fetch('/api/supplier/stock/sync', { method: 'POST' }).catch(() => {});
    // Store products too, to show which supplier items are already for sale.
    const [supRes, storeRes] = await Promise.all([
      fetch(`/api/supplier/products${refresh ? '?refresh=1' : ''}`),
      fetch('/api/products')
    ]);
    if (storeRes.ok) allProducts = await storeRes.json();
    const data = await supRes.json().catch(() => ({}));
    if (supRes.status === 401) { status.className = 'supplier-status error'; status.textContent = 'Session expired — log in again'; return; }
    if (!supRes.ok) throw new Error(data.error || `Error ${supRes.status}`);

    supplierProducts = (data.products || []).slice().sort((a, b) => String(a.name).localeCompare(String(b.name)));
    renderSupplierProducts();
    status.textContent = `${supplierProducts.length}টি সাপ্লায়ার প্রোডাক্ট পাওয়া গেছে।`;
  } catch (e) {
    supplierProducts = [];
    select.innerHTML = '<option value="">— Not available —</option>';
    tbody.innerHTML = '';
    status.className = 'supplier-status error';
    status.textContent = e.message;
  }
}

function renderSupplierProducts() {
  const select = document.getElementById('supplierSelect');
  const btn = document.getElementById('supplierSelectBtn');
  const tbody = document.getElementById('supplierTableBody');

  if (!supplierProducts.length) {
    select.innerHTML = '<option value="">— No supplier products —</option>';
    tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;padding:30px;color:#999;">No supplier products</td></tr>';
    return;
  }

  select.innerHTML = '<option value="">— Select a supplier product —</option>' + supplierProducts.map(p => {
    const stock = p.stock === null ? '∞' : (p.inStock && p.stock > 0 ? p.stock : 'out');
    return `<option value="${esc(p.id)}">#${esc(p.id)} · ${esc(p.name)} · ৳${Number(p.price).toLocaleString()} · stock ${esc(stock)}${isConnected(p.id) ? ' · ✓ in store' : ''}</option>`;
  }).join('');
  select.disabled = false;
  btn.disabled = false;

  tbody.innerHTML = supplierProducts.map(p => {
    const linked = linkedStoreProduct(p.id);
    const on = isConnected(p.id);
    const id = esc(p.id);
    // Sold as a plan of another product: managed from that product's Plans.
    const viaPlan = !allProducts.some(x => String(x.botProductKey || '').trim() === String(p.id)) && planLinkedProduct(p.id);
    return `
      <tr class="${on ? 'sup-row-on' : ''}">
        <td>
          <label class="sup-tick" title="${viaPlan ? 'একটা প্রোডাক্টের Plan-এ লিংক করা — ওই প্রোডাক্টের Plans থেকে বদলান' : on ? 'Untick to remove from store' : 'Tick to add to store'}">
            <input type="checkbox" ${on ? 'checked' : ''} ${viaPlan ? 'disabled' : ''} onchange="toggleSupplierProduct('${id}', this)"
                   aria-label="${on ? 'Remove' : 'Add'} ${esc(p.name)} ${on ? 'from' : 'to'} store">
          </label>
        </td>
        <td>#${id}</td>
        <td><strong>${esc(p.name)}</strong></td>
        <td>৳${Number(p.price).toLocaleString()}</td>
        <td>${supplierStockLabel(p)}</td>
        <td>${viaPlan
          ? `<span class="sup-linked"><i class="fas fa-layer-group"></i> ${esc(viaPlan.name)}<small>Plan হিসেবে</small></span>`
          : linked
          ? (on
              ? `<span class="sup-linked"><i class="fas fa-check-circle"></i> ${esc(linked.name)}<small>৳${Number(linked.price).toLocaleString()}</small></span>`
              : `<span class="sup-off"><i class="fas fa-eye-slash"></i> Hidden<small>${esc(linked.name)}</small></span>`)
          : '<span style="color:#ccc;">—</span>'}</td>
        <td>${linked
          ? `<button class="btn btn-sm sup-edit" type="button" onclick="selectSupplierProduct('${id}')"><i class="fas fa-pen"></i> Edit</button>`
          : `<button class="btn btn-primary btn-sm" type="button" onclick="selectSupplierProduct('${id}')"><i class="fas fa-plus"></i> Select</button>`}</td>
      </tr>`;
  }).join('');
}

function selectSupplierProduct(id) {
  const chosen = id != null ? String(id) : document.getElementById('supplierSelect').value;
  if (!chosen) { showToast('Choose a supplier product first', 'error'); return; }
  const sp = supplierProducts.find(p => String(p.id) === chosen);
  if (!sp) return;

  // Already selling it: open that product instead of creating a duplicate.
  const linked = linkedStoreProduct(sp.id);
  if (linked) { editProduct(linked.id); return; }

  navigateTo('add-product'); // resets the form for a new product
  document.getElementById('pName').value = sp.name;
  document.getElementById('pPrice').value = sp.price || '';
  document.getElementById('pBotKey').value = String(sp.id);
  document.getElementById('pInStock').checked = sp.stock === null || (sp.inStock && sp.stock > 0);
  setStockControl(null);
  document.getElementById('productFormTitle').textContent = `Add Product — from supplier #${sp.id}`;
  document.getElementById('pageTitle').textContent = 'Add Product';
  showToast('সাপ্লায়ার প্রোডাক্ট বসানো হয়েছে — বিক্রির দাম, ছবি আর ক্যাটাগরি ঠিক করে Save করুন', 'success');
  document.getElementById('pName').focus();
}

// ===== Image Upload =====
async function previewImage(input) {
  if (!input.files || !input.files[0]) return;

  const file = input.files[0];
  const formData = new FormData();
  formData.append('image', file);

  try {
    const res = await fetch('/api/upload', { method: 'POST', body: formData });
    const data = await res.json();

    if (data.url) {
      document.getElementById('pImage').value = data.url;
      const preview = document.getElementById('pImagePreview');
      preview.src = data.url;
      preview.style.display = 'block';
      showToast('Image uploaded!', 'success');
    }
  } catch (e) {
    showToast('Upload failed', 'error');
  }
}

async function previewLogo(input) {
  if (!input.files || !input.files[0]) return;

  const file = input.files[0];
  const formData = new FormData();
  formData.append('image', file);

  try {
    const res = await fetch('/api/upload', { method: 'POST', body: formData });
    const data = await res.json();

    if (data.url) {
      document.getElementById('sLogoUrl').value = data.url;
      showLogoPreview(data.url);
      showToast('Logo uploaded — save settings to apply it', 'success');
    } else {
      showToast(data.error || 'Upload failed', 'error');
    }
  } catch (e) {
    showToast('Upload failed', 'error');
  }
}

function showLogoPreview(url) {
  const preview = document.getElementById('sLogoPreview');
  const clearBtn = document.getElementById('sLogoClear');
  if (url) {
    preview.src = url;
    preview.style.display = 'block';
    if (clearBtn) clearBtn.style.display = 'inline-flex';
  } else {
    preview.removeAttribute('src');
    preview.style.display = 'none';
    if (clearBtn) clearBtn.style.display = 'none';
  }
}

// Clears the logo so the storefront falls back to the default icon.
function clearLogo() {
  document.getElementById('sLogoUrl').value = '';
  document.getElementById('sLogoFile').value = '';
  showLogoPreview('');
  showToast('Logo cleared — save settings to apply', 'success');
}

// ===== Delete Product =====
let deleteTargetId = null;

function deleteProduct(id) {
  deleteTargetId = id;
  document.getElementById('deleteModal').classList.add('active');
  document.getElementById('confirmDeleteBtn').onclick = confirmDelete;
}

function closeDeleteModal() {
  document.getElementById('deleteModal').classList.remove('active');
  deleteTargetId = null;
}

async function confirmDelete() {
  if (!deleteTargetId) return;

  try {
    const res = await fetch(`/api/products/${deleteTargetId}`, { method: 'DELETE' });
    if (res.ok) {
      showToast('Product deleted', 'success');
      closeDeleteModal();
      loadProducts();
    } else if (res.status === 401) {
      showToast('Session expired — please log in again', 'error');
      closeDeleteModal();
    } else {
      showToast('Delete failed', 'error');
    }
  } catch (e) {
    showToast('Delete failed', 'error');
  }
}

// ===== Settings =====
async function loadSettings() {
  try {
    const res = await fetch('/api/settings');
    const settings = await res.json();

    document.getElementById('sSiteName').value = settings.siteName || '';
    document.getElementById('sSiteDesc').value = settings.siteDescription || '';
    document.getElementById('sWhatsapp').value = settings.whatsapp || '';
    document.getElementById('sFacebook').value = settings.facebook || '';
    document.getElementById('sInstagram').value = settings.instagram || '';
    document.getElementById('sYoutube').value = settings.youtube || '';

    document.getElementById('sLogoUrl').value = settings.logoUrl || '';
    showLogoPreview(settings.logoUrl || '');
  } catch (e) {
    showToast('Failed to load settings', 'error');
  }
}

function initSettingsForm() {
  document.getElementById('settingsForm').addEventListener('submit', async (e) => {
    e.preventDefault();

    const settings = {
      siteName: document.getElementById('sSiteName').value,
      siteDescription: document.getElementById('sSiteDesc').value,
      logoUrl: document.getElementById('sLogoUrl').value,
      whatsapp: document.getElementById('sWhatsapp').value,
      facebook: document.getElementById('sFacebook').value,
      instagram: document.getElementById('sInstagram').value,
      youtube: document.getElementById('sYoutube').value
    };

    try {
      const res = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings)
      });

      if (res.ok) {
        showToast('Settings saved!', 'success');
      } else if (res.status === 401) {
        showToast('Session expired — log in again', 'error');
      } else {
        showToast('Failed to save settings', 'error');
      }
    } catch (e) {
      showToast('Failed to save', 'error');
    }
  });
}

// ===== Telegram order alerts =====
async function loadTgStatus() {
  const el = document.getElementById('tgStatus');
  const steps = document.getElementById('tgSteps');
  try {
    const res = await fetch('/api/telegram/status');
    if (!res.ok) throw new Error();
    const s = await res.json();
    if (!s.token) {
      el.innerHTML = '⚪ এখনো চালু হয়নি — নিচের ধাপগুলো করুন।';
      steps.style.display = '';
    } else if (s.tokenError) {
      el.innerHTML = `🔴 Token কাজ করছে না: ${esc(s.tokenError)}`;
      steps.style.display = '';
    } else if (!s.chatId) {
      el.innerHTML = `🟡 Bot <strong>@${esc(s.botName)}</strong> পাওয়া গেছে। Telegram-এ bot-কে <code>/start</code> পাঠিয়ে <strong>Connect</strong> চাপুন।`;
      steps.style.display = 'none';
    } else {
      el.innerHTML = `🟢 চালু আছে — <strong>@${esc(s.botName)}</strong> থেকে আপনার Telegram-এ alert যাবে।`;
      steps.style.display = 'none';
    }
  } catch (e) {
    el.textContent = 'অবস্থা লোড হয়নি';
  }
}
async function tgConnect() {
  try {
    const input = document.getElementById('tgChatId');
    const chatId = input ? input.value.trim() : '';
    const res = await fetch('/api/telegram/connect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chatId })
    });
    const d = await res.json();
    if (!res.ok) {
      if (d.needId && input) input.focus();
      throw new Error(d.error || 'Connect হয়নি');
    }
    showToast(`যুক্ত হয়েছে: ${d.name}`);
    loadTgStatus();
  } catch (e) { showToast(e.message, 'error'); }
}
async function tgTest() {
  try {
    const res = await fetch('/api/telegram/test', { method: 'POST' });
    const d = await res.json();
    if (!res.ok) throw new Error(d.error || 'পাঠানো যায়নি');
    showToast('Test মেসেজ পাঠানো হয়েছে — Telegram দেখুন');
  } catch (e) { showToast(e.message, 'error'); }
}

// ===== Accounting sync key =====
async function loadAccSyncKey() {
  const el = document.getElementById('accSyncKey');
  try {
    const res = await fetch('/api/accounting/key');
    if (!res.ok) throw new Error();
    el.textContent = (await res.json()).key || '—';
  } catch (e) {
    el.textContent = 'লোড হয়নি';
  }
}
function copyAccSyncKey() {
  const key = document.getElementById('accSyncKey').textContent.trim();
  navigator.clipboard.writeText(key).then(() => showToast('Key কপি হয়েছে'), () => showToast('Copy হয়নি', 'error'));
}

// ===== Helpers =====
function visitSite() {
  window.open('/', '_blank');
}

function showToast(msg, type = 'success') {
  const container = document.getElementById('toastContainer');
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.innerHTML = `<i class="fas ${type === 'success' ? 'fa-check-circle' : 'fa-exclamation-circle'}"></i> ${esc(msg)}`;
  container.appendChild(toast);
  setTimeout(() => toast.remove(), 3000);
}

// ===== Orders =====
let orderFilter = 'all';

function setOrderFilter(status) {
  orderFilter = status;
  document.querySelectorAll('#orderTabs .order-tab').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.status === status);
  });
  renderOrders();
}

function renderOrders() {
  const tbody = document.getElementById('ordersTableBody');
  if (!tbody) return;

  const counts = { all: allOrders.length, pending: 0, delivered: 0, cancelled: 0, manual: 0 };
  for (const o of allOrders) {
    if (counts[o.status] !== undefined && o.status !== 'all') counts[o.status]++;
    if (needsManualDelivery(o)) counts.manual++;
  }
  for (const [key, val] of Object.entries(counts)) {
    const badge = document.getElementById('tabCount' + key[0].toUpperCase() + key.slice(1));
    if (badge) badge.textContent = val;
  }

  const orders = orderFilter === 'all' ? allOrders
    : orderFilter === 'manual' ? allOrders.filter(needsManualDelivery)
    : allOrders.filter(o => o.status === orderFilter);
  document.getElementById('orderCount').textContent = `${orders.length} orders`;

  if (orders.length === 0) {
    tbody.innerHTML = `<tr><td colspan="9" style="text-align:center;padding:40px;color:#999;">No ${orderFilter === 'all' ? '' : orderFilter + ' '}orders</td></tr>`;
    return;
  }

  tbody.innerHTML = orders.map(o => {
      const items = typeof o.items === 'string' ? JSON.parse(o.items) : o.items;
      const itemNames = items ? items.map(i => `${i.name}${i.device ? ' (' + i.device + ')' : ''} x${i.qty}`).join(', ') : '';
      const date = new Date(o.created_at).toLocaleDateString('en-GB', { day:'2-digit', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit' });
      const statusColors = { pending: '#f39c12', confirmed: '#27ae60', delivered: '#3498db', cancelled: '#c0392b' };
      const statusColor = statusColors[o.status] || '#999';

      return `
        <tr class="order-row" data-order-id="${o.id}" style="cursor:pointer;" title="ক্লিক করলে WhatsApp নম্বর দেখাবে">
          <td><strong>#${o.id}</strong></td>
          <td>
            <strong>${esc(o.customer_name)}</strong><br>
            <small style="color:#999;">${esc(o.customer_phone)}</small>
          </td>
          <td style="max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${esc(itemNames)}">${esc(itemNames)}</td>
          <td><strong>৳${parseFloat(o.total || 0).toLocaleString()}</strong></td>
          <td>${esc((o.payment_method || '').toUpperCase())}</td>
          <td>${paymentCell(o)}</td>
          <td>
            <select onchange="updateOrderStatus(${o.id}, this.value)" style="padding:4px 8px;border-radius:6px;border:2px solid ${statusColor};color:${statusColor};font-weight:600;font-size:0.8rem;background:#fff;cursor:pointer;">
              <option value="pending" ${o.status==='pending'?'selected':''}>⏳ Pending</option>
              <option value="confirmed" ${o.status==='confirmed'?'selected':''}>✅ Confirmed</option>
              <option value="delivered" ${o.status==='delivered'?'selected':''}>📦 Delivered</option>
              <option value="cancelled" ${o.status==='cancelled'?'selected':''}>❌ Cancelled</option>
            </select>
          </td>
          <td style="font-size:0.8rem;">${date}</td>
          <td style="min-width:260px;">
            ${deliveryCell(o)}
            <button onclick="viewOrderWhatsApp(${o.id})" class="btn-icon" title="WhatsApp">
              <i class="fab fa-whatsapp" style="color:#25D366;"></i>
            </button>
          </td>
        </tr>
      `;
  }).join('');
}

// Paid, not cancelled or marked Delivered, and at least one manual
// (admin-delivered) item still to deliver.
function needsManualDelivery(o) {
  if (o.payment_status !== 'paid' || o.status === 'cancelled' || o.status === 'delivered') return false;
  const delivery = orderDelivery(o);
  return orderItems(o).some((it, i) => it.deliveryType !== 'personal' && (delivery[i] || {}).status !== 'delivered');
}

// Bangladeshi local numbers (01XXXXXXXXX) need the 880 country code for wa.me.
function waNumber(phone) {
  let p = String(phone || '').replace(/[^0-9]/g, '');
  if (/^01\d{9}$/.test(p)) p = '88' + p;
  return p;
}

// Clicking an order row (not its buttons or boxes) shows the customer's WhatsApp number.
document.addEventListener('click', e => {
  const row = e.target.closest('#ordersTableBody tr.order-row');
  if (!row || e.target.closest('button, a, select, textarea, input, pre')) return;
  showOrderContact(parseInt(row.dataset.orderId, 10));
});

function showOrderContact(id) {
  const o = allOrders.find(x => x.id === id);
  if (!o) return;
  document.getElementById('orderContactModal')?.remove();
  const phone = String(o.customer_phone || '').trim();
  const wa = waNumber(phone);
  const box = document.createElement('div');
  box.id = 'orderContactModal';
  box.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,.45);display:flex;align-items:center;justify-content:center;z-index:2000;padding:16px;';
  box.innerHTML = `
    <div style="background:#fff;border-radius:14px;padding:22px;max-width:360px;width:100%;box-shadow:0 20px 50px rgba(0,0,0,.25);">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
        <strong style="font-size:1.05rem;">Order #${o.id}</strong>
        <button type="button" data-close style="border:0;background:none;font-size:1.3rem;cursor:pointer;color:#888;">&times;</button>
      </div>
      <div style="color:#666;font-size:0.85rem;">${esc(o.customer_name || 'Guest')}</div>
      <div style="font-size:0.8rem;color:#888;margin-top:10px;">WhatsApp নম্বর</div>
      <div style="font-size:1.4rem;font-weight:700;letter-spacing:.5px;margin:2px 0 14px;">${phone ? esc(phone) : '<span style="color:#c0392b;font-size:1rem;">নম্বর নেই</span>'}</div>
      ${phone ? `
      <div style="display:flex;gap:8px;">
        <button type="button" class="btn btn-outline btn-sm" data-copy><i class="fas fa-copy"></i> Copy</button>
        <a class="btn btn-primary btn-sm" style="background:#25D366;border-color:#25D366;" href="https://wa.me/${wa}" target="_blank" rel="noopener"><i class="fab fa-whatsapp"></i> WhatsApp-এ খুলুন</a>
      </div>` : ''}
    </div>`;
  box.addEventListener('click', ev => {
    if (ev.target === box || ev.target.closest('[data-close]')) box.remove();
    if (ev.target.closest('[data-copy]')) {
      navigator.clipboard.writeText(phone).then(() => showToast('নম্বর কপি হয়েছে'), () => showToast('Copy হয়নি', 'error'));
    }
  });
  document.body.appendChild(box);
}

function orderItems(o) {
  const v = typeof o.items === 'string' ? JSON.parse(o.items) : o.items;
  return Array.isArray(v) ? v : [];
}

function orderDelivery(o) {
  const v = typeof o.delivery === 'string' ? JSON.parse(o.delivery) : o.delivery;
  return Array.isArray(v) ? v : [];
}

function paymentCell(o) {
  const map = {
    paid: ['#27ae60', 'Paid'], unpaid: ['#f39c12', 'Awaiting payment'],
    failed: ['#c0392b', 'Failed / cancelled'], mismatch: ['#c0392b', 'Amount mismatch']
  };
  const [color, label] = map[o.payment_status] || ['#999', o.payment_status || '—'];
  const ref = o.eps_txn_id || o.merchant_txn_id || o.transaction_id || '';
  return `
    <span style="color:${color};font-weight:600;font-size:0.8rem;">${esc(label)}</span><br>
    <small style="color:#999;">${esc((o.payment_method || '').toUpperCase())}</small>
    ${ref ? `<br><code style="font-size:0.7rem;">${esc(ref)}</code>` : ''}
    ${o.sender_number ? `<br><small style="color:#999;">from ${esc(o.sender_number)}</small>` : ''}`;
}

// One block per ordered line: delivered text, a retry button for failed bot
// deliveries, or a box for the admin to deliver a shared product by hand.
function deliveryCell(o) {
  if (o.payment_status !== 'paid') return '<small style="color:#999;">Waiting for payment</small><br>';
  const delivery = orderDelivery(o);
  return orderItems(o).map((it, i) => {
    const d = delivery[i] || {};
    const type = it.deliveryType === 'personal' ? 'Bot' : 'Manual';
    const head = `<strong>${esc(it.name)}</strong> <span style="font-size:0.7rem;color:#888;">(${type}${it.device ? ' · ' + esc(it.device) : ''})</span>`;
    if (d.status === 'delivered') {
      return `<div style="margin-bottom:8px;">${head} <span style="color:#27ae60;">✓ delivered${d.by ? ' by ' + esc(d.by) : ''}</span>
        <pre style="white-space:pre-wrap;margin:4px 0 0;font-size:0.75rem;background:#f6f7f9;padding:6px;border-radius:6px;max-height:90px;overflow:auto;">${esc(d.text || '')}</pre></div>`;
    }
    if (it.deliveryType === 'personal') {
      return `<div style="margin-bottom:8px;">${head}
        <div style="color:#c0392b;font-size:0.75rem;margin:2px 0 4px;">${d.error ? esc(d.error) : 'Waiting for the bot…'}</div>
        <button class="btn btn-outline btn-sm" onclick="retryDelivery(${o.id})"><i class="fas fa-redo"></i> Retry bot</button></div>`;
    }
    return `<div style="margin-bottom:8px;">${head}
      <textarea id="dlv-${o.id}-${i}" rows="2" placeholder="Login details / key to send to the customer" style="width:100%;margin:4px 0;font-size:0.8rem;"></textarea>
      <button class="btn btn-primary btn-sm" onclick="deliverItem(${o.id}, ${i})"><i class="fas fa-paper-plane"></i> Mark delivered</button></div>`;
  }).join('');
}

async function deliverItem(orderId, index) {
  const box = document.getElementById(`dlv-${orderId}-${index}`);
  const text = box ? box.value.trim() : '';
  if (!text) { showToast('Enter the delivery details first', 'error'); return; }
  try {
    const res = await fetch(`/api/orders/${orderId}/items/${index}/delivery`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text })
    });
    const data = await res.json();
    if (!res.ok) { showToast(data.error || 'Could not save', 'error'); return; }
    const i = allOrders.findIndex(o => o.id === orderId);
    if (i >= 0) allOrders[i] = data;
    showToast(`Order #${orderId} item delivered`, 'success');
    renderOrders();
  } catch (e) {
    showToast('Server error', 'error');
  }
}

async function retryDelivery(orderId) {
  try {
    showToast('Contacting the bot…', 'success');
    const res = await fetch(`/api/orders/${orderId}/retry-delivery`, { method: 'POST' });
    const data = await res.json();
    if (!res.ok) { showToast(data.error || 'Retry failed', 'error'); return; }
    const i = allOrders.findIndex(o => o.id === orderId);
    if (i >= 0) allOrders[i] = data;
    renderOrders();
  } catch (e) {
    showToast('Server error', 'error');
  }
}

// ===== Payment & bot integration =====
async function loadIntegration() {
  try {
    const res = await fetch('/api/integration');
    if (!res.ok) return;
    const data = await res.json();
    document.getElementById('iBotUrl').value = data.botApiUrl || '';
    document.getElementById('iBotTemplate').value = data.botBodyTemplate || '';
    document.getElementById('iBotKey').value = '';
    document.getElementById('iBotKeyClear').checked = false;
    document.getElementById('iBotKeyState').textContent = data.botApiKeySet ? '(a key is saved)' : '(none saved)';
    document.getElementById('epsStatus').innerHTML = data.eps.configured
      ? `✅ EPS payment gateway is configured — <strong>${esc(data.eps.env)}</strong> mode. Customers pay online; manual bKash/Nagad/Rocket is off.`
      : '⚠️ EPS is not configured yet. Set EPS_MERCHANT_ID, EPS_STORE_ID, EPS_USERNAME, EPS_PASSWORD and EPS_HASH_KEY in the server environment (.env). Until then checkout is unavailable.';
  } catch (e) {
    showToast('Failed to load integration settings', 'error');
  }
}

function initIntegrationForm() {
  document.getElementById('integrationForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const res = await fetch('/api/integration', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          botApiUrl: document.getElementById('iBotUrl').value,
          botApiKey: document.getElementById('iBotKey').value,
          clearBotApiKey: document.getElementById('iBotKeyClear').checked,
          botBodyTemplate: document.getElementById('iBotTemplate').value
        })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) { showToast('Bot settings saved!', 'success'); loadIntegration(); }
      else showToast(data.error || 'Failed to save', 'error');
    } catch (err) {
      showToast('Server error', 'error');
    }
  });
}

async function loadOrders() {
  try {
    const res = await fetch('/api/orders');
    // Keep the raw orders around so row actions can look up values by id
    // instead of smuggling customer-controlled text through onclick attributes.
    allOrders = await res.json();
    renderOrders();
  } catch (e) {
    showToast('Failed to load orders', 'error');
  }
}

// While the Orders page is open, pick up auto-cancels and deliveries every 20s.
// Skipped while the admin is typing (e.g. delivery details) so nothing is lost.
setInterval(() => {
  const page = document.getElementById('page-orders');
  if (document.hidden || !page || !page.classList.contains('active')) return;
  if (page.contains(document.activeElement) && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) return;
  if ([...page.querySelectorAll('textarea')].some(t => t.value.trim())) return;
  loadOrders();
}, 20000);

async function updateOrderStatus(orderId, status) {
  try {
    await fetch(`/api/orders/${orderId}/status`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status })
    });
    const order = allOrders.find(o => o.id === orderId);
    if (order) order.status = status;
    showToast(`Order #${orderId} → ${status}`, 'success');
    renderOrders();
  } catch (e) {
    showToast('Failed to update', 'error');
  }
}

function viewOrderWhatsApp(id) {
  const order = allOrders.find(o => o.id === id);
  if (!order) return;

  const phone = String(order.customer_phone || '').replace(/[^0-9]/g, '');
  if (!phone) {
    showToast('This order has no phone number', 'error');
    return;
  }

  const total = parseFloat(order.total || 0).toLocaleString();
  const msg = encodeURIComponent(
    `Hi ${order.customer_name || ''}, your Order #${id} (৳${total}) has been confirmed! Thank you for choosing PixelSub.`
  );
  window.open(`https://wa.me/${phone}?text=${msg}`, '_blank');
}

// ===== Customer Review Screenshots =====
async function loadReviewScreenshots() {
  try {
    const res = await fetch('/api/customer-screenshots');
    const screenshots = await res.json();
    document.getElementById('reviewCount').textContent = screenshots.length;
    const container = document.getElementById('reviewScreenshots');
    if (screenshots.length === 0) {
      container.innerHTML = '<p style="color:#999;text-align:center;grid-column:1/-1;padding:40px;">No review screenshots yet. Upload one above!</p>';
      return;
    }
    container.innerHTML = screenshots.map(s => `
      <div style="position:relative;border-radius:10px;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.1);">
        <img src="${esc(s.image_url)}" alt="${esc(s.caption)}" style="width:100%;height:200px;object-fit:cover;display:block;">
        ${s.caption ? `<p style="padding:6px 10px;font-size:0.8rem;color:#555;margin:0;">${esc(s.caption)}</p>` : ''}
        <button onclick="deleteReviewScreenshot(${s.id})" style="position:absolute;top:6px;right:6px;width:28px;height:28px;border-radius:50%;border:none;background:rgba(231,76,60,0.9);color:#fff;cursor:pointer;font-size:0.8rem;display:flex;align-items:center;justify-content:center;" title="Delete">
          <i class="fas fa-trash"></i>
        </button>
      </div>
    `).join('');
  } catch(e) {
    showToast('Failed to load screenshots', 'error');
  }
}

async function uploadReviewScreenshot() {
  const fileInput = document.getElementById('reviewImageFile');
  const caption = document.getElementById('reviewCaption').value.trim();
  const btn = document.getElementById('reviewUploadBtn');

  if (!fileInput.files[0]) {
    showToast('Please select an image', 'error');
    return;
  }

  btn.disabled = true;
  btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Uploading...';

  try {
    // First upload the image
    const formData = new FormData();
    formData.append('image', fileInput.files[0]);
    const uploadRes = await fetch('/api/upload', { method: 'POST', body: formData });
    const uploadData = await uploadRes.json();
    if (!uploadRes.ok) throw new Error(uploadData.error || 'Upload failed');

    // Then save the screenshot record
    const res = await fetch('/api/customer-screenshots', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image_url: uploadData.url, caption })
    });
    if (!res.ok) throw new Error('Failed to save');

    showToast('Screenshot uploaded!', 'success');
    fileInput.value = '';
    document.getElementById('reviewCaption').value = '';
    loadReviewScreenshots();
  } catch(e) {
    showToast(e.message || 'Upload failed', 'error');
  } finally {
    btn.disabled = false;
    btn.innerHTML = '<i class="fas fa-upload"></i> Upload';
  }
}

async function deleteReviewScreenshot(id) {
  if (!confirm('Delete this screenshot?')) return;
  try {
    await fetch(`/api/customer-screenshots/${id}`, { method: 'DELETE' });
    showToast('Deleted!', 'success');
    loadReviewScreenshots();
  } catch(e) {
    showToast('Failed to delete', 'error');
  }
}

// ===== Customers =====
// Everyone who made an account, with order count and spend. Search is
// instant (client-side) by name, email or phone.
let allCustomers = [];

async function loadCustomers() {
  const body = document.getElementById('custTableBody');
  body.innerHTML = '<tr><td colspan="7" style="text-align:center;color:#999;padding:30px;">Loading…</td></tr>';
  try {
    const res = await fetch('/api/customers');
    if (!res.ok) throw new Error(res.status === 401 ? 'Session expired — log in again' : 'Could not load customers');
    allCustomers = await res.json();
  } catch (e) {
    allCustomers = [];
    body.innerHTML = `<tr><td colspan="7" style="text-align:center;color:#e74c3c;padding:30px;">${esc(e.message)}</td></tr>`;
    return;
  }
  const day = 24 * 60 * 60 * 1000;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  document.getElementById('custTotal').textContent = allCustomers.length.toLocaleString();
  document.getElementById('custBuyers').textContent = allCustomers.filter(c => c.paidOrders > 0).length.toLocaleString();
  document.getElementById('custNew').textContent = allCustomers.filter(c => c.joinedAt && Date.now() - new Date(c.joinedAt) < 7 * day).length.toLocaleString();
  document.getElementById('custToday').textContent = allCustomers.filter(c => c.joinedAt && new Date(c.joinedAt) >= today).length.toLocaleString();
  renderCustomers();
}

function renderCustomers() {
  const body = document.getElementById('custTableBody');
  const q = document.getElementById('custSearch').value.trim().toLowerCase();
  const f = document.getElementById('custFilter').value;
  const digits = q.replace(/[^0-9]/g, '');
  const shown = allCustomers.filter(c => {
    if (f === 'buyers' && !(c.paidOrders > 0)) return false;
    if (f === 'none' && c.orders > 0) return false;
    if (!q) return true;
    return String(c.name || '').toLowerCase().includes(q)
      || String(c.email || '').toLowerCase().includes(q)
      || (digits.length >= 3 && String(c.phone || '').replace(/[^0-9]/g, '').includes(digits));
  });
  document.getElementById('custCount').textContent =
    q || f !== 'all' ? `${shown.length} of ${allCustomers.length} users` : `${allCustomers.length} users`;

  if (!shown.length) {
    body.innerHTML = `<tr><td colspan="7" style="text-align:center;color:#999;padding:30px;">${allCustomers.length ? 'No customer matches your search' : 'No customers yet'}</td></tr>`;
    return;
  }
  const date = d => d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
  const signIn = { google: '<span class="cust-tag is-google"><i class="fab fa-google"></i> Google</span>',
    email: '<span class="cust-tag"><i class="fas fa-envelope"></i> Email</span>',
    'google+email': '<span class="cust-tag is-google"><i class="fab fa-google"></i> Google</span> <span class="cust-tag"><i class="fas fa-envelope"></i> Email</span>' };
  body.innerHTML = shown.slice(0, 500).map(c => {
    const name = c.name || String(c.email).split('@')[0];
    return `<tr>
      <td><div class="cust-who"><span class="cust-avatar">${esc((name.trim()[0] || '?').toUpperCase())}</span>
        <div><strong>${esc(name)}</strong><small>${esc(c.email)}</small></div></div></td>
      <td>${c.phone ? `<a href="tel:${esc(c.phone)}">${esc(c.phone)}</a>` : '<span style="color:#ccc;">—</span>'}</td>
      <td>${signIn[c.signIn] || ''}</td>
      <td><strong>${c.orders}</strong>${c.orders > c.paidOrders ? `<small class="cust-sub">${c.paidOrders} paid</small>` : ''}</td>
      <td>${c.spent ? '৳' + Number(c.spent).toLocaleString() : '<span style="color:#ccc;">৳0</span>'}</td>
      <td>${date(c.joinedAt)}</td>
      <td>${date(c.lastOrderAt)}</td>
    </tr>`;
  }).join('') + (shown.length > 500 ? `<tr><td colspan="7" style="text-align:center;color:#999;">Showing first 500 — search to narrow down</td></tr>` : '');
}

document.getElementById('custSearch').addEventListener('input', renderCustomers);
document.getElementById('custFilter').addEventListener('change', renderCustomers);

// ===== Guest Customers =====
// People who ordered with only a WhatsApp number (no account), one row per number.
let allGuests = [];
let shownGuests = [];

async function loadGuests() {
  const body = document.getElementById('guestTableBody');
  body.innerHTML = '<tr><td colspan="6" style="text-align:center;color:#999;padding:30px;">Loading…</td></tr>';
  try {
    const res = await fetch('/api/guest-customers');
    if (!res.ok) throw new Error(res.status === 401 ? 'Session expired — log in again' : 'Could not load guest customers');
    allGuests = await res.json();
  } catch (e) {
    allGuests = [];
    body.innerHTML = `<tr><td colspan="6" style="text-align:center;color:#e74c3c;padding:30px;">${esc(e.message)}</td></tr>`;
    return;
  }
  const day = 24 * 60 * 60 * 1000;
  document.getElementById('guestTotal').textContent = allGuests.length.toLocaleString();
  document.getElementById('guestBuyers').textContent = allGuests.filter(g => g.paidOrders > 0).length.toLocaleString();
  document.getElementById('guestNew').textContent = allGuests.filter(g => g.firstOrderAt && Date.now() - new Date(g.firstOrderAt) < 7 * day).length.toLocaleString();
  document.getElementById('guestSpent').textContent = '৳' + Math.round(allGuests.reduce((s, g) => s + (Number(g.spent) || 0), 0)).toLocaleString();
  renderGuests();
}

// wa.me needs the full international number without '+' (01XXXXXXXXX → 8801XXXXXXXXX).
function waNumber(phone) {
  let d = String(phone || '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('01')) d = '88' + d;
  return d;
}

function renderGuests() {
  const body = document.getElementById('guestTableBody');
  const q = document.getElementById('guestSearch').value.trim().toLowerCase();
  const f = document.getElementById('guestFilter').value;
  const digits = q.replace(/[^0-9]/g, '');
  shownGuests = allGuests.filter(g => {
    if (f === 'buyers' && !(g.paidOrders > 0)) return false;
    if (f === 'none' && g.paidOrders > 0) return false;
    if (!q) return true;
    return String(g.name || '').toLowerCase().includes(q)
      || String(g.email || '').toLowerCase().includes(q)
      || (digits.length >= 3 && String(g.phone || '').replace(/[^0-9]/g, '').includes(digits));
  });
  document.getElementById('guestCount').textContent =
    q || f !== 'all' ? `${shownGuests.length} of ${allGuests.length} guests` : `${allGuests.length} guests`;

  if (!shownGuests.length) {
    body.innerHTML = `<tr><td colspan="6" style="text-align:center;color:#999;padding:30px;">${allGuests.length ? 'No guest matches your search' : 'No guest orders yet'}</td></tr>`;
    return;
  }
  const date = d => d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
  body.innerHTML = shownGuests.slice(0, 500).map(g => {
    const name = g.name || 'Guest';
    const wa = waNumber(g.phone);
    return `<tr>
      <td><div class="cust-who"><span class="cust-avatar" style="background:#e8f9ef;color:#25D366;"><i class="fab fa-whatsapp"></i></span>
        <div><strong>${esc(name)}</strong><small>${g.email ? esc(g.email) : 'শুধু WhatsApp নম্বর'}</small></div></div></td>
      <td><strong>${esc(g.phone)}</strong>
        ${wa ? `<a href="https://wa.me/${esc(wa)}" target="_blank" rel="noopener" title="WhatsApp-এ খুলুন" style="color:#25D366;margin-left:6px;"><i class="fab fa-whatsapp"></i></a>` : ''}</td>
      <td><strong>${g.orders}</strong>${g.orders > g.paidOrders ? `<small class="cust-sub">${g.paidOrders} paid</small>` : ''}</td>
      <td>${g.spent ? '৳' + Number(g.spent).toLocaleString() : '<span style="color:#ccc;">৳0</span>'}</td>
      <td>${date(g.firstOrderAt)}</td>
      <td>${date(g.lastOrderAt)}</td>
    </tr>`;
  }).join('') + (shownGuests.length > 500 ? `<tr><td colspan="6" style="text-align:center;color:#999;">Showing first 500 — search to narrow down</td></tr>` : '');
}

document.getElementById('guestSearch').addEventListener('input', renderGuests);
document.getElementById('guestFilter').addEventListener('change', renderGuests);
document.getElementById('guestCopyBtn').addEventListener('click', async () => {
  const list = shownGuests.map(g => g.phone).join('\n');
  if (!list) return;
  try { await navigator.clipboard.writeText(list); alert(`${shownGuests.length}টি নম্বর কপি হয়েছে`); }
  catch (e) { prompt('নম্বরগুলো কপি করুন:', list); }
});
