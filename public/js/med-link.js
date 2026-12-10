import { escapeHtml, normalizeDigits } from './config.js';

if (window.location.hash === '#catalogSection') {
  window.history.replaceState(null, '', window.location.pathname + window.location.search);
}

const state = {
  authenticated: false,
  setupRequired: false,
  authToken: '',
  activeTab: 'connection',
  statusData: null,
  orders: [],
  queueFilter: 'all',
  queueSearch: '',
  generatedSecret: '',
  testMode: 'sample_order',
  testMessage: '',
};

const el = {
  pinGateWrap: document.getElementById('pinGateWrap'),
  pinGateTitle: document.getElementById('pinGateTitle'),
  pinGateDesc: document.getElementById('pinGateDesc'),
  pinGateForm: document.getElementById('pinGateForm'),
  pinInput: document.getElementById('pinInput'),
  pinSubmitBtn: document.getElementById('pinSubmitBtn'),
  pinErrorMsg: document.getElementById('pinErrorMsg'),
  relayConsoleShell: document.getElementById('relayConsoleShell'),
  relayHeaderChip: document.getElementById('relayHeaderChip'),
  logoutBtn: document.getElementById('logoutBtn'),
  relayMainContent: document.getElementById('relayMainContent'),
  toastContainer: document.getElementById('toastContainer'),
};

function showToast(msg, type = 'default') {
  const d = document.createElement('div');
  d.className = `toast-item ${type}`;
  d.textContent = msg;
  el.toastContainer.appendChild(d);
  setTimeout(() => d.remove(), 3200);
}

async function apiFetch(url, options = {}) {
  const headers = {
    'X-Requested-With': 'XMLHttpRequest',
    ...(options.headers || {}),
  };
  if (state.authToken) headers.Authorization = `Bearer ${state.authToken}`;
  if (options.body) headers['Content-Type'] = 'application/json';

  const res = await fetch(url, { ...options, credentials: 'include', headers });
  if (res.status === 401 && !url.includes('/auth/') && !url.includes('/login') && !url.includes('/setup-pin')) {
    state.authenticated = false;
    state.authToken = '';
    renderAuthGate();
    throw new Error('انتهت الجلسة');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

async function checkAuth() {
  const data = await apiFetch('/api/chef/auth/status');
  state.authenticated = Boolean(data.authenticated);
  state.setupRequired = Boolean(data.setupRequired);
  renderAuthGate();
  if (state.authenticated) await refreshRelayData();
}

function renderAuthGate() {
  if (state.authenticated) {
    el.pinGateWrap.hidden = true;
    el.relayConsoleShell.hidden = false;
    return;
  }
  el.pinGateWrap.hidden = false;
  el.relayConsoleShell.hidden = true;
  el.pinErrorMsg.hidden = true;
  if (state.setupRequired) {
    el.pinGateTitle.textContent = 'إعداد رمز الإدارة لأول مرة';
    el.pinGateDesc.textContent = 'اختر رمز مرور لحماية لوحة الإدارة والواتساب (4 أحرف على الأقل)';
    el.pinSubmitBtn.textContent = 'حفظ الرمز والدخول';
  } else {
    el.pinGateTitle.textContent = 'لوحة ربط إشعارات واتساب';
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
    const data = await apiFetch(endpoint, { method: 'POST', body: JSON.stringify({ pin }) });
    state.authToken = data.token || '';
    state.authenticated = true;
    state.setupRequired = false;
    renderAuthGate();
    await refreshRelayData();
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

async function refreshRelayData() {
  try {
    const params = new URLSearchParams({
      status: state.queueFilter,
      search: state.queueSearch,
    });
    const [statusData, ordersData] = await Promise.all([
      apiFetch('/887med-link999/api/status'),
      apiFetch(`/887med-link999/api/orders?${params.toString()}`),
    ]);
    state.statusData = statusData;
    state.orders = ordersData.orders || [];
    updateHeaderChip();
    renderActiveTab();
  } catch {
    // Handled by apiFetch
  }
}

function updateHeaderChip() {
  const wa = state.statusData?.whatsapp || {};
  if (wa.status === 'connected') {
    el.relayHeaderChip.className = 'status-tag status-connected';
    el.relayHeaderChip.textContent = `متصل (${wa.connectedPhone || 'جاهز'})`;
  } else if (wa.status === 'qr_ready') {
    el.relayHeaderChip.className = 'status-tag status-pending';
    el.relayHeaderChip.textContent = 'بانتظار مسح رمز QR';
  } else if (wa.status === 'connecting') {
    el.relayHeaderChip.className = 'status-tag status-in_progress';
    el.relayHeaderChip.textContent = 'جارٍ الاتصال...';
  } else {
    el.relayHeaderChip.className = 'status-tag status-disconnected';
    el.relayHeaderChip.textContent = 'غير متصل';
  }
}

document.querySelectorAll('.console-tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.console-tab-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.activeTab = btn.dataset.tab;
    renderActiveTab();
  });
});

function renderActiveTab() {
  if (!state.statusData) return;
  if (state.activeTab === 'connection') renderConnectionTab();
  else if (state.activeTab === 'queue') renderQueueTab();
  else if (state.activeTab === 'phone') renderPhoneTab();
  else if (state.activeTab === 'api') renderApiTab();
}

function renderConnectionTab() {
  const wa = state.statusData.whatsapp || {};
  const cfg = state.statusData.config || {};

  el.relayMainContent.innerHTML = `
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(310px,1fr));gap:18px;">
      <div class="console-card">
        <h2 style="margin:0 0 12px;font-size:1.15rem;">حالة اتصال WhatsApp Web</h2>
        <div style="margin-bottom:14px;">
          <div>الحالة الحالية: <strong>${escapeHtml(wa.status)}</strong></div>
          ${wa.connectedPhone ? `<div>الحساب المرتبط: <strong class="tabular-nums">${escapeHtml(wa.connectedPhone)}</strong></div>` : ''}
          <div>رقم الاستلام المستهدف: <strong class="tabular-nums">${escapeHtml(cfg.targetJid || cfg.recipientNumber)}</strong></div>
          ${wa.lastError ? `<div style="color:#dc2626;font-size:0.86rem;margin-top:6px;">${escapeHtml(wa.lastError)}</div>` : ''}
        </div>

        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:16px;">
          <button type="button" id="waConnectBtn" class="btn btn-primary" ${wa.status === 'connected' || wa.status === 'connecting' ? 'disabled' : ''}>بدء الاتصال / توليد QR</button>
          <button type="button" id="waDisconnectBtn" class="btn btn-outline" ${wa.status === 'disconnected' ? 'disabled' : ''}>فصل مؤقت</button>
          <button type="button" id="waLogoutBtn" class="btn btn-crimson">تسجيل خروج ومسح الجلسة</button>
        </div>

        ${
          wa.qrDataUrl
            ? `
          <div style="text-align:center;padding:16px;background:var(--bg-subtle);border-radius:12px;">
            <img src="${escapeHtml(wa.qrDataUrl)}" alt="رمز QR لربط واتساب" style="width:240px;height:240px;margin-inline:auto;border-radius:10px;background:#fff;padding:8px;" />
            <p style="margin:10px 0 0;font-size:0.86rem;color:var(--text-secondary);">
              افتح تطبيق واتساب على الهاتف ← الأجهزة المرتبطة ← ربط جهاز ← امسح هذا الرمز.
            </p>
          </div>
        `
            : wa.status === 'connected'
              ? '<div style="background:#dcfce7;color:#166534;padding:14px;border-radius:10px;font-weight:700;">واتساب متصل وجاهز لإرسال تنبيهات الطلبات وإيصالات التحويل تلقائياً.</div>'
              : '<div style="background:var(--bg-subtle);padding:14px;border-radius:10px;font-size:0.88rem;color:var(--text-secondary);">اضغط على "بدء الاتصال / توليد QR" لعرض رمز الربط.</div>'
        }
      </div>

      <div class="console-card">
        <h2 style="margin:0 0 12px;font-size:1.15rem;">إرسال رسالة اختبار فورية</h2>
        <form id="testMsgForm">
          <div class="form-field">
            <label class="form-label" for="testModeSelect">نوع الاختبار</label>
            <select id="testModeSelect" class="form-select">
              <option value="sample_order" ${state.testMode === 'sample_order' ? 'selected' : ''}>نموذج طلب كامل بالعربية</option>
              <option value="text" ${state.testMode === 'text' ? 'selected' : ''}>رسالة نصية مخصصة</option>
            </select>
          </div>
          ${
            state.testMode === 'text'
              ? `
            <div class="form-field">
              <label class="form-label" for="testMsgInput">نص الرسالة</label>
              <textarea id="testMsgInput" rows="3" class="form-textarea" placeholder="اكتب رسالة اختبار...">${escapeHtml(state.testMessage)}</textarea>
            </div>
          `
              : ''
          }
          <button type="submit" class="btn btn-primary" ${!wa.isConnected ? 'disabled' : ''}>إرسال رسالة الاختبار الآن</button>
        </form>
      </div>
    </div>
  `;

  document.getElementById('waConnectBtn').addEventListener('click', async () => {
    await apiFetch('/887med-link999/api/connect', { method: 'POST' });
    showToast('جارٍ تهيئة الاتصال بواتساب...', 'success');
    await refreshRelayData();
  });

  document.getElementById('waDisconnectBtn').addEventListener('click', async () => {
    await apiFetch('/887med-link999/api/disconnect', { method: 'POST' });
    await refreshRelayData();
  });

  document.getElementById('waLogoutBtn').addEventListener('click', async () => {
    await apiFetch('/887med-link999/api/logout', { method: 'POST' });
    showToast('تم مسح جلسة واتساب', 'success');
    await refreshRelayData();
  });

  document.getElementById('testModeSelect').addEventListener('change', (e) => {
    state.testMode = e.target.value;
    renderConnectionTab();
  });

  document.getElementById('testMsgInput')?.addEventListener('input', (e) => {
    state.testMessage = e.target.value;
  });

  document.getElementById('testMsgForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await apiFetch('/887med-link999/api/test', {
        method: 'POST',
        body: JSON.stringify({ mode: state.testMode, message: state.testMessage }),
      });
      showToast('تم إرسال رسالة الاختبار إلى واتساب بنجاح', 'success');
      await refreshRelayData();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}

function renderQueueTab() {
  const stats = state.statusData.stats || { total: 0, sent: 0, pending: 0, failed: 0 };
  const logs = state.statusData.logs || [];

  el.relayMainContent.innerHTML = `
    <div class="kpi-grid tabular-nums">
      <div class="kpi-box"><div class="kpi-label">إجمالي الطلبات</div><div class="kpi-value">${stats.total}</div></div>
      <div class="kpi-box"><div class="kpi-label">تم الإرسال</div><div class="kpi-value">${stats.sent}</div></div>
      <div class="kpi-box"><div class="kpi-label">في الانتظار</div><div class="kpi-value">${stats.pending}</div></div>
      <div class="kpi-box"><div class="kpi-label">فشل الإرسال</div><div class="kpi-value" style="color:#dc2626;">${stats.failed}</div></div>
    </div>

    <div class="console-card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:14px;">
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          ${[
            ['all', 'الكل'],
            ['sent', 'تم الإرسال'],
            ['pending', 'في الانتظار'],
            ['failed', 'فشل'],
          ]
            .map(
              ([k, lbl]) => `
            <button type="button" class="cat-tab-btn ${state.queueFilter === k ? 'active' : ''}" data-qfilter="${k}">${lbl}</button>
          `,
            )
            .join('')}
        </div>
        <input id="queueSearchInput" type="search" class="form-input" style="max-width:260px;" placeholder="بحث برقم الطلب أو العميل..." value="${escapeHtml(state.queueSearch)}" />
      </div>

      <div class="data-table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>رقم الطلب</th>
              <th>العميل</th>
              <th>الإجمالي</th>
              <th>إيصال</th>
              <th>الحالة</th>
              <th>المحاولات</th>
              <th>آخر خطأ</th>
              <th>إجراء</th>
            </tr>
          </thead>
          <tbody>
            ${
              state.orders.length === 0
                ? '<tr><td colspan="8" style="text-align:center;">لا توجد طلبات في الطابور</td></tr>'
                : state.orders
                    .map(
                      (o) => `
                  <tr>
                    <td class="tabular-nums"><strong>${escapeHtml(o.orderId)}</strong></td>
                    <td>${escapeHtml(o.customerName)}<br/><span class="tabular-nums" style="font-size:0.78rem;color:var(--text-muted);">${escapeHtml(o.customerPhone)}</span></td>
                    <td class="tabular-nums">${o.totalAmount} ${escapeHtml(o.currency)}</td>
                    <td>${o.hasReceipt ? 'نعم (صورة)' : 'لا'}</td>
                    <td><span class="status-tag status-${escapeHtml(o.status === 'sent' ? 'sent' : o.status === 'failed' ? 'failed' : 'pending')}">${escapeHtml(o.status)}</span></td>
                    <td class="tabular-nums">${o.attempts} / ${o.maxAttempts}</td>
                    <td style="font-size:0.78rem;color:#dc2626;max-width:220px;">${escapeHtml(o.lastError || '-')}</td>
                    <td><button type="button" class="btn btn-outline" data-retry-order="${escapeHtml(o.orderId)}" style="min-height:30px;padding:2px 8px;font-size:0.76rem;">إعادة إرسال</button></td>
                  </tr>
                `,
                    )
                    .join('')
            }
          </tbody>
        </table>
      </div>
    </div>

    <div class="console-card">
      <h3 style="margin:0 0 12px;">أحدث سجلات النظام</h3>
      <div class="data-table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>الوقت</th>
              <th>المستوى</th>
              <th>الحدث</th>
              <th>التفاصيل</th>
            </tr>
          </thead>
          <tbody>
            ${
              logs.length === 0
                ? '<tr><td colspan="4" style="text-align:center;">لا توجد سجلات بعد</td></tr>'
                : logs
                    .slice(0, 30)
                    .map(
                      (l) => `
                  <tr>
                    <td class="tabular-nums" style="font-size:0.78rem;">${new Date(l.timestamp).toLocaleString('ar-EG')}</td>
                    <td>${escapeHtml(l.level)}</td>
                    <td><strong>${escapeHtml(l.event)}</strong></td>
                    <td style="font-size:0.78rem;direction:ltr;">${escapeHtml(JSON.stringify(l.details || {}))}</td>
                  </tr>
                `,
                    )
                    .join('')
            }
          </tbody>
        </table>
      </div>
    </div>
  `;

  el.relayMainContent.querySelectorAll('[data-qfilter]').forEach((b) => {
    b.addEventListener('click', () => {
      state.queueFilter = b.dataset.qfilter;
      void refreshRelayData();
    });
  });

  document.getElementById('queueSearchInput').addEventListener('input', (e) => {
    state.queueSearch = e.target.value;
    void refreshRelayData();
  });

  el.relayMainContent.querySelectorAll('[data-retry-order]').forEach((b) => {
    b.addEventListener('click', async () => {
      await apiFetch(`/887med-link999/api/orders/${encodeURIComponent(b.dataset.retryOrder)}/retry`, {
        method: 'POST',
      });
      showToast('تمت إعادة الجدولة للإرسال الفوري', 'success');
      await refreshRelayData();
    });
  });
}

function renderPhoneTab() {
  const cfg = state.statusData.config || {};
  el.relayMainContent.innerHTML = `
    <div class="console-card" style="max-width:600px;">
      <h2 style="margin:0 0 14px;font-size:1.15rem;">إعدادات أرقام الواتساب</h2>
      <form id="phoneConfigForm">
        <div class="form-field">
          <label class="form-label" for="cfgSender">رقم المرسل (للمرجعية)</label>
          <input id="cfgSender" type="text" class="form-input tabular-nums" value="${escapeHtml(cfg.senderNumber || '')}" required />
        </div>
        <div class="form-field">
          <label class="form-label" for="cfgRecipient">رقم المستلم (الذي تصله إشعارات الطلبات)</label>
          <input id="cfgRecipient" type="text" class="form-input tabular-nums" value="${escapeHtml(cfg.recipientNumber || '')}" required />
          <div style="font-size:0.8rem;color:var(--text-muted);margin-top:4px;">معرّف واتساب الحالي: <strong class="tabular-nums">${escapeHtml(cfg.targetJid || '-')}</strong></div>
        </div>
        <div class="form-field">
          <label class="form-label" for="cfgCountry">كود الدولة الافتراضي (مثال: 20 لمصر، 966 للسعودية)</label>
          <input id="cfgCountry" type="text" class="form-input tabular-nums" value="${escapeHtml(cfg.defaultCountryCode || '20')}" required />
        </div>
        <button type="submit" class="btn btn-primary">حفظ إعدادات الأرقام</button>
      </form>
    </div>
  `;

  document.getElementById('phoneConfigForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await apiFetch('/887med-link999/api/config', {
        method: 'POST',
        body: JSON.stringify({
          senderNumber: normalizeDigits(document.getElementById('cfgSender').value).trim(),
          recipientNumber: normalizeDigits(document.getElementById('cfgRecipient').value).trim(),
          defaultCountryCode: normalizeDigits(document.getElementById('cfgCountry').value).trim(),
        }),
      });
      showToast('تم حفظ إعدادات الأرقام بنجاح', 'success');
      await refreshRelayData();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
}

function renderApiTab() {
  const cfg = state.statusData.config || {};
  const endpointUrl = `${window.location.origin}/887med-link999/api/orders`;
  el.relayMainContent.innerHTML = `
    <div class="console-card" style="max-width:720px;">
      <h2 style="margin:0 0 10px;font-size:1.15rem;">مفتاح Webhook ووضع API الخارجي</h2>
      <p style="margin:0 0 14px;color:var(--text-secondary);font-size:0.9rem;">
        الإرسال الداخلي من متجر خالد الصالح يعمل تلقائياً بدون إعداد إضافي. يمكنك توليد مفتاح <code>X-Webhook-Secret</code> لربط أنظمة خارجية.
      </p>

      <div style="margin-bottom:14px;">
        <div>حالة المفتاح الخارجي: <strong>${cfg.hasWebhookSecret ? 'مُفعل (محفوظ مشفراً)' : 'غير مُعد بعد'}</strong></div>
      </div>

      <button type="button" id="genSecretBtn" class="btn btn-primary">توليد / تدوير مفتاح X-Webhook-Secret</button>

      ${
        state.generatedSecret
          ? `
        <div style="margin-top:14px;padding:12px;background:#fef3c7;border:1px solid #fde68a;border-radius:10px;">
          <div style="font-weight:700;margin-bottom:6px;">انسخ هذا المفتاح الآن (يظهر مرة واحدة فقط):</div>
          <div style="display:flex;gap:8px;">
            <input type="text" readonly class="form-input tabular-nums" style="direction:ltr;" value="${escapeHtml(state.generatedSecret)}" />
            <button type="button" id="copySecretBtn" class="btn btn-outline">نسخ</button>
          </div>
        </div>
      `
          : ''
      }

      <div style="margin-top:18px;padding:12px;background:var(--bg-subtle);border-radius:10px;direction:ltr;text-align:left;font-size:0.84rem;">
        <strong>POST ${escapeHtml(endpointUrl)}</strong><br/>
        Headers: <code>Content-Type: application/json</code>, <code>X-Webhook-Secret: &lt;secret&gt;</code>
      </div>
    </div>
  `;

  document.getElementById('genSecretBtn').addEventListener('click', async () => {
    const data = await apiFetch('/887med-link999/api/webhook-secret', { method: 'POST' });
    state.generatedSecret = data.secret || '';
    await refreshRelayData();
    showToast('تم توليد مفتاح Webhook جديد', 'success');
  });

  document.getElementById('copySecretBtn')?.addEventListener('click', async () => {
    await navigator.clipboard.writeText(state.generatedSecret).catch(() => {});
    showToast('تم نسخ المفتاح', 'success');
  });
}

// Auto-poll status & queue every 4s while keeping phone config form undisturbed
setInterval(() => {
  if (!state.authenticated || state.activeTab === 'phone') return;
  void refreshRelayData();
}, 4000);

checkAuth();
