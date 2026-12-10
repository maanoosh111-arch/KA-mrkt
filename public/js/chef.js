import {
  STORE_CONFIG,
  compressImageFileToDataUrl,
  createSyncChannel,
  escapeHtml,
  formatMoney,
  normalizeDigits,
} from './config.js';
import { TIMEZONE_COUNTRIES, formatClockInTimezone } from './timezones.js';

const syncChannel = createSyncChannel();

if (window.location.hash === '#catalogSection') {
  window.history.replaceState(null, '', window.location.pathname + window.location.search);
}

const state = {
  authenticated: false,
  setupRequired: false,
  authToken: '',
  activeTab: 'active',
  activeStatusFilter: 'all',
  analyticsPeriod: 'today', // today | 7d | 30d
  analyticsSubTab: 'orders', // orders | products
  orders: [],
  deals: [],
  catalog: { categories: [], products: [] },
  settings: {
    isOpen: true,
    openTime: '09:00',
    closeTime: '23:59',
    autoScheduleEnabled: false,
    scheduleCountry: 'EG',
    scheduleCity: 'القاهرة',
    scheduleTimezone: 'Africa/Cairo',
    customerNote: '',
    deliveryFee: 20,
    transferNumber: '0123456789',
    supportNumber: '0123456789',
    profitResetAt: null,
  },
  waStatus: { status: 'disconnected' },
  settingsDirty: false,
  tzPickerOpen: false,
  selectedArchiveIds: new Set(),
  soundEnabled: true,
  lastKnownPendingCount: null,
  lastProbe: '',
  pendingRejectOrderId: null,
  dealImagePreview: '',
};

const el = {
  pinGateWrap: document.getElementById('pinGateWrap'),
  pinGateTitle: document.getElementById('pinGateTitle'),
  pinGateDesc: document.getElementById('pinGateDesc'),
  pinGateForm: document.getElementById('pinGateForm'),
  pinInput: document.getElementById('pinInput'),
  pinSubmitBtn: document.getElementById('pinSubmitBtn'),
  pinErrorMsg: document.getElementById('pinErrorMsg'),
  chefConsoleShell: document.getElementById('chefConsoleShell'),
  headerStoreChip: document.getElementById('headerStoreChip'),
  headerWaChip: document.getElementById('headerWaChip'),
  soundToggleBtn: document.getElementById('soundToggleBtn'),
  logoutBtn: document.getElementById('logoutBtn'),
  chefMainContent: document.getElementById('chefMainContent'),
  receiptModalBackdrop: document.getElementById('receiptModalBackdrop'),
  receiptModalTitle: document.getElementById('receiptModalTitle'),
  receiptModalBody: document.getElementById('receiptModalBody'),
  receiptModalClose: document.getElementById('receiptModalClose'),
  rejectModalBackdrop: document.getElementById('rejectModalBackdrop'),
  rejectModalForm: document.getElementById('rejectModalForm'),
  rejectReasonInput: document.getElementById('rejectReasonInput'),
  rejectModalClose: document.getElementById('rejectModalClose'),
  rejectCancelBtn: document.getElementById('rejectCancelBtn'),
  thermalPrintArea: document.getElementById('thermalPrintArea'),
  toastContainer: document.getElementById('toastContainer'),
};

function showToast(msg, type = 'default') {
  const d = document.createElement('div');
  d.className = `toast-item ${type}`;
  d.textContent = msg;
  el.toastContainer.appendChild(d);
  setTimeout(() => d.remove(), 3200);
}

function playNewOrderChime() {
  if (!state.soundEnabled) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    [660, 880, 1046].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + i * 0.11);
      gain.gain.setValueAtTime(0.12, now + i * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.11 + 0.28);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.11);
      osc.stop(now + i * 0.11 + 0.3);
    });
  } catch {
    // Audio playback may require user gesture first
  }
}

async function apiFetch(url, options = {}) {
  const headers = {
    'X-Requested-With': 'XMLHttpRequest',
    ...(options.headers || {}),
  };
  if (state.authToken) {
    headers.Authorization = `Bearer ${state.authToken}`;
  }
  if (options.body && !(options.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(url, {
    ...options,
    credentials: 'include',
    headers,
  });

  if (res.status === 401 && !url.includes('/auth/') && !url.includes('/login') && !url.includes('/setup-pin')) {
    state.authenticated = false;
    state.authToken = '';
    renderAuthGate();
    throw new Error('انتهت الجلسة، يرجى تسجيل الدخول مجدداً');
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

// --- Auth Flow ---

async function checkAuthStatus() {
  try {
    const data = await apiFetch('/api/chef/auth/status');
    state.authenticated = Boolean(data.authenticated);
    state.setupRequired = Boolean(data.setupRequired);
    renderAuthGate();
    if (state.authenticated) {
      await loadAllDashboardData();
    }
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function renderAuthGate() {
  if (state.authenticated) {
    el.pinGateWrap.hidden = true;
    el.chefConsoleShell.hidden = false;
    return;
  }

  el.pinGateWrap.hidden = false;
  el.chefConsoleShell.hidden = true;
  el.pinErrorMsg.hidden = true;
  el.pinInput.value = '';

  if (state.setupRequired) {
    el.pinGateTitle.textContent = 'إعداد رمز الإدارة لأول مرة';
    el.pinGateDesc.textContent = 'اختر رمز مرور للإدارة (4 أرقام أو أحرف على الأقل) لحماية لوحة التحكم والواتساب';
    el.pinSubmitBtn.textContent = 'حفظ الرمز والدخول';
  } else {
    el.pinGateTitle.textContent = 'لوحة إدارة المتجر';
    el.pinGateDesc.textContent = 'أدخل رمز الإدارة للمتابعة';
    el.pinSubmitBtn.textContent = 'دخول';
  }
}

el.pinGateForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  el.pinErrorMsg.hidden = true;
  const pin = normalizeDigits(el.pinInput.value).trim();
  const endpoint = state.setupRequired ? '/api/chef/setup-pin' : '/api/chef/login';
  const prevText = el.pinSubmitBtn.textContent;
  el.pinSubmitBtn.disabled = true;
  el.pinSubmitBtn.textContent = 'جارٍ التحقق...';

  try {
    const data = await apiFetch(endpoint, {
      method: 'POST',
      body: JSON.stringify({ pin }),
    });
    state.authToken = data.token || '';
    state.authenticated = true;
    state.setupRequired = false;
    renderAuthGate();
    renderActiveTab();
    await loadAllDashboardData();
  } catch (err) {
    el.pinErrorMsg.textContent = err.message;
    el.pinErrorMsg.hidden = false;
  } finally {
    el.pinSubmitBtn.disabled = false;
    if (!state.authenticated) {
      el.pinSubmitBtn.textContent = prevText;
    }
  }
});

el.logoutBtn.addEventListener('click', async () => {
  await apiFetch('/api/chef/logout', { method: 'POST' }).catch(() => {});
  state.authenticated = false;
  state.authToken = '';
  renderAuthGate();
});

el.soundToggleBtn.addEventListener('click', () => {
  state.soundEnabled = !state.soundEnabled;
  el.soundToggleBtn.textContent = state.soundEnabled ? 'التنبيه الصوتي: مفعل' : 'التنبيه الصوتي: صامت';
});

// --- Dashboard Data Loading ---

async function loadAllDashboardData() {
  await Promise.allSettled([
    fetchOrders(),
    fetchSettings(),
    fetchDeals(),
    fetchCatalog(false),
    fetchWaStatus(),
  ]);
  renderActiveTab();
}

async function fetchOrders() {
  const data = await apiFetch('/api/chef/orders');
  const incoming = Array.isArray(data.orders) ? data.orders : [];
  const pendingCount = incoming.filter((o) => !o.isArchived && o.status === 'pending').length;

  if (state.lastKnownPendingCount !== null && pendingCount > state.lastKnownPendingCount) {
    playNewOrderChime();
    showToast('وصل طلب جديد!', 'success');
  }
  state.lastKnownPendingCount = pendingCount;
  state.orders = incoming;
  if (state.activeTab === 'active' || state.activeTab === 'archive' || state.activeTab === 'analytics') {
    renderActiveTab();
  }
}

async function fetchSettings() {
  if (state.settingsDirty) return;
  const data = await apiFetch('/api/chef/settings');
  if (data.settings) {
    state.settings = { ...state.settings, ...data.settings };
    updateHeaderChips();
  }
}

async function fetchDeals() {
  const data = await apiFetch('/api/chef/deals');
  state.deals = Array.isArray(data.deals) ? data.deals : [];
}

async function fetchCatalog(fresh = false) {
  const data = await apiFetch(`/api/chef/catalog${fresh ? '?fresh=1' : ''}`);
  state.catalog = data;
}

async function fetchWaStatus() {
  try {
    const data = await apiFetch('/887med-link999/api/status');
    state.waStatus = data.whatsapp || { status: 'disconnected' };
    updateHeaderChips();
  } catch {
    // Ignored
  }
}

function updateHeaderChips() {
  if (state.settings.isOpen) {
    el.headerStoreChip.className = 'status-tag status-finished';
    el.headerStoreChip.textContent = 'المتجر مفتوح';
  } else {
    el.headerStoreChip.className = 'status-tag status-rejected';
    el.headerStoreChip.textContent = 'المتجر مغلق';
  }

  const ws = state.waStatus?.status || 'disconnected';
  if (ws === 'connected') {
    el.headerWaChip.className = 'status-tag status-connected';
    el.headerWaChip.textContent = 'واتساب: متصل';
  } else if (ws === 'qr_ready') {
    el.headerWaChip.className = 'status-tag status-pending';
    el.headerWaChip.textContent = 'واتساب: بانتظار مسح QR';
  } else {
    el.headerWaChip.className = 'status-tag status-disconnected';
    el.headerWaChip.textContent = 'واتساب: غير متصل';
  }
}

// --- Tab Navigation ---

document.querySelectorAll('.console-tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.console-tab-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.activeTab = btn.dataset.tab;
    renderActiveTab();
  });
});

function renderActiveTab() {
  updateHeaderChips();
  if (state.activeTab === 'active') renderActiveOrdersTab();
  else if (state.activeTab === 'archive') renderArchiveTab();
  else if (state.activeTab === 'analytics') renderAnalyticsTab();
  else if (state.activeTab === 'settings') renderSettingsTab();
  else if (state.activeTab === 'deals') renderDealsTab();
}

// --- Tab 1: Active Orders ---

const ORDER_STATUS_LABELS = {
  pending: 'قيد المراجعة',
  in_progress: 'جارٍ التجهيز',
  finished: 'مكتمل',
  rejected: 'مرفوض',
};

const WA_STATUS_LABELS = {
  pending: 'في الانتظار',
  sending: 'جارٍ الإرسال',
  sent: 'تم الإرسال',
  failed: 'فشل الإرسال',
};

function renderActiveOrdersTab() {
  const activeOrders = state.orders.filter((o) => !o.isArchived && !o.isDeletedFromArchive);
  const counts = {
    all: activeOrders.length,
    pending: activeOrders.filter((o) => o.status === 'pending').length,
    in_progress: activeOrders.filter((o) => o.status === 'in_progress').length,
    finished: activeOrders.filter((o) => o.status === 'finished').length,
    rejected: activeOrders.filter((o) => o.status === 'rejected').length,
  };

  const filtered =
    state.activeStatusFilter === 'all'
      ? activeOrders
      : activeOrders.filter((o) => o.status === state.activeStatusFilter);

  const filterBar = `
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:16px;">
      ${[
        ['all', 'الكل'],
        ['pending', 'قيد المراجعة'],
        ['in_progress', 'جارٍ التجهيز'],
        ['finished', 'مكتمل'],
        ['rejected', 'مرفوض'],
      ]
        .map(
          ([k, label]) => `
        <button type="button" class="cat-tab-btn ${state.activeStatusFilter === k ? 'active' : ''}" data-status-filter="${k}">
          ${label} <span class="tabular-nums">(${counts[k]})</span>
        </button>
      `,
        )
        .join('')}
    </div>
  `;

  if (filtered.length === 0) {
    el.chefMainContent.innerHTML = `${filterBar}<div class="empty-state-box">لا توجد طلبات في هذا التصنيف حالياً.</div>`;
  } else {
    el.chefMainContent.innerHTML = `
      ${filterBar}
      <div class="orders-admin-grid">
        ${filtered.map((o) => renderAdminOrderCard(o)).join('')}
      </div>
    `;
  }

  el.chefMainContent.querySelectorAll('[data-status-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeStatusFilter = btn.dataset.statusFilter;
      renderActiveOrdersTab();
    });
  });

  bindOrderCardActions();
}

function renderAdminOrderCard(o) {
  const isPickup = !o.deliveryAddress || o.deliveryAddress === 'استلام من الفرع';
  const payLabel = STORE_CONFIG.paymentAssets[o.paymentMethod]?.label || o.paymentMethod;
  const wa = o.whatsappStatus;
  const waBadgeClass = wa ? `status-${wa.status === 'sent' ? 'sent' : wa.status === 'failed' ? 'failed' : 'pending'}` : 'status-pending';
  const waText = wa ? WA_STATUS_LABELS[wa.status] || wa.status : 'لم يُرسل بعد';

  return `
    <article class="admin-order-card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
        <div>
          <strong class="tabular-nums" style="font-size:1.1rem;">${escapeHtml(o.orderCode)}</strong>
          <div style="font-size:0.78rem;color:var(--text-muted);">${new Date(o.createdAt).toLocaleString('ar-EG')}</div>
        </div>
        <span class="status-tag status-${escapeHtml(o.status)}">${escapeHtml(ORDER_STATUS_LABELS[o.status] || o.status)}</span>
      </div>

      <div style="display:flex;gap:8px;flex-wrap:wrap;font-size:0.82rem;font-weight:700;">
        <span style="background:var(--bg-subtle);padding:3px 8px;border-radius:6px;">
          ${isPickup ? 'استلام من الفرع' : 'توصيل للعنوان'}
        </span>
        <span style="background:var(--bg-subtle);padding:3px 8px;border-radius:6px;">
          ${escapeHtml(payLabel)} ${o.isPaid ? '· مدفوع ✓' : ''}
        </span>
      </div>

      <div style="font-size:0.88rem;border-top:1px solid var(--border-hairline);padding-top:8px;">
        <div><strong>العميل:</strong> ${escapeHtml(o.customerName)}</div>
        <div style="display:flex;align-items:center;gap:8px;margin-top:2px;">
          <a href="tel:${escapeHtml(o.customerPhone)}" class="tabular-nums" style="color:var(--brand-forest);font-weight:700;">${escapeHtml(o.customerPhone)}</a>
          <button type="button" class="btn btn-ghost" data-copy-phone="${escapeHtml(o.customerPhone)}" style="min-height:26px;padding:2px 6px;font-size:0.76rem;">نسخ</button>
        </div>
        <div><strong>العنوان:</strong> ${escapeHtml(isPickup ? 'استلام من الفرع' : o.deliveryAddress)}</div>
        ${o.deliveryNotes ? `<div><strong>ملاحظات:</strong> ${escapeHtml(o.deliveryNotes)}</div>` : ''}
      </div>

      <div style="background:var(--bg-subtle);padding:10px;border-radius:9px;font-size:0.84rem;">
        ${(o.items || [])
          .map(
            (it) => `
          <div style="display:flex;justify-content:space-between;gap:8px;padding-block:2px;">
            <span>${it.quantity} × ${escapeHtml(it.name)}</span>
            <span class="tabular-nums">${formatMoney(it.lineTotal)}</span>
          </div>
        `,
          )
          .join('')}
        <div style="border-top:1px dashed var(--border-strong);margin-top:6px;padding-top:6px;" class="tabular-nums">
          <div style="display:flex;justify-content:space-between;"><span>الفرعي:</span><span>${formatMoney(o.subtotal)}</span></div>
          <div style="display:flex;justify-content:space-between;"><span>التوصيل:</span><span>${formatMoney(o.deliveryFee)}</span></div>
          <div style="display:flex;justify-content:space-between;font-weight:800;color:var(--brand-forest);"><span>الإجمالي:</span><span>${formatMoney(o.grandTotal)}</span></div>
        </div>
      </div>

      ${
        o.paymentMethod !== 'COD'
          ? `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:0.84rem;background:#f0fdf4;padding:8px 10px;border-radius:8px;border:1px solid #bbf7d0;">
               <div>
                 <div><strong>محفظة المحول:</strong> <span class="tabular-nums">${escapeHtml(o.senderWalletPhone || '-')}</span></div>
               </div>
               <button type="button" class="btn btn-outline" data-view-receipt="${escapeHtml(o.id)}" style="min-height:32px;padding:4px 10px;font-size:0.78rem;">عرض الإيصال</button>
             </div>`
          : ''
      }

      ${
        o.status === 'rejected' && o.rejectionReason
          ? `<div style="background:#fee2e2;color:#991b1b;padding:8px;border-radius:8px;font-size:0.82rem;"><strong>سبب الرفض:</strong> ${escapeHtml(o.rejectionReason)}</div>`
          : ''
      }

      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:0.8rem;border-top:1px solid var(--border-hairline);padding-top:8px;">
        <span>واتساب: <span class="status-tag ${waBadgeClass}">${escapeHtml(waText)}</span></span>
        <button type="button" class="btn btn-outline" data-wa-retry="${escapeHtml(o.id)}" style="min-height:30px;padding:3px 9px;font-size:0.76rem;">إرسال / إعادة للواتساب</button>
      </div>

      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:4px;">
        ${o.status === 'pending' ? `<button type="button" class="btn btn-primary" data-order-action="start" data-order-id="${escapeHtml(o.id)}" style="flex:1;min-height:36px;font-size:0.82rem;">بدء التجهيز</button>` : ''}
        ${o.status !== 'finished' && o.status !== 'rejected' ? `<button type="button" class="btn btn-amber" data-order-action="finish" data-order-id="${escapeHtml(o.id)}" style="flex:1;min-height:36px;font-size:0.82rem;">إنهاء / تم الدفع</button>` : ''}
        ${o.status !== 'rejected' && o.status !== 'finished' ? `<button type="button" class="btn btn-crimson" data-open-reject="${escapeHtml(o.id)}" style="min-height:36px;font-size:0.82rem;">رفض</button>` : ''}
        <button type="button" class="btn btn-outline" data-print-order="${escapeHtml(o.id)}" style="min-height:36px;font-size:0.82rem;">طباعة 80mm</button>
        <button type="button" class="btn btn-ghost" data-order-action="archive" data-order-id="${escapeHtml(o.id)}" style="min-height:36px;font-size:0.82rem;">أرشفة</button>
      </div>
    </article>
  `;
}

function bindOrderCardActions() {
  el.chefMainContent.querySelectorAll('[data-copy-phone]').forEach((b) => {
    b.addEventListener('click', async () => {
      await navigator.clipboard.writeText(b.dataset.copyPhone).catch(() => {});
      showToast('تم نسخ رقم الهاتف', 'success');
    });
  });

  el.chefMainContent.querySelectorAll('[data-view-receipt]').forEach((b) => {
    b.addEventListener('click', () => void openReceiptModal(b.dataset.viewReceipt));
  });

  el.chefMainContent.querySelectorAll('[data-wa-retry]').forEach((b) => {
    b.addEventListener('click', async () => {
      b.disabled = true;
      try {
        await apiFetch(`/api/chef/orders/${b.dataset.waRetry}/whatsapp-retry`, { method: 'POST' });
        showToast('تمت جدولة الإرسال عبر واتساب', 'success');
        await fetchOrders();
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        b.disabled = false;
      }
    });
  });

  el.chefMainContent.querySelectorAll('[data-order-action]').forEach((b) => {
    b.addEventListener('click', async () => {
      const id = b.dataset.orderId;
      const action = b.dataset.orderAction;
      try {
        await apiFetch(`/api/chef/orders/${id}`, {
          method: 'PATCH',
          body: JSON.stringify({ action }),
        });
        syncChannel.postMessage({ type: 'order-updated' });
        await fetchOrders();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });

  el.chefMainContent.querySelectorAll('[data-open-reject]').forEach((b) => {
    b.addEventListener('click', () => {
      state.pendingRejectOrderId = b.dataset.openReject;
      el.rejectReasonInput.value = '';
      el.rejectModalBackdrop.classList.add('open');
      el.rejectModalBackdrop.setAttribute('aria-hidden', 'false');
    });
  });

  el.chefMainContent.querySelectorAll('[data-print-order]').forEach((b) => {
    b.addEventListener('click', () => {
      const ord = state.orders.find((o) => o.id === b.dataset.printOrder);
      if (ord) printThermalReceipt(ord);
    });
  });
}

async function openReceiptModal(orderId) {
  el.receiptModalTitle.textContent = 'جارٍ تحميل الإيصال...';
  el.receiptModalBody.innerHTML = '<div style="text-align:center;padding:24px;">جارٍ التحميل...</div>';
  el.receiptModalBackdrop.classList.add('open');
  el.receiptModalBackdrop.setAttribute('aria-hidden', 'false');

  try {
    const data = await apiFetch(`/api/chef/orders/${orderId}/receipt`);
    el.receiptModalTitle.textContent = `إيصال التحويل — ${data.orderCode}`;
    const payName = STORE_CONFIG.paymentAssets[data.paymentMethod]?.label || data.paymentMethod;
    el.receiptModalBody.innerHTML = `
      <div style="margin-bottom:12px;font-size:0.9rem;">
        <div><strong>وسيلة الدفع:</strong> ${escapeHtml(payName)}</div>
        <div><strong>رقم المحول:</strong> <span class="tabular-nums">${escapeHtml(data.senderWalletPhone || '-')}</span></div>
      </div>
      ${
        data.receiptImage
          ? `
        <div style="border:1px solid var(--border-hairline);border-radius:10px;padding:10px;text-align:center;background:#f9fafb;">
          <img src="${escapeHtml(data.receiptImage)}" alt="إيصال التحويل" style="max-height:420px;margin-inline:auto;object-fit:contain;" />
        </div>
        <a href="${escapeHtml(data.receiptImage)}" download="receipt-${escapeHtml(data.orderCode)}.jpg" class="btn btn-primary" style="width:100%;margin-top:12px;">تحميل صورة الإيصال</a>
      `
          : '<div class="empty-state-box">لا توجد صورة إيصال مرفقة لهذا الطلب.</div>'
      }
    `;
  } catch (err) {
    el.receiptModalBody.innerHTML = `<div class="empty-state-box">${escapeHtml(err.message)}</div>`;
  }
}

el.receiptModalClose.addEventListener('click', () => {
  el.receiptModalBackdrop.classList.remove('open');
  el.receiptModalBackdrop.setAttribute('aria-hidden', 'true');
});

const closeRejectModal = () => {
  state.pendingRejectOrderId = null;
  el.rejectModalBackdrop.classList.remove('open');
  el.rejectModalBackdrop.setAttribute('aria-hidden', 'true');
};
el.rejectModalClose.addEventListener('click', closeRejectModal);
el.rejectCancelBtn.addEventListener('click', closeRejectModal);

el.rejectModalForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!state.pendingRejectOrderId) return;
  const reason = el.rejectReasonInput.value.trim();
  if (!reason) return;
  try {
    await apiFetch(`/api/chef/orders/${state.pendingRejectOrderId}`, {
      method: 'PATCH',
      body: JSON.stringify({ action: 'reject', rejectionReason: reason }),
    });
    closeRejectModal();
    syncChannel.postMessage({ type: 'order-updated' });
    await fetchOrders();
    showToast('تم رفض الطلب وحفظ السبب', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
});

function printThermalReceipt(order) {
  const isPickup = !order.deliveryAddress || order.deliveryAddress === 'استلام من الفرع';
  const support = state.settings.supportNumber || STORE_CONFIG.defaultSupportPhone;
  el.thermalPrintArea.innerHTML = `
    <div style="text-align:center;border-bottom:1px dashed #000;padding-bottom:6px;margin-bottom:6px;">
      <strong style="font-size:14px;">خالد الصالح - ماركت</strong><br/>
      <span>فاتورة طلب #${escapeHtml(order.orderCode)}</span><br/>
      <span style="font-size:10px;">${new Date(order.createdAt).toLocaleString('ar-EG')}</span>
    </div>
    <div style="margin-bottom:6px;border-bottom:1px dashed #000;padding-bottom:6px;">
      <div>النوع: <strong>${isPickup ? 'استلام من الفرع' : 'توصيل'}</strong></div>
      <div>العميل: ${escapeHtml(order.customerName)}</div>
      <div>الهاتف: ${escapeHtml(order.customerPhone)}</div>
      ${isPickup ? '' : `<div>العنوان: ${escapeHtml(order.deliveryAddress)}</div>`}
      ${order.deliveryNotes ? `<div>ملاحظات: ${escapeHtml(order.deliveryNotes)}</div>` : ''}
    </div>
    <table style="width:100%;border-collapse:collapse;margin-bottom:6px;">
      <thead>
        <tr style="border-bottom:1px solid #000;">
          <th style="text-align:right;">الصنف</th>
          <th style="text-align:center;">ك</th>
          <th style="text-align:left;">السعر</th>
        </tr>
      </thead>
      <tbody>
        ${(order.items || [])
          .map(
            (it) => `
          <tr>
            <td>${escapeHtml(it.name)}</td>
            <td style="text-align:center;">${it.quantity}</td>
            <td style="text-align:left;">${formatMoney(it.lineTotal)}</td>
          </tr>
        `,
          )
          .join('')}
      </tbody>
    </table>
    <div style="border-top:1px dashed #000;padding-top:6px;">
      <div style="display:flex;justify-content:space-between;"><span>المجموع الفرعي:</span><span>${formatMoney(order.subtotal)}</span></div>
      <div style="display:flex;justify-content:space-between;"><span>التوصيل:</span><span>${formatMoney(order.deliveryFee)}</span></div>
      <div style="display:flex;justify-content:space-between;font-weight:bold;font-size:13px;"><span>الإجمالي:</span><span>${formatMoney(order.grandTotal)}</span></div>
      <div style="margin-top:4px;">الدفع: ${escapeHtml(STORE_CONFIG.paymentAssets[order.paymentMethod]?.label || order.paymentMethod)}</div>
    </div>
    <div style="text-align:center;border-top:1px dashed #000;margin-top:8px;padding-top:6px;font-size:10px;">
      شكراً لتسوقكم معنا<br/>
      خدمة العملاء: ${escapeHtml(support)}
    </div>
  `;
  window.print();
}

// --- Tab 2: Archived Orders ---

function renderArchiveTab() {
  const archived = state.orders.filter((o) => o.isArchived && !o.isDeletedFromArchive);
  const allSelected = archived.length > 0 && archived.every((o) => state.selectedArchiveIds.has(o.id));

  el.chefMainContent.innerHTML = `
    <div class="console-card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:14px;">
        <h2 style="margin:0;font-size:1.15rem;">الطلبات المؤرشفة (${archived.length})</h2>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn btn-outline" id="bulkDeleteArchiveBtn" ${state.selectedArchiveIds.size === 0 ? 'disabled' : ''}>
            حذف المحدد (${state.selectedArchiveIds.size})
          </button>
          <button type="button" class="btn btn-crimson" id="clearAllArchiveBtn" ${archived.length === 0 ? 'disabled' : ''}>
            مسح الأرشيف بالكامل
          </button>
        </div>
      </div>

      ${
        archived.length === 0
          ? '<div class="empty-state-box">لا توجد طلبات مؤرشفة حالياً.</div>'
          : `
        <div class="data-table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th><input type="checkbox" id="archiveSelectAll" ${allSelected ? 'checked' : ''} /></th>
                <th>رقم الطلب</th>
                <th>العميل</th>
                <th>الحالة</th>
                <th>الدفع</th>
                <th>الإجمالي</th>
                <th>التاريخ</th>
                <th>إجراءات</th>
              </tr>
            </thead>
            <tbody>
              ${archived
                .map(
                  (o) => `
                <tr>
                  <td><input type="checkbox" class="archive-row-check" data-id="${escapeHtml(o.id)}" ${state.selectedArchiveIds.has(o.id) ? 'checked' : ''} /></td>
                  <td class="tabular-nums"><strong>${escapeHtml(o.orderCode)}</strong></td>
                  <td>${escapeHtml(o.customerName)}<br/><span class="tabular-nums" style="font-size:0.78rem;color:var(--text-muted);">${escapeHtml(o.customerPhone)}</span></td>
                  <td><span class="status-tag status-${escapeHtml(o.status)}">${escapeHtml(ORDER_STATUS_LABELS[o.status] || o.status)}</span></td>
                  <td>${escapeHtml(STORE_CONFIG.paymentAssets[o.paymentMethod]?.label || o.paymentMethod)}</td>
                  <td class="tabular-nums"><strong>${formatMoney(o.grandTotal)}</strong></td>
                  <td style="font-size:0.8rem;">${new Date(o.createdAt).toLocaleString('ar-EG')}</td>
                  <td>
                    <div style="display:flex;gap:4px;flex-wrap:wrap;">
                      ${o.paymentMethod !== 'COD' ? `<button type="button" class="btn btn-outline" data-view-receipt="${escapeHtml(o.id)}" style="min-height:30px;padding:2px 8px;font-size:0.76rem;">الإيصال</button>` : ''}
                      <button type="button" class="btn btn-outline" data-print-order="${escapeHtml(o.id)}" style="min-height:30px;padding:2px 8px;font-size:0.76rem;">طباعة</button>
                      <button type="button" class="btn btn-ghost" data-del-archive="${escapeHtml(o.id)}" style="min-height:30px;padding:2px 8px;font-size:0.76rem;color:#dc2626;">حذف</button>
                    </div>
                  </td>
                </tr>
              `,
                )
                .join('')}
            </tbody>
          </table>
        </div>
      `
      }
    </div>
  `;

  document.getElementById('archiveSelectAll')?.addEventListener('change', (e) => {
    if (e.target.checked) archived.forEach((o) => state.selectedArchiveIds.add(o.id));
    else state.selectedArchiveIds.clear();
    renderArchiveTab();
  });

  el.chefMainContent.querySelectorAll('.archive-row-check').forEach((chk) => {
    chk.addEventListener('change', () => {
      if (chk.checked) state.selectedArchiveIds.add(chk.dataset.id);
      else state.selectedArchiveIds.delete(chk.dataset.id);
      renderArchiveTab();
    });
  });

  document.getElementById('bulkDeleteArchiveBtn')?.addEventListener('click', async () => {
    const ids = Array.from(state.selectedArchiveIds);
    await apiFetch('/api/chef/orders/archive', {
      method: 'DELETE',
      body: JSON.stringify({ ids }),
    });
    state.selectedArchiveIds.clear();
    await fetchOrders();
    showToast('تم حذف الطلبات المحددة من الأرشيف', 'success');
  });

  document.getElementById('clearAllArchiveBtn')?.addEventListener('click', async () => {
    await apiFetch('/api/chef/orders/archive', {
      method: 'DELETE',
      body: JSON.stringify({}),
    });
    state.selectedArchiveIds.clear();
    await fetchOrders();
    showToast('تم مسح الأرشيف بالكامل', 'success');
  });

  el.chefMainContent.querySelectorAll('[data-del-archive]').forEach((b) => {
    b.addEventListener('click', async () => {
      await apiFetch(`/api/chef/orders/${b.dataset.delArchive}`, { method: 'DELETE' });
      state.selectedArchiveIds.delete(b.dataset.delArchive);
      await fetchOrders();
      showToast('تم الحذف', 'success');
    });
  });

  bindOrderCardActions();
}

// --- Tab 3: Sales & Profits Analytics ---

function getAnalyticsStartMs() {
  const now = new Date();
  let periodStart;
  if (state.analyticsPeriod === 'today') {
    periodStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  } else if (state.analyticsPeriod === '7d') {
    periodStart = Date.now() - 7 * 24 * 3600 * 1000;
  } else {
    periodStart = Date.now() - 30 * 24 * 3600 * 1000;
  }
  const resetAtMs = state.settings.profitResetAt ? new Date(state.settings.profitResetAt).getTime() : 0;
  return Math.max(periodStart, resetAtMs);
}

function renderAnalyticsTab() {
  const startMs = getAnalyticsStartMs();
  const finishedOrders = state.orders.filter((o) => {
    if (o.status !== 'finished') return false;
    const t = new Date(o.completedAt || o.updatedAt || o.createdAt).getTime();
    return t >= startMs;
  });

  let totalSales = 0;
  let totalProfit = 0;
  let totalItemsSold = 0;
  const soldItemsRows = [];

  for (const ord of finishedOrders) {
    totalSales += Number(ord.grandTotal || 0);
    let orderProfit = 0;
    for (const it of ord.items || []) {
      const qty = Number(it.quantity || 0);
      const unitProfit = Number(it.unitProfitSnapshot ?? it.unitPrice ?? 0);
      const lineProfit = Number(it.lineProfit ?? unitProfit * qty);
      totalItemsSold += qty;
      orderProfit += lineProfit;
      soldItemsRows.push({
        name: it.name,
        category: it.category || '-',
        qty,
        unitPrice: Number(it.unitPrice || 0),
        lineTotal: Number(it.lineTotal || 0),
        unitProfit,
        lineProfit,
        orderCode: ord.orderCode,
        saleTime: ord.completedAt || ord.createdAt,
      });
    }
    totalProfit += ord.totalProfit !== undefined ? Number(ord.totalProfit) : orderProfit;
  }

  const marginPct = totalSales > 0 ? ((totalProfit / totalSales) * 100).toFixed(1) : '0.0';

  el.chefMainContent.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:16px;">
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        ${[
          ['today', 'اليوم'],
          ['7d', 'آخر 7 أيام'],
          ['30d', 'آخر 30 يوماً'],
        ]
          .map(
            ([k, lbl]) => `
          <button type="button" class="cat-tab-btn ${state.analyticsPeriod === k ? 'active' : ''}" data-period="${k}">${lbl}</button>
        `,
          )
          .join('')}
      </div>
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
        ${state.settings.profitResetAt ? `<span style="font-size:0.8rem;color:var(--text-muted);">بداية الفترة: ${new Date(state.settings.profitResetAt).toLocaleString('ar-EG')}</span>` : ''}
        <button type="button" class="btn btn-crimson" id="resetProfitBtn">تصفير عداد الأرباح</button>
      </div>
    </div>

    <div class="kpi-grid tabular-nums">
      <div class="kpi-box"><div class="kpi-label">إجمالي المبيعات</div><div class="kpi-value">${formatMoney(totalSales)}</div></div>
      <div class="kpi-box"><div class="kpi-label">صافي الربح</div><div class="kpi-value">${formatMoney(totalProfit)}</div></div>
      <div class="kpi-box"><div class="kpi-label">هامش الربح</div><div class="kpi-value">${marginPct}%</div></div>
      <div class="kpi-box"><div class="kpi-label">الطلبات المكتملة</div><div class="kpi-value">${finishedOrders.length}</div></div>
      <div class="kpi-box"><div class="kpi-label">إجمالي القطع المباعة</div><div class="kpi-value">${totalItemsSold}</div></div>
    </div>

    <div style="display:flex;gap:8px;margin-bottom:14px;">
      <button type="button" class="cat-tab-btn ${state.analyticsSubTab === 'orders' ? 'active' : ''}" data-asub="orders">الطلبات المكتملة (${finishedOrders.length})</button>
      <button type="button" class="cat-tab-btn ${state.analyticsSubTab === 'products' ? 'active' : ''}" data-asub="products">سجل المنتجات المباعة (${soldItemsRows.length})</button>
    </div>

    ${
      state.analyticsSubTab === 'orders'
        ? `
      <div class="data-table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>رقم الطلب</th>
              <th>العميل</th>
              <th>الإجمالي</th>
              <th>الربح</th>
              <th>تاريخ الإكمال</th>
              <th>طباعة</th>
            </tr>
          </thead>
          <tbody>
            ${
              finishedOrders.length === 0
                ? '<tr><td colspan="6" style="text-align:center;">لا توجد طلبات مكتملة في هذه الفترة</td></tr>'
                : finishedOrders
                    .map(
                      (o) => `
                  <tr>
                    <td class="tabular-nums"><strong>${escapeHtml(o.orderCode)}</strong></td>
                    <td>${escapeHtml(o.customerName)}</td>
                    <td class="tabular-nums">${formatMoney(o.grandTotal)}</td>
                    <td class="tabular-nums" style="color:var(--brand-forest);font-weight:700;">${formatMoney(o.totalProfit)}</td>
                    <td style="font-size:0.8rem;">${new Date(o.completedAt || o.createdAt).toLocaleString('ar-EG')}</td>
                    <td><button type="button" class="btn btn-outline" data-print-order="${escapeHtml(o.id)}" style="min-height:30px;padding:2px 8px;font-size:0.78rem;">طباعة</button></td>
                  </tr>
                `,
                    )
                    .join('')
            }
          </tbody>
        </table>
      </div>
    `
        : `
      <div class="data-table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>المنتج</th>
              <th>القسم</th>
              <th>الكمية</th>
              <th>سعر الوحدة</th>
              <th>إجمالي البيع</th>
              <th>ربح الوحدة</th>
              <th>إجمالي الربح</th>
              <th>رقم الطلب</th>
              <th>وقت البيع</th>
            </tr>
          </thead>
          <tbody>
            ${
              soldItemsRows.length === 0
                ? '<tr><td colspan="9" style="text-align:center;">لا توجد مبيعات في هذه الفترة</td></tr>'
                : soldItemsRows
                    .map(
                      (r) => `
                  <tr>
                    <td><strong>${escapeHtml(r.name)}</strong></td>
                    <td>${escapeHtml(r.category)}</td>
                    <td class="tabular-nums">${r.qty}</td>
                    <td class="tabular-nums">${formatMoney(r.unitPrice)}</td>
                    <td class="tabular-nums">${formatMoney(r.lineTotal)}</td>
                    <td class="tabular-nums">${formatMoney(r.unitProfit)}</td>
                    <td class="tabular-nums" style="color:var(--brand-forest);font-weight:700;">${formatMoney(r.lineProfit)}</td>
                    <td class="tabular-nums">${escapeHtml(r.orderCode)}</td>
                    <td style="font-size:0.78rem;">${new Date(r.saleTime).toLocaleString('ar-EG')}</td>
                  </tr>
                `,
                    )
                    .join('')
            }
          </tbody>
          <tfoot>
            <tr style="background:var(--bg-subtle);font-weight:800;">
              <td colspan="2">الإجمالي</td>
              <td class="tabular-nums">${totalItemsSold}</td>
              <td>-</td>
              <td class="tabular-nums">${formatMoney(totalSales)}</td>
              <td>-</td>
              <td class="tabular-nums" style="color:var(--brand-forest);">${formatMoney(totalProfit)}</td>
              <td colspan="2"></td>
            </tr>
          </tfoot>
        </table>
      </div>
    `
    }
  `;

  el.chefMainContent.querySelectorAll('[data-period]').forEach((b) => {
    b.addEventListener('click', () => {
      state.analyticsPeriod = b.dataset.period;
      renderAnalyticsTab();
    });
  });

  el.chefMainContent.querySelectorAll('[data-asub]').forEach((b) => {
    b.addEventListener('click', () => {
      state.analyticsSubTab = b.dataset.asub;
      renderAnalyticsTab();
    });
  });

  document.getElementById('resetProfitBtn').addEventListener('click', async () => {
    await apiFetch('/api/chef/settings', {
      method: 'PATCH',
      body: JSON.stringify({ resetProfitCounter: true }),
    });
    state.settingsDirty = false;
    await fetchSettings();
    renderAnalyticsTab();
    showToast('تم تصفير عداد الأرباح لبداية فترة محاسبية جديدة', 'success');
  });

  bindOrderCardActions();
}

// --- Tab 4: Settings, Auto Schedule, Two-Part Timezone & Catalog Preview ---

let tzClockInterval = null;

function renderSettingsTab() {
  if (tzClockInterval) clearInterval(tzClockInterval);

  const s = state.settings;
  const selectedCountry =
    TIMEZONE_COUNTRIES.find((c) => c.code === s.scheduleCountry) || TIMEZONE_COUNTRIES[0];
  const cities = selectedCountry.cities;

  el.chefMainContent.innerHTML = `
    <div class="console-card">
      <h2 style="margin:0 0 16px;font-size:1.2rem;">إعدادات المتجر والجدولة التلقائية</h2>
      <form id="settingsForm">
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:16px;">
          <div class="form-field">
            <label class="form-label">حالة المتجر اليدوية</label>
            <div style="display:flex;align-items:center;gap:10px;">
              <input id="setIsOpen" type="checkbox" ${s.isOpen ? 'checked' : ''} ${s.autoScheduleEnabled ? 'disabled' : ''} style="width:20px;height:20px;" />
              <span>${s.isOpen ? 'المتجر مفتوح ويستقبل الطلبات' : 'المتجر مغلق حالياً'}</span>
            </div>
            ${s.autoScheduleEnabled ? '<div style="font-size:0.78rem;color:#b45309;margin-top:4px;">الوضع اليدوي مقفل لأن الجدولة التلقائية مفعلة. إغلاق المتجر يقوم بمسح الأرشيف تلقائياً.</div>' : '<div style="font-size:0.78rem;color:var(--text-muted);margin-top:4px;">عند تحويل المتجر من مفتوح إلى مغلق يتم مسح الأرشيف تلقائياً.</div>'}
          </div>

          <div class="form-field">
            <label class="form-label">الفتح والإغلاق التلقائي (الجدولة اليومية)</label>
            <div style="display:flex;align-items:center;gap:10px;">
              <input id="setAutoSched" type="checkbox" ${s.autoScheduleEnabled ? 'checked' : ''} style="width:20px;height:20px;" />
              <span>تفعيل الفتح والإغلاق التلقائي يومياً حسب المواعيد</span>
            </div>
          </div>

          <div class="form-field">
            <label class="form-label" for="setOpenTime">موعد الفتح (يدعم 12/24 ساعة)</label>
            <input id="setOpenTime" type="text" class="form-input tabular-nums" value="${escapeHtml(s.openTime)}" placeholder="09:00" />
          </div>

          <div class="form-field">
            <label class="form-label" for="setCloseTime">موعد الإغلاق (يدعم الساعات الليلية مثل 04:00 ص)</label>
            <input id="setCloseTime" type="text" class="form-input tabular-nums" value="${escapeHtml(s.closeTime)}" placeholder="23:59" />
          </div>

          <div class="form-field" style="grid-column:1/-1;">
            <label class="form-label">المنطقة الزمنية للمتجر (التوقيت المحلي للجدولة)</label>
            <button type="button" id="tzToggleBtn" class="btn btn-outline" style="width:100%;justify-content:space-between;">
              <span>${escapeHtml(selectedCountry.name)} — ${escapeHtml(s.scheduleCity)} (${escapeHtml(s.scheduleTimezone)})</span>
              <strong id="tzLiveClock" class="tabular-nums">${formatClockInTimezone(s.scheduleTimezone)}</strong>
            </button>

            <div id="tzPickerBox" style="margin-top:10px;padding:14px;background:var(--bg-subtle);border-radius:10px;display:${state.tzPickerOpen ? 'grid' : 'none'};grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px;">
              <div>
                <label class="form-label" for="tzCountrySelect">1. الدولة</label>
                <select id="tzCountrySelect" class="form-select">
                  ${TIMEZONE_COUNTRIES.map((c) => `<option value="${c.code}" ${c.code === selectedCountry.code ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
                </select>
              </div>
              <div>
                <label class="form-label" for="tzCitySelect">2. ${escapeHtml(selectedCountry.regionLabel)}</label>
                <select id="tzCitySelect" class="form-select">
                  ${cities.map((ct) => `<option value="${escapeHtml(ct.name)}" data-tz="${escapeHtml(ct.timezone)}" ${ct.name === s.scheduleCity ? 'selected' : ''}>${escapeHtml(ct.name)} (${escapeHtml(ct.timezone)})</option>`).join('')}
                </select>
              </div>
            </div>
          </div>

          <div class="form-field">
            <label class="form-label" for="setDeliveryFee">رسوم التوصيل (ج.م)</label>
            <input id="setDeliveryFee" type="number" min="0" step="1" class="form-input tabular-nums" value="${Number(s.deliveryFee || 0)}" />
          </div>

          <div class="form-field">
            <label class="form-label" for="setTransferNumber">رقم التحويل الموحد (المحافظ / إنستا باي)</label>
            <input id="setTransferNumber" type="text" class="form-input tabular-nums" value="${escapeHtml(s.transferNumber)}" />
          </div>

          <div class="form-field">
            <label class="form-label" for="setSupportNumber">رقم خدمة العملاء والشكاوى</label>
            <input id="setSupportNumber" type="text" class="form-input tabular-nums" value="${escapeHtml(s.supportNumber)}" />
          </div>

          <div class="form-field" style="grid-column:1/-1;">
            <label class="form-label" for="setCustomerNote">رسالة الإغلاق للعملاء (تظهر عند إغلاق المتجر)</label>
            <textarea id="setCustomerNote" rows="2" class="form-textarea" placeholder="مثال: نعود للعمل غداً الساعة 9 صباحاً...">${escapeHtml(s.customerNote || '')}</textarea>
          </div>
        </div>

        <button type="submit" class="btn btn-primary" style="margin-top:8px;">حفظ الإعدادات</button>
      </form>
    </div>

    <div class="console-card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:14px;">
        <div>
          <h2 style="margin:0;font-size:1.15rem;">معاينة الكتالوج من Google Sheets (${state.catalog.products?.length || 0} منتج)</h2>
          <span style="font-size:0.8rem;color:var(--text-muted);">تشمل أعمدة التكلفة والربح الخاصة بالإدارة فقط</span>
        </div>
        <button type="button" class="btn btn-outline" id="adminSyncSheetsBtn">تحديث من Google Sheets</button>
      </div>
      <div class="data-table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>الصنف</th>
              <th>القسم</th>
              <th>السعر</th>
              <th>التكلفة</th>
              <th>الربح</th>
            </tr>
          </thead>
          <tbody>
            ${(state.catalog.products || [])
              .map(
                (p) => `
              <tr>
                <td><strong>${escapeHtml(p.name)}</strong></td>
                <td>${escapeHtml(p.category)}</td>
                <td class="tabular-nums">${formatMoney(p.price)}</td>
                <td class="tabular-nums">${formatMoney(p.cost)}</td>
                <td class="tabular-nums" style="color:var(--brand-forest);font-weight:700;">${formatMoney(p.profit)}</td>
              </tr>
            `,
              )
              .join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;

  tzClockInterval = setInterval(() => {
    const clk = document.getElementById('tzLiveClock');
    if (clk) clk.textContent = formatClockInTimezone(state.settings.scheduleTimezone);
  }, 1000);

  const markDirty = () => {
    state.settingsDirty = true;
  };
  el.chefMainContent.querySelectorAll('#settingsForm input, #settingsForm select, #settingsForm textarea').forEach((inp) => {
    inp.addEventListener('input', markDirty);
    inp.addEventListener('change', markDirty);
  });

  document.getElementById('tzToggleBtn').addEventListener('click', () => {
    state.tzPickerOpen = !state.tzPickerOpen;
    document.getElementById('tzPickerBox').style.display = state.tzPickerOpen ? 'grid' : 'none';
  });

  document.getElementById('tzCountrySelect').addEventListener('change', (e) => {
    markDirty();
    const country = TIMEZONE_COUNTRIES.find((c) => c.code === e.target.value) || TIMEZONE_COUNTRIES[0];
    state.settings.scheduleCountry = country.code;
    state.settings.scheduleCity = country.cities[0].name;
    state.settings.scheduleTimezone = country.cities[0].timezone;
    state.tzPickerOpen = true;
    renderSettingsTab();
  });

  document.getElementById('tzCitySelect').addEventListener('change', (e) => {
    markDirty();
    const opt = e.target.selectedOptions[0];
    state.settings.scheduleCity = e.target.value;
    state.settings.scheduleTimezone = opt?.dataset.tz || 'Africa/Cairo';
    renderSettingsTab();
  });

  document.getElementById('setAutoSched').addEventListener('change', (e) => {
    state.settings.autoScheduleEnabled = e.target.checked;
    renderSettingsTab();
  });

  document.getElementById('settingsForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const payload = {
        isOpen: document.getElementById('setIsOpen').checked,
        autoScheduleEnabled: document.getElementById('setAutoSched').checked,
        openTime: document.getElementById('setOpenTime').value.trim(),
        closeTime: document.getElementById('setCloseTime').value.trim(),
        scheduleCountry: state.settings.scheduleCountry,
        scheduleCity: state.settings.scheduleCity,
        scheduleTimezone: state.settings.scheduleTimezone,
        deliveryFee: Number(document.getElementById('setDeliveryFee').value || 0),
        transferNumber: document.getElementById('setTransferNumber').value.trim(),
        supportNumber: document.getElementById('setSupportNumber').value.trim(),
        customerNote: document.getElementById('setCustomerNote').value.trim(),
      };
      const data = await apiFetch('/api/chef/settings', {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      state.settingsDirty = false;
      state.settings = { ...state.settings, ...data.settings };
      syncChannel.postMessage({ type: 'settings-updated' });
      await fetchOrders();
      renderSettingsTab();
      updateHeaderChips();
      showToast('تم حفظ الإعدادات بنجاح', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('adminSyncSheetsBtn').addEventListener('click', async (b) => {
    b.currentTarget.disabled = true;
    try {
      await fetchCatalog(true);
      renderSettingsTab();
      showToast('تمت مزامنة المنتجات بنجاح', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}

// --- Tab 5: Daily Deals Manager & Archive ---

function renderDealsTab() {
  const activeDeals = state.deals.filter((d) => !d.isArchived && new Date(d.expiresAt).getTime() > Date.now());
  const archivedDeals = state.deals.filter((d) => d.isArchived || new Date(d.expiresAt).getTime() <= Date.now());

  el.chefMainContent.innerHTML = `
    <div class="console-card">
      <h2 style="margin:0 0 14px;font-size:1.15rem;">نشر عرض يومي جديد (6 حقول إلزامية)</h2>
      <form id="createDealForm">
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:14px;">
          <div class="form-field">
            <label class="form-label" for="dealImageFile">1. صورة العرض (رفع ملف أو رابط) *</label>
            <input id="dealImageFile" type="file" accept="image/*" class="form-input" style="margin-bottom:6px;" />
            <input id="dealImageUrl" type="url" class="form-input" placeholder="أو رابط صورة https://..." value="${escapeHtml(state.dealImagePreview.startsWith('http') ? state.dealImagePreview : '')}" />
            ${state.dealImagePreview ? `<img src="${escapeHtml(state.dealImagePreview)}" alt="معاينة العرض" style="max-height:110px;margin-top:8px;border-radius:8px;object-fit:contain;border:1px solid var(--border-hairline);" />` : ''}
          </div>

          <div class="form-field">
            <label class="form-label" for="dealName">2. اسم العرض *</label>
            <input id="dealName" type="text" class="form-input" placeholder="مثال: كرتونة التوفير الشهرية" required />
          </div>

          <div class="form-field">
            <label class="form-label" for="dealDesc">3. وصف العرض *</label>
            <textarea id="dealDesc" rows="2" class="form-textarea" placeholder="تفاصيل ومكونات العرض..." required></textarea>
          </div>

          <div class="form-field">
            <label class="form-label" for="dealPrice">4. سعر العرض (ج.م) *</label>
            <input id="dealPrice" type="number" step="0.01" min="0.5" class="form-input tabular-nums" required />
          </div>

          <div class="form-field">
            <label class="form-label" for="dealOrigPrice">5. السعر الأصلي "بدلاً من" *</label>
            <input id="dealOrigPrice" type="number" step="0.01" min="1" class="form-input tabular-nums" required />
          </div>

          <div class="form-field">
            <label class="form-label" for="dealDuration">6. مدة العرض بالساعات (0.25 إلى 720) *</label>
            <input id="dealDuration" type="number" step="0.25" min="0.25" max="720" value="24" class="form-input tabular-nums" required />
          </div>
        </div>
        <button type="submit" class="btn btn-primary" style="margin-top:8px;">نشر العرض الآن</button>
      </form>
    </div>

    <div class="console-card">
      <h3 style="margin:0 0 12px;">العروض النشطة حالياً (${activeDeals.length})</h3>
      ${
        activeDeals.length === 0
          ? '<div class="empty-state-box">لا توجد عروض نشطة حالياً (القسم مخفي تلقائياً من واجهة المتجر).</div>'
          : `
        <div class="orders-admin-grid">
          ${activeDeals
            .map(
              (d) => `
            <div class="admin-order-card">
              <div style="display:flex;gap:12px;align-items:center;">
                <img src="${escapeHtml(d.imageUrl)}" alt="" style="width:72px;height:72px;object-fit:contain;border-radius:8px;border:1px solid var(--border-hairline);background:#fff;" referrerpolicy="no-referrer" />
                <div>
                  <strong>${escapeHtml(d.name)}</strong>
                  <div class="tabular-nums" style="color:var(--brand-forest);font-weight:800;">${formatMoney(d.price)} <span style="text-decoration:line-through;color:var(--text-muted);font-weight:400;">${formatMoney(d.originalPrice)}</span></div>
                  <div style="font-size:0.78rem;color:var(--text-muted);">ينتهي في: ${new Date(d.expiresAt).toLocaleString('ar-EG')}</div>
                </div>
              </div>
              <p style="margin:0;font-size:0.86rem;color:var(--text-secondary);">${escapeHtml(d.description)}</p>
              <button type="button" class="btn btn-crimson" data-end-deal="${escapeHtml(d.id)}" style="min-height:34px;">إنهاء العرض مبكراً</button>
            </div>
          `,
            )
            .join('')}
        </div>
      `
      }
    </div>

    <div class="console-card">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
        <h3 style="margin:0;">أرشيف العروض (${archivedDeals.length})</h3>
        <button type="button" class="btn btn-crimson" id="clearDealsArchiveBtn" ${archivedDeals.length === 0 ? 'disabled' : ''}>مسح أرشيف العروض</button>
      </div>
      ${
        archivedDeals.length === 0
          ? '<div class="empty-state-box">أرشيف العروض فارغ.</div>'
          : `
        <div class="data-table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>العرض</th>
                <th>السعر</th>
                <th>سبب الانتهاء</th>
                <th>تاريخ الانتهاء</th>
                <th>حذف</th>
              </tr>
            </thead>
            <tbody>
              ${archivedDeals
                .map(
                  (d) => `
                <tr>
                  <td><strong>${escapeHtml(d.name)}</strong></td>
                  <td class="tabular-nums">${formatMoney(d.price)} (بدلاً من ${formatMoney(d.originalPrice)})</td>
                  <td>${d.archiveReason === 'manual' ? 'إنهاء يدوي' : 'انتهاء المدة'}</td>
                  <td style="font-size:0.8rem;">${new Date(d.archivedAt || d.expiresAt).toLocaleString('ar-EG')}</td>
                  <td><button type="button" class="btn btn-ghost" data-del-deal="${escapeHtml(d.id)}" style="color:#dc2626;min-height:30px;padding:2px 8px;">حذف</button></td>
                </tr>
              `,
                )
                .join('')}
            </tbody>
          </table>
        </div>
      `
      }
    </div>
  `;

  document.getElementById('dealImageFile').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      state.dealImagePreview = await compressImageFileToDataUrl(file, 1000, 0.84);
      renderDealsTab();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('dealImageUrl').addEventListener('input', (e) => {
    state.dealImagePreview = e.target.value.trim();
  });

  document.getElementById('createDealForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const imageUrl = state.dealImagePreview || document.getElementById('dealImageUrl').value.trim();
    const name = document.getElementById('dealName').value.trim();
    const description = document.getElementById('dealDesc').value.trim();
    const price = Number(document.getElementById('dealPrice').value);
    const originalPrice = Number(document.getElementById('dealOrigPrice').value);
    const durationHours = Number(document.getElementById('dealDuration').value);

    try {
      await apiFetch('/api/chef/deals', {
        method: 'POST',
        body: JSON.stringify({ imageUrl, name, description, price, originalPrice, durationHours }),
      });
      state.dealImagePreview = '';
      await fetchDeals();
      syncChannel.postMessage({ type: 'deals-updated' });
      renderDealsTab();
      showToast('تم نشر العرض بنجاح', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  el.chefMainContent.querySelectorAll('[data-end-deal]').forEach((b) => {
    b.addEventListener('click', async () => {
      await apiFetch(`/api/chef/deals/${b.dataset.endDeal}/end`, { method: 'POST' });
      await fetchDeals();
      syncChannel.postMessage({ type: 'deals-updated' });
      renderDealsTab();
      showToast('تم إنهاء العرض ونقله للأرشيف', 'success');
    });
  });

  el.chefMainContent.querySelectorAll('[data-del-deal]').forEach((b) => {
    b.addEventListener('click', async () => {
      await apiFetch(`/api/chef/deals/${b.dataset.delDeal}`, { method: 'DELETE' });
      await fetchDeals();
      renderDealsTab();
    });
  });

  document.getElementById('clearDealsArchiveBtn')?.addEventListener('click', async () => {
    await apiFetch('/api/chef/deals/archive', { method: 'DELETE' });
    await fetchDeals();
    renderDealsTab();
  });
}

// --- Polling & Cross-Tab Sync ---

setInterval(async () => {
  if (!state.authenticated) return;
  try {
    const probeData = await apiFetch('/api/chef/orders?probe=1');
    if (probeData.probe && probeData.probe !== state.lastProbe) {
      state.lastProbe = probeData.probe;
      await fetchOrders();
    }
    await fetchWaStatus();
    if (!state.settingsDirty) await fetchSettings();
  } catch {
    // Handled inside apiFetch
  }
}, 4000);

syncChannel.addEventListener('message', (e) => {
  if (!state.authenticated) return;
  if (e.data?.type === 'order-placed') {
    void fetchOrders();
  }
});

checkAuthStatus();
