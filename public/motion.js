/* ==========================================================================
   PixelSub motion: scroll reveals, scroll progress bar, hero parallax.
   Everything is opt-in through html.motion-ok, so without JS (or with
   "reduce motion" turned on) the page shows fully and without animation.
   ========================================================================== */
(function () {
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  if (reduce.matches || !('IntersectionObserver' in window)) return;

  document.documentElement.classList.add('motion-ok');

  // Cards and headings that rise into view. Product/category cards are
  // rendered later by script.js, so new ones are picked up by the
  // MutationObserver below.
  const REVEAL = [
    '.section-head', '.section-title', '.hto-header', '.hto-step',
    '.product-card', '.category-card', '.feature-card', '.warranty-card',
    '.support-card', '.we-accept', '.footer-col', '.info-card', '.auth-card', '.os-card',
    '.acct-order', '.pd-hero', '.pd-order-box', '.pd-tabs'
  ].join(',');

  const io = new IntersectionObserver((entries) => {
    // Cards entering together come in one after another, 70ms apart.
    let i = 0;
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      const el = entry.target;
      el.style.setProperty('--rd', Math.min(i++, 6) * 70 + 'ms');
      el.classList.add('is-in');
      io.unobserve(el);
    });
  }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });

  function watch(root) {
    root.querySelectorAll(REVEAL).forEach((el) => {
      if (el.classList.contains('reveal') || el.closest('.ps-hero')) return;
      el.classList.add('reveal');
      io.observe(el);
    });
  }

  function start() {
    watch(document);
    new MutationObserver((records) => {
      records.forEach((r) => r.addedNodes.forEach((n) => {
        if (n.nodeType !== 1) return;
        if (n.matches(REVEAL)) watch(n.parentNode || document);
        else watch(n);
      }));
    }).observe(document.body, { childList: true, subtree: true });

    initProgressBar();
    initHeroParallax();
  }

  // Thin brand-blue bar along the top that fills as you scroll.
  function initProgressBar() {
    const bar = document.createElement('div');
    bar.className = 'ps-progress';
    bar.setAttribute('aria-hidden', 'true');
    document.body.appendChild(bar);
    let ticking = false;
    const update = () => {
      const max = document.documentElement.scrollHeight - innerHeight;
      bar.style.transform = `scaleX(${max > 0 ? Math.min(scrollY / max, 1) : 0})`;
      ticking = false;
    };
    addEventListener('scroll', () => {
      if (!ticking) { ticking = true; requestAnimationFrame(update); }
    }, { passive: true });
    update();
  }

  // Logo tiles drift gently against the pointer (mouse/trackpad only).
  function initHeroParallax() {
    const visual = document.querySelector('.ps-hero-visual');
    if (!visual || !window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
    const card = visual.closest('.ps-hero-card');
    card.addEventListener('pointermove', (e) => {
      const r = card.getBoundingClientRect();
      visual.style.setProperty('--px', ((e.clientX - r.left) / r.width - 0.5).toFixed(3));
      visual.style.setProperty('--py', ((e.clientY - r.top) / r.height - 0.5).toFixed(3));
    });
    card.addEventListener('pointerleave', () => {
      visual.style.setProperty('--px', 0);
      visual.style.setProperty('--py', 0);
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
