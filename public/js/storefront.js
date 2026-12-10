import {
  STORE_CONFIG,
  compressImageFileToDataUrl,
  createSyncChannel,
  escapeHtml,
  formatMoney,
  formatMoneyHtml,
  formatWhatsAppLink,
  normalizeDigits,
} from './config.js';

const CART_STORAGE_KEY = 'khalid_market_cart_v1';
const ORDERS_STORAGE_KEY = 'khalid_market_orders_v1';
const PHONE_STORAGE_KEY = 'khalid_market_customer_phone_v1';
const INSTALL_DISMISS_KEY = 'khalid_market_install_dismiss_until';

const syncChannel = createSyncChannel();

function stripLegacyCatalogHash() {
  if (window.location.hash === '#catalogSection') {
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }
}
stripLegacyCatalogHash();
window.addEventListener('hashchange', stripLegacyCatalogHash);

const state = {
  settings: {
    isOpen: true,
    openTime: '09:00',
    closeTime: '23:59',
    customerNote: '',
    deliveryFee: 20,
    transferNumber: STORE_CONFIG.defaultTransferPhone,
    supportNumber: STORE_CONFIG.defaultSupportPhone,
    currency: STORE_CONFIG.currency,
  },
  categories: [],
  products: [],
  deals: [],
  activeCategory: null,
  searchQuery: '',
  cart: loadCart(),
  fulfillmentType: 'delivery', // delivery | pickup
  checkoutStep: 1,
  paymentMethod: 'COD',
  customerForm: {
    name: '',
    phone: localStorage.getItem(PHONE_STORAGE_KEY) || '',
    address: '',
    notes: '',
    senderWalletPhone: '',
    receiptImage: '',
  },
  lastConfirmedOrder: null,
  dealIndex: 0,
  pdpProduct: null,
  pdpQty: 1,
  pdpImageIndex: 0,
  myOrders: [],
  myOrdersOpen: false,
  drawerOpen: false,
  deferredPrompt: null,
  isInstalled: detectInstalledPwa(),
  isSubmittingOrder: false,
};

const el = {
  siteHeader: document.getElementById('siteHeader'),
  brandResetBtn: document.getElementById('brandResetBtn'),
  searchInput: document.getElementById('searchInput'),
  searchClearBtn: document.getElementById('searchClearBtn'),
  headerInstallBtn: document.getElementById('headerInstallBtn'),
  pwaInstallBanner: document.getElementById('pwaInstallBanner'),
  pwaBannerInstallBtn: document.getElementById('pwaBannerInstallBtn'),
  pwaBannerDismissBtn: document.getElementById('pwaBannerDismissBtn'),
  myOrdersBtn: document.getElementById('myOrdersBtn'),
  cartOpenBtn: document.getElementById('cartOpenBtn'),
  cartCountBadge: document.getElementById('cartCountBadge'),
  closedAlertBanner: document.getElementById('closedAlertBanner'),
  storeClosedSection: document.getElementById('storeClosedSection'),
  closedCustomerNote: document.getElementById('closedCustomerNote'),
  closedOpenTime: document.getElementById('closedOpenTime'),
  closedCloseTime: document.getElementById('closedCloseTime'),
  closedTrackOrdersBtn: document.getElementById('closedTrackOrdersBtn'),
  storefrontMainWrapper: document.getElementById('storefrontMainWrapper'),
  heroSection: document.getElementById('heroSection'),
  trustStrip: document.getElementById('trustStrip'),
  categoryVisualSection: document.getElementById('categoryVisualSection'),
  categoryVisualGrid: document.getElementById('categoryVisualGrid'),
  refreshCatalogBtn: document.getElementById('refreshCatalogBtn'),
  refreshCatalogIcon: document.getElementById('refreshCatalogIcon'),
  dealsSection: document.getElementById('dealsSection'),
  dealsCarouselShell: document.getElementById('dealsCarouselShell'),
  dealsTrack: document.getElementById('dealsTrack'),
  dealsPrevBtn: document.getElementById('dealsPrevBtn'),
  dealsNextBtn: document.getElementById('dealsNextBtn'),
  dealsDots: document.getElementById('dealsDots'),
  storeCatalog: document.getElementById('storeCatalog'),
  backToCategoriesBtn: document.getElementById('backToCategoriesBtn'),
  catalogHeading: document.getElementById('catalogHeading'),
  catalogCountText: document.getElementById('catalogCountText'),
  productsGrid: document.getElementById('productsGrid'),
  utilitySupportLink: document.getElementById('utilitySupportLink'),
  footerDeliveryTag: document.getElementById('footerDeliveryTag'),
  footerSupportPhone: document.getElementById('footerSupportPhone'),
  footerCopySupportBtn: document.getElementById('footerCopySupportBtn'),
  footerWhatsAppLink: document.getElementById('footerWhatsAppLink'),
  productModalBackdrop: document.getElementById('productModalBackdrop'),
  pdpModalTitle: document.getElementById('pdpModalTitle'),
  pdpModalBody: document.getElementById('pdpModalBody'),
  pdpCloseBtn: document.getElementById('pdpCloseBtn'),
  myOrdersBackdrop: document.getElementById('myOrdersBackdrop'),
  myOrdersCloseBtn: document.getElementById('myOrdersCloseBtn'),
  myOrdersLookupForm: document.getElementById('myOrdersLookupForm'),
  myOrdersPhoneInput: document.getElementById('myOrdersPhoneInput'),
  myOrdersList: document.getElementById('myOrdersList'),
  iosInstallBackdrop: document.getElementById('iosInstallBackdrop'),
  iosInstallCloseBtn: document.getElementById('iosInstallCloseBtn'),
  iosInstallDoneBtn: document.getElementById('iosInstallDoneBtn'),
  cartDrawerBackdrop: document.getElementById('cartDrawerBackdrop'),
  cartCloseBtn: document.getElementById('cartCloseBtn'),
  stepPill1: document.getElementById('stepPill1'),
  stepPill2: document.getElementById('stepPill2'),
  stepPill3: document.getElementById('stepPill3'),
  drawerBody: document.getElementById('drawerBody'),
  drawerFooter: document.getElementById('drawerFooter'),
  offlineBanner: document.getElementById('offlineBanner'),
  toastContainer: document.getElementById('toastContainer'),
};

function detectInstalledPwa() {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true
  );
}

function isIosDevice() {
  return /iphone|ipad|ipod/i.test(window.navigator.userAgent);
}

function showToast(message, type = 'default') {
  const node = document.createElement('div');
  node.className = `toast-item ${type}`;
  node.textContent = message;
  el.toastContainer.appendChild(node);
  setTimeout(() => {
    node.remove();
  }, 3200);
}

async function copyText(text, btnEl = null) {
  try {
    await navigator.clipboard.writeText(text);
    if (btnEl) {
      const orig = btnEl.textContent;
      btnEl.textContent = 'تم النسخ ✓';
      setTimeout(() => {
        btnEl.textContent = orig;
      }, 1500);
    }
    showToast('تم النسخ إلى الحافظة', 'success');
  } catch {
    showToast('تعذر النسخ التلقائي', 'error');
  }
}

function loadCart() {
  try {
    const raw = localStorage.getItem(CART_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveCart(broadcast = true) {
  localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(state.cart));
  updateCartBadge();
  if (broadcast) {
    syncChannel.postMessage({ type: 'cart-updated', cart: state.cart });
  }
}

function updateCartBadge() {
  const count = state.cart.reduce((sum, it) => sum + Number(it.quantity || 0), 0);
  el.cartCountBadge.textContent = String(count);
}

function popCartButton() {
  if (!el.cartOpenBtn) return;
  el.cartOpenBtn.classList.remove('cart-pop');
  void el.cartOpenBtn.offsetWidth;
  el.cartOpenBtn.classList.add('cart-pop');
  setTimeout(() => {
    el.cartOpenBtn.classList.remove('cart-pop');
  }, 540);
}

function animateFlyToCart(sourceImgEl, fallbackImgUrl = STORE_CONFIG.logoUrl, fallbackAnchorEl = null) {
  if (!el.cartOpenBtn) return;

  let srcRect = sourceImgEl ? sourceImgEl.getBoundingClientRect() : null;
  if ((!srcRect || !srcRect.width || !srcRect.height) && fallbackAnchorEl) {
    srcRect = fallbackAnchorEl.getBoundingClientRect();
  }
  const cartRect = el.cartOpenBtn.getBoundingClientRect();
  if (!srcRect || !srcRect.width || !srcRect.height || !cartRect.width) {
    popCartButton();
    return;
  }

  const size = Math.min(Math.max(srcRect.width * 0.8, 76), 140);
  const startLeft = srcRect.left + (srcRect.width - size) / 2;
  const startTop = srcRect.top + (srcRect.height - size) / 2;

  const clone = document.createElement('img');
  clone.src = (sourceImgEl && (sourceImgEl.currentSrc || sourceImgEl.src)) || fallbackImgUrl || STORE_CONFIG.logoUrl;
  clone.alt = '';
  clone.className = 'fly-cart-clone';
  clone.referrerPolicy = 'no-referrer';
  clone.style.left = `${startLeft}px`;
  clone.style.top = `${startTop}px`;
  clone.style.width = `${size}px`;
  clone.style.height = `${size}px`;
  document.body.appendChild(clone);
  void clone.offsetWidth;

  const targetX = cartRect.left + cartRect.width / 2;
  const targetY = cartRect.top + cartRect.height / 2;
  const dx = targetX - (startLeft + size / 2);
  const dy = targetY - (startTop + size / 2);

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    clone.remove();
    popCartButton();
  };

  if (typeof clone.animate === 'function') {
    const anim = clone.animate(
      [
        {
          transform: 'translate3d(0, 0, 0) scale(1) rotate(0deg)',
          opacity: 1,
        },
        {
          transform: `translate3d(${dx * 0.14}px, ${Math.min(dy * 0.15, 0) - 44}px, 0) scale(1.06) rotate(-5deg)`,
          opacity: 1,
          offset: 0.18,
        },
        {
          transform: `translate3d(${dx * 0.56}px, ${dy * 0.42 - 78}px, 0) scale(0.58) rotate(-14deg)`,
          opacity: 0.96,
          offset: 0.55,
        },
        {
          transform: `translate3d(${dx * 0.9}px, ${dy * 0.9}px, 0) scale(0.24) rotate(-22deg)`,
          opacity: 0.88,
          offset: 0.88,
        },
        {
          transform: `translate3d(${dx}px, ${dy}px, 0) scale(0.1) rotate(-26deg)`,
          opacity: 0.25,
        },
      ],
      {
        duration: 840,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        fill: 'forwards',
      },
    );
    anim.onfinish = cleanup;
    setTimeout(cleanup, 940);
  } else {
    cleanup();
  }
}

function getSavedOrderCodes() {
  try {
    const raw = localStorage.getItem(ORDERS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveOrderCode(orderCode) {
  const codes = getSavedOrderCodes();
  if (!codes.includes(orderCode)) {
    codes.unshift(orderCode);
    localStorage.setItem(ORDERS_STORAGE_KEY, JSON.stringify(codes.slice(0, 50)));
  }
}

// --- API Fetching ---

async function fetchSettings() {
  try {
    const res = await fetch('/api/settings');
    if (!res.ok) return;
    const data = await res.json();
    const prev = state.settings;
    const next = { ...prev, ...data };
    const meta = {
      isOpenChanged: prev.isOpen !== next.isOpen,
      deliveryFeeChanged: Number(prev.deliveryFee) !== Number(next.deliveryFee),
      transferChanged: prev.transferNumber !== next.transferNumber,
    };
    state.settings = next;
    renderSettingsState(meta);
  } catch {
    // Offline or transient failure
  }
}

async function fetchCatalog(fresh = false) {
  if (fresh) {
    el.refreshCatalogIcon.classList.add('spin');
    el.refreshCatalogBtn.disabled = true;
  }
  try {
    const res = await fetch(`/api/products${fresh ? '?fresh=1' : ''}`);
    if (!res.ok) throw new Error('تعذر تحميل المنتجات');
    const data = await res.json();
    state.categories = Array.isArray(data.categories) ? data.categories : [];
    state.products = Array.isArray(data.products) ? data.products : [];
    renderCategories();
    renderProducts();
    handleInitialProductSlug();
    if (fresh) showToast('تم تحديث قائمة المنتجات بنجاح', 'success');
  } catch (err) {
    el.catalogCountText.textContent = 'تعذر تحميل المنتجات حالياً';
    el.productsGrid.innerHTML = `<div class="empty-state-box">تعذر تحميل المنتجات. يرجى الضغط على تحديث.</div>`;
    if (fresh) showToast(err.message, 'error');
  } finally {
    if (fresh) {
      el.refreshCatalogIcon.classList.remove('spin');
      el.refreshCatalogBtn.disabled = false;
    }
  }
}

async function fetchDeals() {
  try {
    const res = await fetch('/api/deals');
    if (!res.ok) return;
    const data = await res.json();
    state.deals = Array.isArray(data.deals) ? data.deals : [];
    pruneExpiredDealsLocally();
    renderDeals();
  } catch {
    // Ignored
  }
}

function pruneExpiredDealsLocally() {
  const now = Date.now();
  const active = state.deals.filter((d) => new Date(d.expiresAt).getTime() > now);
  if (active.length !== state.deals.length) {
    state.deals = active;
    if (state.dealIndex >= state.deals.length) state.dealIndex = 0;
    renderDeals();
  }
}

// --- Render Settings / Closed Mode ---

function renderSettingsState(meta = { isOpenChanged: true, deliveryFeeChanged: true, transferChanged: true }) {
  const s = state.settings;
  const support = s.supportNumber || STORE_CONFIG.defaultSupportPhone;
  if (el.utilitySupportLink) {
    el.utilitySupportLink.textContent = support;
    el.utilitySupportLink.href = `tel:${support}`;
  }
  el.footerSupportPhone.textContent = support;
  el.footerWhatsAppLink.href = formatWhatsAppLink(support, 'مرحباً، أحتاج مساعدة بخصوص طلب من متجر خالد الصالح');
  el.footerDeliveryTag.innerHTML = `رسوم التوصيل: ${formatMoneyHtml(s.deliveryFee)} | الاستلام من الفرع: مجاناً`;

  if (!s.isOpen) {
    el.closedAlertBanner.hidden = false;
    el.closedAlertBanner.textContent = `المتجر مغلق حالياً — يفتح في ${s.openTime} · موعد الإغلاق ${s.closeTime}`;
    el.storeClosedSection.hidden = false;
    el.storefrontMainWrapper.hidden = true;
    el.closedOpenTime.textContent = s.openTime || '09:00';
    el.closedCloseTime.textContent = s.closeTime || '23:59';
    el.closedCustomerNote.textContent = s.customerNote || 'نستقبل طلباتكم يومياً خلال ساعات العمل الموضحة أدناه.';
  } else {
    el.closedAlertBanner.hidden = true;
    el.storeClosedSection.hidden = true;
    el.storefrontMainWrapper.hidden = false;
  }

  if (!state.drawerOpen) return;

  // Never destroy form DOM while user is on Step 2 or Step 3
  if (state.checkoutStep === 2) {
    const submitBtn = document.getElementById('submitOrderBtn');
    if (submitBtn) {
      submitBtn.disabled = state.isSubmittingOrder || !s.isOpen;
    }
    const transferEl = document.getElementById('coTransferNumberValue');
    if (transferEl && meta.transferChanged) {
      transferEl.textContent = s.transferNumber || STORE_CONFIG.defaultTransferPhone;
    }
    const invoiceWrap = document.getElementById('coInvoiceWrap');
    if (invoiceWrap && meta.deliveryFeeChanged) {
      invoiceWrap.innerHTML = renderInvoiceHtml(getCartTotals());
    }
    return;
  }

  if (state.checkoutStep === 1 && (meta.isOpenChanged || meta.deliveryFeeChanged)) {
    renderDrawer();
  }
}

// --- Store View Switching & Categories Grid ---

function triggerViewEnter(element) {
  if (!element) return;
  element.classList.remove('view-enter');
  void element.offsetWidth;
  element.classList.add('view-enter');
}

function isCatalogViewActive() {
  const hasSearch = normalizeDigits(state.searchQuery).trim().length > 0;
  return state.activeCategory !== null || hasSearch;
}

function updateStoreViewVisibility(animateSection = false) {
  const inCatalog = isCatalogViewActive();

  if (el.heroSection) el.heroSection.hidden = inCatalog;
  if (el.trustStrip) el.trustStrip.hidden = inCatalog;

  if (inCatalog) {
    el.categoryVisualSection.hidden = true;
    el.dealsSection.hidden = true;
    if (el.storeCatalog) {
      el.storeCatalog.hidden = false;
      if (animateSection) triggerViewEnter(el.storeCatalog);
    }
  } else {
    el.categoryVisualSection.hidden = state.categories.length === 0;
    if (animateSection && !el.categoryVisualSection.hidden) {
      triggerViewEnter(el.categoryVisualSection);
    }
    el.dealsSection.hidden = !state.deals || state.deals.length === 0;
    if (el.storeCatalog) el.storeCatalog.hidden = true;
  }
}

function returnToCategories({ scrollToCategories = true, pushHistory = true } = {}) {
  state.activeCategory = null;
  state.searchQuery = '';
  el.searchInput.value = '';
  el.searchClearBtn.hidden = true;
  if (pushHistory && window.location.pathname === '/') {
    window.history.pushState({ category: null }, '', '/');
  }
  renderCategories();
  renderProducts(true);
  if (scrollToCategories && el.categoryVisualSection && !el.categoryVisualSection.hidden) {
    el.categoryVisualSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } else {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
}

function renderCategories() {
  if (state.categories.length > 0) {
    el.categoryVisualGrid.innerHTML = state.categories
      .map(
        (cat, idx) => `
        <button
          type="button"
          class="category-visual-card ${state.activeCategory === cat.name ? 'active' : ''}"
          data-category="${escapeHtml(cat.name)}"
          style="--stagger-delay:${Math.min(idx, 12) * 65}ms;"
        >
          <img
            src="${escapeHtml(cat.logo || STORE_CONFIG.logoUrl)}"
            alt="${escapeHtml(cat.name)}"
            class="category-visual-img"
            referrerpolicy="no-referrer"
            onerror="this.src='${STORE_CONFIG.logoUrl}'"
          />
          <div>
            <div class="category-visual-title">${escapeHtml(cat.name)}</div>
            <div class="category-visual-meta tabular-nums">${cat.count} منتج</div>
          </div>
        </button>
      `,
      )
      .join('');

    el.categoryVisualGrid.querySelectorAll('.category-visual-card').forEach((card) => {
      card.addEventListener('click', () => {
        state.activeCategory = card.dataset.category || null;
        if (window.location.pathname === '/') {
          window.history.pushState({ category: state.activeCategory }, '', '/');
        }
        renderCategories();
        renderProducts(true);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    });
  }

  updateStoreViewVisibility(false);
}

// --- Featured Deals Carousel with GPU translate3d Swipe Physics ---

function renderDeals() {
  if (!state.deals || state.deals.length === 0) {
    el.dealsSection.hidden = true;
    return;
  }

  el.dealsSection.hidden = isCatalogViewActive();
  if (state.dealIndex >= state.deals.length) state.dealIndex = 0;

  el.dealsTrack.style.direction = 'ltr';
  el.dealsTrack.innerHTML = state.deals
    .map(
      (deal) => `
      <div class="deal-slide" dir="rtl">
        <div class="deal-image-box">
          <img
            src="${escapeHtml(deal.imageUrl || STORE_CONFIG.logoUrl)}"
            alt="${escapeHtml(deal.name)}"
            referrerpolicy="no-referrer"
            onerror="this.src='${STORE_CONFIG.logoUrl}'"
          />
        </div>
        <div class="deal-content">
          <span class="deal-kicker">عرض اليوم الحصري</span>
          <h3 class="deal-title">${escapeHtml(deal.name)}</h3>
          <p class="deal-desc">${escapeHtml(deal.description)}</p>
          <div class="deal-footer-row">
            <div class="deal-price-group tabular-nums">
              <span class="deal-price-now">${formatMoneyHtml(deal.price)}</span>
              <span class="deal-price-old">بدلاً من ${formatMoneyHtml(deal.originalPrice)}</span>
            </div>
            <button
              type="button"
              class="btn deal-cta-btn"
              data-order-deal="${escapeHtml(deal.id)}"
            >
              اطلب العرض الآن
            </button>
          </div>
        </div>
      </div>
    `,
    )
    .join('');

  const multi = state.deals.length > 1;
  el.dealsPrevBtn.hidden = !multi;
  el.dealsNextBtn.hidden = !multi;
  el.dealsDots.hidden = !multi;

  if (multi) {
    el.dealsDots.innerHTML = state.deals
      .map(
        (_, i) =>
          `<button type="button" class="carousel-dot ${i === state.dealIndex ? 'active' : ''}" data-deal-dot="${i}" aria-label="عرض ${i + 1}"></button>`,
      )
      .join('');

    el.dealsDots.querySelectorAll('.carousel-dot').forEach((dot) => {
      dot.addEventListener('click', () => {
        state.dealIndex = Number(dot.dataset.dealDot);
        updateDealsTransform();
      });
    });
  }

  el.dealsTrack.querySelectorAll('[data-order-deal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const dealId = btn.dataset.orderDeal;
      const deal = state.deals.find((d) => d.id === dealId);
      if (!deal) return;
      addItemToCart({
        id: `deal-${deal.id}`,
        name: `${deal.name} (عرض اليوم)`,
        price: deal.price,
        image: deal.imageUrl,
        category: 'عروض اليوم',
      }, 1);
      state.checkoutStep = 2;
      openDrawer();
    });
  });

  updateDealsTransform();
}

function updateDealsTransform() {
  el.dealsTrack.style.transition = 'transform 0.42s cubic-bezier(0.22, 1, 0.36, 1)';
  el.dealsTrack.style.transform = `translate3d(-${state.dealIndex * 100}%, 0, 0)`;
  el.dealsDots.querySelectorAll('.carousel-dot').forEach((dot, i) => {
    dot.classList.toggle('active', i === state.dealIndex);
  });
}

function attachSwipePhysics(trackEl, getCount, getIndex, setIndex, onUpdate) {
  let startX = 0;
  let startY = 0;
  let startTime = 0;
  let dragging = false;
  let axisLocked = null;
  let pointerId = null;

  trackEl.addEventListener('pointerdown', (e) => {
    if (getCount() <= 1 || e.target.closest('button')) return;
    pointerId = e.pointerId;
    startX = e.clientX;
    startY = e.clientY;
    startTime = performance.now();
    dragging = true;
    axisLocked = null;
    trackEl.style.transition = 'none';
    try {
      trackEl.setPointerCapture(pointerId);
    } catch {
      // Ignored
    }
  });

  trackEl.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;

    if (!axisLocked) {
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
      axisLocked = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
    }
    if (axisLocked === 'y') return;

    const width = trackEl.clientWidth || 1;
    const idx = getIndex();
    const maxIdx = getCount() - 1;
    let deltaPx = dx;

    // Rubber-band edge resistance
    if ((idx === 0 && dx > 0) || (idx === maxIdx && dx < 0)) {
      deltaPx = dx * 0.28;
    }

    const baseOffsetPx = -idx * width;
    trackEl.style.transform = `translate3d(${baseOffsetPx + deltaPx}px, 0, 0)`;
  });

  function finishDrag(e) {
    if (!dragging) return;
    dragging = false;
    try {
      if (pointerId !== null) trackEl.releasePointerCapture(pointerId);
    } catch {
      // Ignored
    }
    pointerId = null;

    if (axisLocked !== 'x') {
      onUpdate();
      return;
    }

    const dx = e.clientX - startX;
    const dt = Math.max(16, performance.now() - startTime);
    const velocity = Math.abs(dx) / dt;
    const width = trackEl.clientWidth || 1;
    const count = getCount();
    let idx = getIndex();

    if (dx < -width * 0.2 || (dx < -25 && velocity > 0.35)) {
      idx = Math.min(count - 1, idx + 1);
    } else if (dx > width * 0.2 || (dx > 25 && velocity > 0.35)) {
      idx = Math.max(0, idx - 1);
    }

    setIndex(idx);
    onUpdate();
  }

  trackEl.addEventListener('pointerup', finishDrag);
  trackEl.addEventListener('pointercancel', finishDrag);
}

attachSwipePhysics(
  el.dealsTrack,
  () => state.deals.length,
  () => state.dealIndex,
  (i) => {
    state.dealIndex = i;
  },
  updateDealsTransform,
);

el.dealsPrevBtn.addEventListener('click', () => {
  if (state.deals.length <= 1) return;
  state.dealIndex = (state.dealIndex - 1 + state.deals.length) % state.deals.length;
  updateDealsTransform();
});

el.dealsNextBtn.addEventListener('click', () => {
  if (state.deals.length <= 1) return;
  state.dealIndex = (state.dealIndex + 1) % state.deals.length;
  updateDealsTransform();
});

// --- Product Filtering & Grid Rendering ---

function getFilteredProducts() {
  const q = normalizeDigits(state.searchQuery).trim().toLowerCase();
  return state.products.filter((p) => {
    if (state.activeCategory !== null && p.category !== state.activeCategory) return false;
    if (q) {
      const hay = `${p.name} ${p.category} ${p.description}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderProducts(animateSection = false) {
  updateStoreViewVisibility(animateSection);

  const rawQuery = state.searchQuery.trim();
  const hasSearch = normalizeDigits(rawQuery).length > 0;
  if (state.activeCategory === null && !hasSearch) {
    return;
  }

  const items = getFilteredProducts();
  if (state.activeCategory && hasSearch) {
    el.catalogHeading.textContent = `${state.activeCategory} — نتائج البحث`;
  } else if (state.activeCategory) {
    el.catalogHeading.textContent = state.activeCategory;
  } else {
    el.catalogHeading.textContent = `نتائج البحث: "${rawQuery}"`;
  }
  el.catalogCountText.textContent = `عرض ${items.length} منتج`;

  if (items.length === 0) {
    el.productsGrid.innerHTML = `<div class="empty-state-box">لا توجد منتجات مطابقة لبحثك حالياً.</div>`;
    return;
  }

  el.productsGrid.innerHTML = items
    .map((p, index) => {
      const imgs = p.images && p.images.length > 0 ? p.images : [p.image || STORE_CONFIG.logoUrl];
      const multi = imgs.length > 1;
      return `
        <article class="product-card" data-product-id="${escapeHtml(p.id)}" style="--stagger-delay:${Math.min(index, 12) * 65}ms;">
          <div class="card-media" data-open-pdp="${escapeHtml(p.id)}">
            <div class="card-gallery-track" style="direction:ltr;" data-gallery-idx="0">
              ${imgs
                .map(
                  (imgUrl) => `
                <div class="card-gallery-slide">
                  <img
                    src="${escapeHtml(imgUrl)}"
                    alt="${escapeHtml(p.name)}"
                    loading="lazy"
                    referrerpolicy="no-referrer"
                    onerror="this.src='${STORE_CONFIG.logoUrl}'"
                  />
                </div>
              `,
                )
                .join('')}
            </div>
            ${
              multi
                ? `
              <button type="button" class="card-gallery-arrow prev" data-card-prev="${escapeHtml(p.id)}" aria-label="السابق">‹</button>
              <button type="button" class="card-gallery-arrow next" data-card-next="${escapeHtml(p.id)}" aria-label="التالي">›</button>
              <div class="card-gallery-dots">
                ${imgs.map((_, i) => `<button type="button" class="card-gallery-dot ${i === 0 ? 'active' : ''}" data-card-dot="${i}" aria-label="صورة ${i + 1}"></button>`).join('')}
              </div>
            `
                : ''
            }
          </div>
          <div class="card-body">
            <div class="card-category-text">${escapeHtml(p.category)}</div>
            <h3 class="card-title" data-open-pdp="${escapeHtml(p.id)}">${escapeHtml(p.name)}</h3>
            <p class="card-desc">${escapeHtml(p.description || 'منتج طازج عالي الجودة متوفر للطلب الفوري')}</p>
            <div class="card-footer">
              <span class="card-price tabular-nums">${formatMoneyHtml(p.price)}</span>
              <div class="card-actions">
                <button type="button" class="btn btn-amber card-add-btn" data-add-cart="${escapeHtml(p.id)}">+ أضف</button>
                <button type="button" class="btn btn-primary card-buy-btn" data-buy-now="${escapeHtml(p.id)}">اطلب الآن</button>
              </div>
            </div>
          </div>
        </article>
      `;
    })
    .join('');

  // Bind events on product cards
  el.productsGrid.querySelectorAll('.product-card').forEach((card) => {
    const track = card.querySelector('.card-gallery-track');
    const slides = track ? track.querySelectorAll('.card-gallery-slide').length : 1;
    let idx = 0;

    const updateCardGallery = () => {
      if (!track) return;
      track.style.transition = 'transform 0.36s cubic-bezier(0.22, 1, 0.36, 1)';
      track.style.transform = `translate3d(-${idx * 100}%, 0, 0)`;
      if (track) track.dataset.galleryIdx = String(idx);
      card.querySelectorAll('.card-gallery-dot').forEach((d, i) => d.classList.toggle('active', i === idx));
    };

    if (track && slides > 1) {
      attachSwipePhysics(
        track,
        () => slides,
        () => idx,
        (next) => {
          idx = next;
        },
        updateCardGallery,
      );
      card.querySelector('[data-card-prev]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        idx = (idx - 1 + slides) % slides;
        updateCardGallery();
      });
      card.querySelector('[data-card-next]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        idx = (idx + 1) % slides;
        updateCardGallery();
      });
      card.querySelectorAll('.card-gallery-dot').forEach((dot) => {
        dot.addEventListener('click', (e) => {
          e.stopPropagation();
          idx = Number(dot.dataset.cardDot);
          updateCardGallery();
        });
      });
    }
  });

  el.productsGrid.querySelectorAll('[data-open-pdp]').forEach((node) => {
    node.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      const p = state.products.find((item) => item.id === node.dataset.openPdp);
      if (p) openProductModal(p, true);
    });
  });

  el.productsGrid.querySelectorAll('[data-add-cart]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = state.products.find((item) => item.id === btn.dataset.addCart);
      if (!p) return;
      const card = btn.closest('.product-card');
      const track = card?.querySelector('.card-gallery-track');
      const activeIdx = Number(track?.dataset.galleryIdx || 0);
      const slideImgs = card ? card.querySelectorAll('.card-gallery-slide img') : [];
      const sourceImg = slideImgs[activeIdx] || slideImgs[0] || null;
      animateFlyToCart(sourceImg, p.image, btn);
      addItemToCart(p, 1);
      const orig = btn.textContent;
      btn.textContent = 'تمت الإضافة ✓';
      setTimeout(() => {
        btn.textContent = orig;
      }, 1100);
    });
  });

  el.productsGrid.querySelectorAll('[data-buy-now]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = state.products.find((item) => item.id === btn.dataset.buyNow);
      if (!p) return;
      addItemToCart(p, 1);
      state.checkoutStep = 2;
      openDrawer();
    });
  });
}

// --- Product Detail Modal & Clean URL Routing ---

function openProductModal(product, pushHistory = true) {
  state.pdpProduct = product;
  state.pdpQty = 1;
  state.pdpImageIndex = 0;

  if (pushHistory && product.slug) {
    const targetUrl = `/${encodeURIComponent(product.slug)}`;
    if (window.location.pathname !== targetUrl) {
      window.history.pushState({ productSlug: product.slug }, '', targetUrl);
    }
  }

  renderProductModal();
  el.productModalBackdrop.classList.add('open');
  el.productModalBackdrop.setAttribute('aria-hidden', 'false');
}

function closeProductModal(pushHistory = true) {
  state.pdpProduct = null;
  el.productModalBackdrop.classList.remove('open');
  el.productModalBackdrop.setAttribute('aria-hidden', 'true');
  if (pushHistory && window.location.pathname !== '/') {
    window.history.pushState({}, '', '/');
  }
}

function handleInitialProductSlug() {
  const pathSlug = decodeURIComponent(window.location.pathname.replace(/^\/+|\/+$/g, ''));
  if (!pathSlug) return;
  const matched = state.products.find((p) => p.slug === pathSlug);
  if (matched && !state.pdpProduct) {
    openProductModal(matched, false);
  }
}

window.addEventListener('popstate', (e) => {
  const pathSlug = decodeURIComponent(window.location.pathname.replace(/^\/+|\/+$/g, ''));
  if (!pathSlug) {
    closeProductModal(false);
    const nextCat = e.state && typeof e.state.category === 'string' ? e.state.category : null;
    if (nextCat !== state.activeCategory) {
      state.activeCategory = nextCat;
      renderCategories();
      renderProducts(true);
    }
    return;
  }
  const matched = state.products.find((p) => p.slug === pathSlug);
  if (matched) openProductModal(matched, false);
});

function renderProductModal() {
  const p = state.pdpProduct;
  if (!p) return;
  const imgs = p.images && p.images.length > 0 ? p.images : [p.image || STORE_CONFIG.logoUrl];
  const currentImg = imgs[state.pdpImageIndex] || imgs[0];
  const shareUrl = `${window.location.origin}/${encodeURIComponent(p.slug)}`;

  el.pdpModalTitle.textContent = p.name;
  el.pdpModalBody.innerHTML = `
    <div class="pdp-grid">
      <div>
        <div class="pdp-main-img-box">
          <img
            src="${escapeHtml(currentImg)}"
            alt="${escapeHtml(p.name)}"
            referrerpolicy="no-referrer"
            onerror="this.src='${STORE_CONFIG.logoUrl}'"
          />
        </div>
        ${
          imgs.length > 1
            ? `<div class="pdp-thumbs">
              ${imgs
                .map(
                  (img, idx) => `
                <button type="button" class="pdp-thumb-btn ${idx === state.pdpImageIndex ? 'active' : ''}" data-pdp-thumb="${idx}">
                  <img src="${escapeHtml(img)}" alt="" referrerpolicy="no-referrer" onerror="this.src='${STORE_CONFIG.logoUrl}'" />
                </button>
              `,
                )
                .join('')}
            </div>`
            : ''
        }
      </div>

      <div style="display:flex;flex-direction:column;gap:12px;">
        <div style="font-size:0.85rem;font-weight:700;color:var(--brand-forest);">${escapeHtml(p.category)}</div>
        <h4 style="margin:0;font-size:1.3rem;font-weight:800;">${escapeHtml(p.name)}</h4>
        <div class="tabular-nums" style="font-size:1.45rem;font-weight:800;color:var(--brand-forest);">
          ${formatMoneyHtml(p.price)}
        </div>
        <p style="margin:0;color:var(--text-secondary);font-size:0.93rem;">
          ${escapeHtml(p.description || 'منتج طازج عالي الجودة من خالد الصالح - ماركت.')}
        </p>

        <div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap;margin-top:6px;">
          <div class="qty-stepper">
            <button type="button" class="qty-btn" id="pdpQtyMinus">−</button>
            <span class="qty-val tabular-nums" id="pdpQtyVal">${state.pdpQty}</span>
            <button type="button" class="qty-btn" id="pdpQtyPlus">+</button>
          </div>
          <div class="tabular-nums" style="font-weight:800;color:var(--text-secondary);">
            الإجمالي: <span style="color:var(--brand-forest);">${formatMoneyHtml(p.price * state.pdpQty)}</span>
          </div>
        </div>

        <div style="display:flex;gap:10px;margin-top:8px;">
          <button type="button" class="btn btn-amber" id="pdpAddBtn" style="flex:1;">أضف إلى السلة</button>
          <button type="button" class="btn btn-primary" id="pdpBuyBtn" style="flex:1;">شراء الآن</button>
        </div>

        <div class="share-link-box">
          <input type="text" class="share-link-input" readonly value="${escapeHtml(shareUrl)}" aria-label="رابط المنتج" />
          <button type="button" class="btn btn-outline" id="pdpCopyShareBtn" style="min-height:38px;">نسخ الرابط</button>
        </div>
      </div>
    </div>
  `;

  el.pdpModalBody.querySelectorAll('[data-pdp-thumb]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.pdpImageIndex = Number(btn.dataset.pdpThumb);
      renderProductModal();
    });
  });

  document.getElementById('pdpQtyMinus').addEventListener('click', () => {
    state.pdpQty = Math.max(1, state.pdpQty - 1);
    renderProductModal();
  });
  document.getElementById('pdpQtyPlus').addEventListener('click', () => {
    state.pdpQty = Math.min(99, state.pdpQty + 1);
    renderProductModal();
  });
  document.getElementById('pdpAddBtn').addEventListener('click', () => {
    const pdpImg = el.pdpModalBody.querySelector('.pdp-main-img-box img');
    animateFlyToCart(pdpImg, currentImg, document.getElementById('pdpAddBtn'));
    addItemToCart(p, state.pdpQty);
    showToast(`تمت إضافة ${p.name} إلى السلة`, 'success');
    closeProductModal(true);
  });
  document.getElementById('pdpBuyBtn').addEventListener('click', () => {
    addItemToCart(p, state.pdpQty);
    closeProductModal(true);
    state.checkoutStep = 2;
    openDrawer();
  });
  document.getElementById('pdpCopyShareBtn').addEventListener('click', (e) => {
    copyText(shareUrl, e.currentTarget);
  });
}

// --- Cart & 3-Step Slide-Over Checkout Drawer ---

function addItemToCart(item, qty = 1) {
  const existing = state.cart.find((c) => c.id === item.id);
  if (existing) {
    existing.quantity = Math.min(99, existing.quantity + qty);
  } else {
    state.cart.push({
      id: item.id,
      name: item.name,
      price: Number(item.price),
      image: item.image || STORE_CONFIG.logoUrl,
      category: item.category || '',
      quantity: Math.min(99, qty),
    });
  }
  saveCart();
}

function getCartTotals() {
  const subtotal = state.cart.reduce((sum, it) => sum + Number(it.price) * Number(it.quantity), 0);
  const deliveryFee =
    state.cart.length === 0 || state.fulfillmentType === 'pickup'
      ? 0
      : Number(state.settings.deliveryFee || 0);
  const grandTotal = subtotal + deliveryFee;
  return { subtotal, deliveryFee, grandTotal };
}

function openDrawer() {
  if (state.cart.length === 0 && state.checkoutStep !== 3) {
    state.checkoutStep = 1;
  }
  state.drawerOpen = true;
  renderDrawer();
  el.cartDrawerBackdrop.classList.add('open');
  el.cartDrawerBackdrop.setAttribute('aria-hidden', 'false');
}

function closeDrawer() {
  state.drawerOpen = false;
  el.cartDrawerBackdrop.classList.remove('open');
  el.cartDrawerBackdrop.setAttribute('aria-hidden', 'true');
}

function renderDrawer() {
  const step = state.checkoutStep;
  el.stepPill1.className = `drawer-step-pill ${step === 1 ? 'active' : step > 1 ? 'done' : ''}`;
  el.stepPill2.className = `drawer-step-pill ${step === 2 ? 'active' : step > 2 ? 'done' : ''}`;
  el.stepPill3.className = `drawer-step-pill ${step === 3 ? 'active' : ''}`;

  if (step === 1) renderStep1Cart();
  else if (step === 2) renderStep2Checkout();
  else renderStep3Confirm();
}

function renderFulfillmentToggleHtml() {
  const feeText = formatMoneyHtml(state.settings.deliveryFee);
  return `
    <div class="segmented-toggle" role="group" aria-label="طريقة الاستلام">
      <button type="button" class="segmented-btn ${state.fulfillmentType === 'delivery' ? 'active' : ''}" data-fulfillment="delivery">
        توصيل (${feeText})
      </button>
      <button type="button" class="segmented-btn ${state.fulfillmentType === 'pickup' ? 'active' : ''}" data-fulfillment="pickup">
        استلام من الفرع (مجاناً)
      </button>
    </div>
  `;
}

function bindFulfillmentToggle(container) {
  container.querySelectorAll('[data-fulfillment]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.fulfillmentType = btn.dataset.fulfillment === 'pickup' ? 'pickup' : 'delivery';
      renderDrawer();
    });
  });
}

function renderInvoiceHtml(totals) {
  return `
    <div class="invoice-box tabular-nums">
      <div class="invoice-row">
        <span>المجموع الفرعي</span>
        <strong>${formatMoneyHtml(totals.subtotal)}</strong>
      </div>
      <div class="invoice-row">
        <span>رسوم التوصيل (${state.fulfillmentType === 'pickup' ? 'استلام من الفرع' : 'توصيل'})</span>
        <strong>${totals.deliveryFee === 0 ? `مجاناً (0 <span class="currency-unit">${escapeHtml(STORE_CONFIG.currency)}</span>)` : formatMoneyHtml(totals.deliveryFee)}</strong>
      </div>
      <div class="invoice-row grand">
        <span>الإجمالي المطلوب</span>
        <span>${formatMoneyHtml(totals.grandTotal)}</span>
      </div>
    </div>
  `;
}

function renderStep1Cart() {
  if (state.cart.length === 0) {
    el.drawerBody.innerHTML = `
      <div class="empty-state-box" style="margin-top:24px;">
        <p style="margin:0 0 14px;font-weight:700;">سلة المشتريات فارغة حالياً</p>
        <button type="button" class="btn btn-primary" id="emptyCartBrowseBtn">تصفح المنتجات</button>
      </div>
    `;
    el.drawerFooter.innerHTML = '';
    document.getElementById('emptyCartBrowseBtn').addEventListener('click', closeDrawer);
    return;
  }

  const totals = getCartTotals();
  el.drawerBody.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
      <strong>المنتجات (${state.cart.reduce((s, i) => s + i.quantity, 0)})</strong>
      <button type="button" class="btn btn-ghost" id="clearCartBtn" style="color:#dc2626;min-height:32px;padding:4px 8px;">إفراغ السلة</button>
    </div>
    <div>
      ${state.cart
        .map(
          (item) => `
        <div class="cart-item-row">
          <img src="${escapeHtml(item.image)}" alt="${escapeHtml(item.name)}" class="cart-item-thumb" referrerpolicy="no-referrer" onerror="this.src='${STORE_CONFIG.logoUrl}'" />
          <div style="flex:1;min-width:0;">
            <div style="font-weight:700;font-size:0.92rem;">${escapeHtml(item.name)}</div>
            <div class="tabular-nums" style="color:var(--brand-forest);font-weight:800;font-size:0.88rem;">${formatMoneyHtml(item.price * item.quantity)}</div>
            <div style="display:flex;align-items:center;gap:8px;margin-top:6px;">
              <div class="qty-stepper" style="transform:scale(0.9);transform-origin:right;">
                <button type="button" class="qty-btn" data-cart-minus="${escapeHtml(item.id)}">−</button>
                <span class="qty-val tabular-nums">${item.quantity}</span>
                <button type="button" class="qty-btn" data-cart-plus="${escapeHtml(item.id)}">+</button>
              </div>
              <button type="button" class="btn btn-ghost" data-cart-remove="${escapeHtml(item.id)}" style="min-height:30px;padding:2px 8px;color:#dc2626;font-size:0.78rem;">حذف</button>
            </div>
          </div>
        </div>
      `,
        )
        .join('')}
    </div>
    <div style="margin-top:16px;">
      <label class="form-label">طريقة الاستلام</label>
      ${renderFulfillmentToggleHtml()}
      ${renderInvoiceHtml(totals)}
    </div>
  `;

  el.drawerFooter.innerHTML = `
    <button
      type="button"
      class="btn btn-primary"
      id="proceedCheckoutBtn"
      style="width:100%;"
      ${!state.settings.isOpen ? 'disabled' : ''}
    >
      ${state.settings.isOpen ? 'متابعة لإتمام الطلب' : 'المتجر مغلق حالياً'}
    </button>
  `;

  bindFulfillmentToggle(el.drawerBody);

  document.getElementById('clearCartBtn').addEventListener('click', () => {
    state.cart = [];
    saveCart();
    renderDrawer();
  });

  el.drawerBody.querySelectorAll('[data-cart-minus]').forEach((b) => {
    b.addEventListener('click', () => {
      const it = state.cart.find((c) => c.id === b.dataset.cartMinus);
      if (!it) return;
      if (it.quantity <= 1) state.cart = state.cart.filter((c) => c.id !== it.id);
      else it.quantity -= 1;
      saveCart();
      renderDrawer();
    });
  });

  el.drawerBody.querySelectorAll('[data-cart-plus]').forEach((b) => {
    b.addEventListener('click', () => {
      const it = state.cart.find((c) => c.id === b.dataset.cartPlus);
      if (!it) return;
      it.quantity = Math.min(99, it.quantity + 1);
      saveCart();
      renderDrawer();
    });
  });

  el.drawerBody.querySelectorAll('[data-cart-remove]').forEach((b) => {
    b.addEventListener('click', () => {
      state.cart = state.cart.filter((c) => c.id !== b.dataset.cartRemove);
      saveCart();
      renderDrawer();
    });
  });

  document.getElementById('proceedCheckoutBtn').addEventListener('click', () => {
    if (!state.settings.isOpen) return;
    state.checkoutStep = 2;
    renderDrawer();
  });
}

function renderStep2Checkout() {
  const totals = getCartTotals();
  const isPickup = state.fulfillmentType === 'pickup';
  const payOpts = Object.values(STORE_CONFIG.paymentAssets);
  const selectedPay = STORE_CONFIG.paymentAssets[state.paymentMethod] || STORE_CONFIG.paymentAssets.COD;
  const transferNumber = state.settings.transferNumber || STORE_CONFIG.defaultTransferPhone;

  el.drawerBody.innerHTML = `
    <div style="margin-bottom:14px;">
      <label class="form-label">طريقة الاستلام</label>
      ${renderFulfillmentToggleHtml()}
    </div>

    <div class="form-field">
      <label class="form-label" for="coName">الاسم بالكامل *</label>
      <input id="coName" type="text" class="form-input" placeholder="مثال: أحمد محمود" value="${escapeHtml(state.customerForm.name)}" />
    </div>

    <div class="form-field">
      <label class="form-label" for="coPhone">رقم الهاتف (واتساب / اتصال) *</label>
      <input id="coPhone" type="tel" class="form-input tabular-nums" placeholder="01xxxxxxxxx" value="${escapeHtml(state.customerForm.phone)}" />
    </div>

    ${
      isPickup
        ? `<div class="invoice-box" style="margin-bottom:14px;background:#ecfdf5;border:1px solid #a7f3d0;">
             <strong>استلام من الفرع (مجاناً)</strong>
             <span style="font-size:0.84rem;color:var(--text-secondary);">سيتم تجهيز طلبك للاستلام المباشر من فرع خالد الصالح - ماركت بدون رسوم توصيل.</span>
           </div>`
        : `<div class="form-field">
             <label class="form-label" for="coAddress">عنوان التوصيل بالتفصيل *</label>
             <textarea id="coAddress" rows="2" class="form-textarea" placeholder="الشارع، رقم العمارة، الدور، الشقة، وعلامة مميزة...">${escapeHtml(state.customerForm.address)}</textarea>
           </div>`
    }

    <div class="form-field">
      <label class="form-label" for="coNotes">ملاحظات إضافية (اختياري)</label>
      <input id="coNotes" type="text" class="form-input" placeholder="${isPickup ? 'مثال: موعد الحضور للاستلام أو ملاحظة على الأصناف' : 'مثال: الاتصال قبل الوصول'}" value="${escapeHtml(state.customerForm.notes)}" />
    </div>

    <div class="form-field">
      <label class="form-label">طريقة الدفع *</label>
      <div class="payment-methods-grid">
        ${payOpts
          .map((pm) => {
            const label =
              pm.id === 'COD'
                ? isPickup
                  ? 'الدفع نقداً عند الاستلام من الفرع'
                  : 'الدفع نقداً عند الاستلام'
                : pm.label;
            return `
            <div class="payment-option-card ${state.paymentMethod === pm.id ? 'selected' : ''}" data-pay-method="${pm.id}" role="button" tabindex="0">
              ${
                pm.logo
                  ? `<img src="${escapeHtml(pm.logo)}" alt="${escapeHtml(pm.label)}" class="payment-logo-img" referrerpolicy="no-referrer" />`
                  : `<span style="width:44px;text-align:center;font-weight:800;color:var(--brand-forest);">نقداً</span>`
              }
              <strong style="flex:1;font-size:0.9rem;">${escapeHtml(label)}</strong>
              <span>${state.paymentMethod === pm.id ? '✓' : ''}</span>
            </div>
          `;
          })
          .join('')}
      </div>
    </div>

    ${
      selectedPay.electronic
        ? `
      <div class="electronic-transfer-box">
        <div style="font-weight:800;margin-bottom:6px;color:var(--brand-forest);">بيانات التحويل عبر ${escapeHtml(selectedPay.label)}</div>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;background:#fff;padding:8px 10px;border-radius:8px;border:1px solid #bbf7d0;margin-bottom:8px;">
          <div>
            <div style="font-size:0.75rem;color:var(--text-muted);">رقم التحويل الموحد</div>
            <strong id="coTransferNumberValue" class="tabular-nums" style="font-size:1.05rem;">${escapeHtml(transferNumber)}</strong>
          </div>
          <button type="button" class="btn btn-outline" id="copyTransferNumBtn" style="min-height:34px;padding:4px 10px;font-size:0.8rem;">نسخ الرقم</button>
        </div>
        <div class="tabular-nums" style="font-size:0.88rem;font-weight:700;margin-bottom:10px;">
          المبلغ المطلوب تحويله: <strong style="color:var(--brand-forest);">${formatMoneyHtml(totals.grandTotal)}</strong>
        </div>

        <div class="form-field">
          <label class="form-label" for="coSenderWallet">رقم المحفظة / حساب إنستا باي المحول منه *</label>
          <input id="coSenderWallet" type="tel" class="form-input tabular-nums" placeholder="01xxxxxxxxx" value="${escapeHtml(state.customerForm.senderWalletPhone)}" />
        </div>

        <div class="form-field" style="margin-bottom:0;">
          <label class="form-label" for="coReceiptFile">صورة إيصال التحويل (إجباري) *</label>
          <input id="coReceiptFile" type="file" accept="image/*" class="form-input" />
          ${
            state.customerForm.receiptImage
              ? `
            <div class="receipt-upload-preview">
              <img src="${escapeHtml(state.customerForm.receiptImage)}" alt="معاينة الإيصال" />
              <button type="button" class="btn btn-ghost" id="removeReceiptBtn" style="color:#dc2626;margin-top:6px;min-height:32px;">حذف الصورة</button>
            </div>
          `
              : ''
          }
        </div>
      </div>
    `
        : ''
    }

    <div id="coInvoiceWrap">${renderInvoiceHtml(totals)}</div>
  `;

  el.drawerFooter.innerHTML = `
    <div style="display:flex;gap:8px;">
      <button type="button" class="btn btn-outline" id="backToCartBtn">رجوع للسلة</button>
      <button
        type="button"
        class="btn btn-primary"
        id="submitOrderBtn"
        style="flex:1;"
        ${state.isSubmittingOrder || !state.settings.isOpen ? 'disabled' : ''}
      >
        ${state.isSubmittingOrder ? 'جارٍ إرسال الطلب...' : 'تأكيد وإرسال الطلب'}
      </button>
    </div>
  `;

  bindFulfillmentToggle(el.drawerBody);

  const syncInputs = () => {
    state.customerForm.name = document.getElementById('coName')?.value || '';
    state.customerForm.phone = document.getElementById('coPhone')?.value || '';
    const addrEl = document.getElementById('coAddress');
    if (addrEl) state.customerForm.address = addrEl.value;
    state.customerForm.notes = document.getElementById('coNotes')?.value || '';
    const senderEl = document.getElementById('coSenderWallet');
    if (senderEl) state.customerForm.senderWalletPhone = senderEl.value;
  };

  ['coName', 'coPhone', 'coAddress', 'coNotes', 'coSenderWallet'].forEach((id) => {
    document.getElementById(id)?.addEventListener('input', syncInputs);
  });

  el.drawerBody.querySelectorAll('[data-pay-method]').forEach((card) => {
    const pick = () => {
      syncInputs();
      state.paymentMethod = card.dataset.payMethod;
      renderDrawer();
    };
    card.addEventListener('click', pick);
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        pick();
      }
    });
  });

  document.getElementById('copyTransferNumBtn')?.addEventListener('click', (e) => {
    copyText(transferNumber, e.currentTarget);
  });

  document.getElementById('coReceiptFile')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImageFileToDataUrl(file, 1280, 0.82);
      state.customerForm.receiptImage = compressed;
      renderDrawer();
      showToast('تم إرفاق وضغط صورة الإيصال بنجاح', 'success');
    } catch (err) {
      showToast(err.message || 'فشل معالجة الصورة', 'error');
    }
  });

  document.getElementById('removeReceiptBtn')?.addEventListener('click', () => {
    state.customerForm.receiptImage = '';
    renderDrawer();
  });

  document.getElementById('backToCartBtn').addEventListener('click', () => {
    syncInputs();
    state.checkoutStep = 1;
    renderDrawer();
  });

  document.getElementById('submitOrderBtn').addEventListener('click', async () => {
    syncInputs();
    await submitCheckoutOrder();
  });
}

async function submitCheckoutOrder() {
  if (state.isSubmittingOrder) return;
  const f = state.customerForm;
  const cleanName = f.name.trim();
  const cleanPhone = normalizeDigits(f.phone).trim();
  const phoneDigits = cleanPhone.replace(/\D/g, '');
  const isPickup = state.fulfillmentType === 'pickup';
  const cleanAddr = f.address.trim();

  if (cleanName.length < 2) {
    showToast('يرجى إدخال الاسم (حرفين على الأقل)', 'error');
    return;
  }
  if (phoneDigits.length < 8) {
    showToast('يرجى إدخال رقم هاتف صحيح (8 أرقام على الأقل)', 'error');
    return;
  }
  if (!isPickup && cleanAddr.length < 4) {
    showToast('يرجى إدخال عنوان التوصيل بالتفصيل', 'error');
    return;
  }

  const payMeta = STORE_CONFIG.paymentAssets[state.paymentMethod];
  if (payMeta?.electronic) {
    const senderDigits = normalizeDigits(f.senderWalletPhone).replace(/\D/g, '');
    if (senderDigits.length < 8) {
      showToast('يرجى إدخال رقم المحفظة أو حساب إنستا باي المحول منه', 'error');
      return;
    }
    if (!f.receiptImage) {
      showToast('يرجى رفع صورة إيصال التحويل لإتمام الطلب', 'error');
      return;
    }
  }

  state.isSubmittingOrder = true;
  renderDrawer();

  try {
    const res = await fetch('/api/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        customerName: cleanName,
        customerPhone: cleanPhone,
        fulfillmentType: state.fulfillmentType,
        deliveryAddress: isPickup ? 'استلام من الفرع' : cleanAddr,
        deliveryNotes: f.notes.trim(),
        paymentMethod: state.paymentMethod,
        senderWalletPhone: payMeta?.electronic ? normalizeDigits(f.senderWalletPhone).trim() : '',
        receiptImage: payMeta?.electronic ? f.receiptImage : '',
        items: state.cart.map((c) => ({ id: c.id, quantity: c.quantity })),
      }),
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'تعذر إرسال الطلب');
    }

    localStorage.setItem(PHONE_STORAGE_KEY, cleanPhone);
    saveOrderCode(data.order.orderCode);
    syncChannel.postMessage({ type: 'order-placed', orderCode: data.order.orderCode });

    state.lastConfirmedOrder = data.order;
    state.cart = [];
    state.customerForm.receiptImage = '';
    saveCart();
    state.checkoutStep = 3;
    showToast(`تم تسجيل طلبك رقم ${data.order.orderCode}`, 'success');
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    state.isSubmittingOrder = false;
    renderDrawer();
  }
}

function renderStep3Confirm() {
  const ord = state.lastConfirmedOrder;
  const support = state.settings.supportNumber || STORE_CONFIG.defaultSupportPhone;
  if (!ord) {
    state.checkoutStep = 1;
    renderDrawer();
    return;
  }

  el.drawerBody.innerHTML = `
    <div style="text-align:center;padding:18px 8px;">
      <div style="width:56px;height:56px;border-radius:50%;background:#dcfce7;color:var(--brand-forest);display:inline-flex;align-items:center;justify-content:center;font-size:1.6rem;font-weight:800;margin-bottom:10px;">✓</div>
      <h3 style="margin:0 0 6px;color:var(--brand-forest);">تم استلام طلبك بنجاح!</h3>
      <p style="margin:0 0 14px;color:var(--text-secondary);">رقم الطلب الخاص بك:</p>
      <div class="tabular-nums" style="font-size:1.6rem;font-weight:800;background:var(--bg-subtle);padding:10px 18px;border-radius:10px;display:inline-block;margin-bottom:16px;">
        ${escapeHtml(ord.orderCode)}
      </div>

      <div class="invoice-box" style="text-align:start;margin-bottom:16px;">
        <div class="invoice-row"><span>الاستلام:</span><strong>${escapeHtml(ord.deliveryAddress)}</strong></div>
        <div class="invoice-row"><span>طريقة الدفع:</span><strong>${escapeHtml(STORE_CONFIG.paymentAssets[ord.paymentMethod]?.label || ord.paymentMethod)}</strong></div>
        <div class="invoice-row grand"><span>الإجمالي:</span><span>${formatMoneyHtml(ord.grandTotal)}</span></div>
      </div>

      <div style="background:var(--bg-subtle);border-radius:10px;padding:12px;font-size:0.86rem;">
        <div style="margin-bottom:8px;">للاستفسار أو متابعة الطلب: <strong class="tabular-nums">${escapeHtml(support)}</strong></div>
        <a href="${escapeHtml(formatWhatsAppLink(support, `استفسار عن الطلب رقم ${ord.orderCode}`))}" target="_blank" rel="noopener noreferrer" class="btn" style="background:#25D366;color:#fff;width:100%;">
          <img src="${STORE_CONFIG.whatsappIconUrl}" alt="" class="wa-icon-sm" referrerpolicy="no-referrer" />
          <span>تواصل مع خدمة العملاء عبر واتساب</span>
        </a>
      </div>
    </div>
  `;

  el.drawerFooter.innerHTML = `
    <div style="display:flex;gap:8px;">
      <button type="button" class="btn btn-outline" id="confirmTrackOrdersBtn" style="flex:1;">تتبع في طلباتي</button>
      <button type="button" class="btn btn-primary" id="confirmContinueBtn" style="flex:1;">متابعة التسوق</button>
    </div>
  `;

  document.getElementById('confirmTrackOrdersBtn').addEventListener('click', () => {
    closeDrawer();
    openMyOrdersModal();
  });
  document.getElementById('confirmContinueBtn').addEventListener('click', () => {
    state.checkoutStep = 1;
    closeDrawer();
  });
}

// --- My Orders Modal ---

const STATUS_LABELS = {
  pending: 'قيد المراجعة',
  in_progress: 'جارٍ التجهيز',
  finished: 'مكتمل',
  rejected: 'مرفوض',
};

let myOrdersPollTimer = null;

async function refreshMyOrders() {
  const codes = getSavedOrderCodes();
  const phone = normalizeDigits(el.myOrdersPhoneInput.value || localStorage.getItem(PHONE_STORAGE_KEY) || '').trim();
  if (codes.length === 0 && !phone) {
    el.myOrdersList.innerHTML = `<div class="empty-state-box">لا توجد طلبات محفوظة. أدخل رقم هاتفك للبحث عن طلباتك.</div>`;
    return;
  }

  try {
    const params = new URLSearchParams();
    if (codes.length > 0) params.set('codes', codes.join(','));
    if (phone) params.set('phone', phone);

    const res = await fetch(`/api/orders?${params.toString()}`);
    if (!res.ok) throw new Error('تعذر جلب الطلبات');
    const data = await res.json();
    state.myOrders = Array.isArray(data.orders) ? data.orders : [];
    renderMyOrdersList();
  } catch {
    el.myOrdersList.innerHTML = `<div class="empty-state-box">تعذر تحديث حالة الطلبات حالياً.</div>`;
  }
}

function renderMyOrdersList() {
  if (state.myOrders.length === 0) {
    el.myOrdersList.innerHTML = `<div class="empty-state-box">لم يتم العثور على طلبات مطابقة.</div>`;
    return;
  }

  el.myOrdersList.innerHTML = state.myOrders
    .map((o) => {
      const statusText = STATUS_LABELS[o.status] || o.status;
      return `
      <div style="border:1px solid var(--border-hairline);border-radius:12px;padding:14px;margin-bottom:12px;background:#fff;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;flex-wrap:wrap;">
          <div>
            <strong class="tabular-nums" style="font-size:1.05rem;">${escapeHtml(o.orderCode)}</strong>
            <span style="font-size:0.8rem;color:var(--text-muted);margin-inline-start:8px;">
              ${new Date(o.createdAt).toLocaleString('ar-EG')}
            </span>
          </div>
          <span class="status-tag status-${escapeHtml(o.status)}">${escapeHtml(statusText)}</span>
        </div>

        ${
          o.status === 'rejected' && o.rejectionReason
            ? `<div style="background:#fee2e2;color:#991b1b;padding:8px 10px;border-radius:8px;font-size:0.85rem;margin-bottom:8px;">
                 <strong>سبب الرفض:</strong> ${escapeHtml(o.rejectionReason)}
               </div>`
            : ''
        }

        <div style="font-size:0.85rem;color:var(--text-secondary);margin-bottom:8px;">
          <div>الاستلام: <strong>${escapeHtml(o.deliveryAddress || 'استلام من الفرع')}</strong></div>
          <div>الدفع: <strong>${escapeHtml(STORE_CONFIG.paymentAssets[o.paymentMethod]?.label || o.paymentMethod)}</strong></div>
        </div>

        <div style="border-top:1px solid var(--border-hairline);padding-top:8px;font-size:0.84rem;">
          ${(o.items || [])
            .map(
              (it) => `
            <div style="display:flex;justify-content:space-between;gap:8px;padding-block:2px;">
              <span>${it.quantity} × ${escapeHtml(it.name)}</span>
              <span class="tabular-nums">${formatMoneyHtml(it.lineTotal)}</span>
            </div>
          `,
            )
            .join('')}
          <div style="display:flex;justify-content:space-between;padding-top:6px;margin-top:4px;border-top:1px dashed var(--border-strong);font-weight:800;color:var(--brand-forest);">
            <span>الإجمالي</span>
            <span class="tabular-nums">${formatMoneyHtml(o.grandTotal)}</span>
          </div>
        </div>
      </div>
    `;
    })
    .join('');
}

function openMyOrdersModal() {
  state.myOrdersOpen = true;
  el.myOrdersPhoneInput.value = localStorage.getItem(PHONE_STORAGE_KEY) || '';
  el.myOrdersBackdrop.classList.add('open');
  el.myOrdersBackdrop.setAttribute('aria-hidden', 'false');
  void refreshMyOrders();
  if (myOrdersPollTimer) clearInterval(myOrdersPollTimer);
  myOrdersPollTimer = setInterval(() => {
    if (state.myOrdersOpen) void refreshMyOrders();
  }, 4500);
}

function closeMyOrdersModal() {
  state.myOrdersOpen = false;
  el.myOrdersBackdrop.classList.remove('open');
  el.myOrdersBackdrop.setAttribute('aria-hidden', 'true');
  if (myOrdersPollTimer) {
    clearInterval(myOrdersPollTimer);
    myOrdersPollTimer = null;
  }
}

// --- PWA Installability & Offline Status ---

function updateInstallUi() {
  if (state.isInstalled) {
    el.headerInstallBtn.hidden = true;
    el.pwaInstallBanner.hidden = true;
    return;
  }

  const canInstallPrompt = Boolean(state.deferredPrompt);
  const iosEligible = isIosDevice();
  const eligible = canInstallPrompt || iosEligible;

  el.headerInstallBtn.hidden = !eligible;

  const dismissUntil = Number(localStorage.getItem(INSTALL_DISMISS_KEY) || 0);
  el.pwaInstallBanner.hidden = !eligible || Date.now() < dismissUntil;
}

async function triggerPwaInstall() {
  if (state.deferredPrompt) {
    state.deferredPrompt.prompt();
    const choice = await state.deferredPrompt.userChoice;
    if (choice.outcome === 'accepted') {
      state.isInstalled = true;
      state.deferredPrompt = null;
      updateInstallUi();
    }
    return;
  }
  if (isIosDevice()) {
    el.iosInstallBackdrop.classList.add('open');
    el.iosInstallBackdrop.setAttribute('aria-hidden', 'false');
  }
}

if ('serviceWorker' in navigator) {
  const hadController = Boolean(navigator.serviceWorker.controller);
  let swReloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController && !swReloading) {
      swReloading = true;
      window.location.reload();
    }
  });
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js', { updateViaCache: 'none' })
      .then((reg) => reg.update().catch(() => {}))
      .catch(() => {});
  });
}

if ('getInstalledRelatedApps' in navigator) {
  navigator.getInstalledRelatedApps().then((apps) => {
    if (Array.isArray(apps) && apps.length > 0) {
      state.isInstalled = true;
      updateInstallUi();
    }
  }).catch(() => {});
}

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  state.deferredPrompt = e;
  updateInstallUi();
});

window.addEventListener('appinstalled', () => {
  state.isInstalled = true;
  state.deferredPrompt = null;
  updateInstallUi();
});

function updateOnlineBanner() {
  el.offlineBanner.hidden = navigator.onLine;
}

window.addEventListener('online', updateOnlineBanner);
window.addEventListener('offline', updateOnlineBanner);

// --- Global Event Wiring ---

el.brandResetBtn.addEventListener('click', () => {
  closeProductModal(true);
  closeMyOrdersModal();
  closeDrawer();
  returnToCategories({ scrollToCategories: false, pushHistory: true });
});

el.backToCategoriesBtn?.addEventListener('click', () => {
  returnToCategories({ scrollToCategories: true, pushHistory: true });
});

el.searchInput.addEventListener('input', (e) => {
  const prevInCatalog = isCatalogViewActive();
  state.searchQuery = e.target.value;
  el.searchClearBtn.hidden = !state.searchQuery;
  const nextInCatalog = isCatalogViewActive();
  renderProducts(prevInCatalog !== nextInCatalog);
});

el.searchClearBtn.addEventListener('click', () => {
  const prevInCatalog = isCatalogViewActive();
  state.searchQuery = '';
  el.searchInput.value = '';
  el.searchClearBtn.hidden = true;
  const nextInCatalog = isCatalogViewActive();
  renderProducts(prevInCatalog !== nextInCatalog);
  el.searchInput.focus();
});

el.refreshCatalogBtn.addEventListener('click', () => void fetchCatalog(true));
el.cartOpenBtn.addEventListener('click', openDrawer);
el.cartCloseBtn.addEventListener('click', closeDrawer);
el.cartDrawerBackdrop.addEventListener('click', (e) => {
  if (e.target === el.cartDrawerBackdrop) closeDrawer();
});

el.pdpCloseBtn.addEventListener('click', () => closeProductModal(true));
el.productModalBackdrop.addEventListener('click', (e) => {
  if (e.target === el.productModalBackdrop) closeProductModal(true);
});

el.myOrdersBtn.addEventListener('click', openMyOrdersModal);
el.closedTrackOrdersBtn.addEventListener('click', openMyOrdersModal);
el.myOrdersCloseBtn.addEventListener('click', closeMyOrdersModal);
el.myOrdersBackdrop.addEventListener('click', (e) => {
  if (e.target === el.myOrdersBackdrop) closeMyOrdersModal();
});
el.myOrdersLookupForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const phone = normalizeDigits(el.myOrdersPhoneInput.value).trim();
  if (phone) localStorage.setItem(PHONE_STORAGE_KEY, phone);
  void refreshMyOrders();
});

el.headerInstallBtn.addEventListener('click', () => void triggerPwaInstall());
el.pwaBannerInstallBtn.addEventListener('click', () => void triggerPwaInstall());
el.pwaBannerDismissBtn.addEventListener('click', () => {
  localStorage.setItem(INSTALL_DISMISS_KEY, String(Date.now() + 7 * 24 * 60 * 60 * 1000));
  el.pwaInstallBanner.hidden = true;
});

el.iosInstallCloseBtn.addEventListener('click', () => {
  el.iosInstallBackdrop.classList.remove('open');
  el.iosInstallBackdrop.setAttribute('aria-hidden', 'true');
});
el.iosInstallDoneBtn.addEventListener('click', () => {
  el.iosInstallBackdrop.classList.remove('open');
  el.iosInstallBackdrop.setAttribute('aria-hidden', 'true');
});

el.footerCopySupportBtn.addEventListener('click', (e) => {
  copyText(state.settings.supportNumber || STORE_CONFIG.defaultSupportPhone, e.currentTarget);
});

document.getElementById('heroShopNowBtn')?.addEventListener('click', () => {
  const target = el.categoryVisualSection && !el.categoryVisualSection.hidden
    ? el.categoryVisualSection
    : document.getElementById('storeCatalog');
  target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
});

window.addEventListener('scroll', () => {
  el.siteHeader.classList.toggle('scrolled', window.scrollY > 12);
}, { passive: true });

window.addEventListener('storage', (e) => {
  if (e.key === CART_STORAGE_KEY) {
    state.cart = loadCart();
    updateCartBadge();
    if (state.drawerOpen && state.checkoutStep === 1) renderDrawer();
  }
});

syncChannel.addEventListener('message', (e) => {
  const msg = e.data || {};
  if (msg.type === 'cart-updated') {
    state.cart = loadCart();
    updateCartBadge();
    if (state.drawerOpen && state.checkoutStep === 1) renderDrawer();
  } else if (msg.type === 'settings-updated') {
    void fetchSettings();
  } else if (msg.type === 'deals-updated') {
    void fetchDeals();
  } else if (msg.type === 'order-updated' && state.myOrdersOpen) {
    void refreshMyOrders();
  }
});

window.addEventListener('focus', () => {
  void fetchSettings();
  if (state.myOrdersOpen) void refreshMyOrders();
});

// --- Boot ---
updateCartBadge();
updateOnlineBanner();
updateInstallUi();

Promise.all([fetchSettings(), fetchCatalog(false), fetchDeals()]);

setInterval(() => {
  pruneExpiredDealsLocally();
}, 5000);

setInterval(() => {
  void fetchSettings();
  void fetchDeals();
}, 15_000);
