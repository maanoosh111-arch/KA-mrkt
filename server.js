import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import path from 'path';
import {
  archiveDealManually,
  archiveExpiredDeals,
  createDailyDeal,
  createOrder,
  deleteArchivedDeals,
  getActiveDailyDeals,
  getCustomerOrders,
  getOrderById,
  getOrderProbe,
  getSettings,
  listChefOrders,
  listDailyDeals,
  saveSettings,
  softDeleteArchivedOrders,
  updateOrder,
} from './lib/db.js';
import { queueWorker } from './lib/medlink/queue.js';
import { acceptOrderIntoQueue, createMedlinkRouter } from './lib/medlink/router.js';
import { getOrderStatusMapByCode } from './lib/medlink/store.js';
import { whatsappService } from './lib/medlink/whatsapp.js';
import { evaluateScheduleOpen } from './lib/schedule.js';
import { getCatalog, normalizeDigits, toPublicProduct } from './lib/sheets.js';
import { dispatchOrderToWhatsAppRelay, registerInternalWhatsAppDispatcher } from './lib/whatsapp-relay.js';

const PORT = Number.parseInt(process.env.PORT || '3000', 10) || 3000;
const PUBLIC_DIR = path.resolve(process.cwd(), 'public');
const SESSION_COOKIE_NAME = 'chef_session';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const SESSION_SECRET = (process.env.SESSION_SECRET || '').trim() || crypto.randomBytes(32).toString('hex');
const INTERNAL_BRIDGE_TOKEN = crypto.randomBytes(24).toString('hex');

const ELECTRONIC_METHODS = new Set(['vodafone_cash', 'instapay', 'orange_cash', 'etisalat_cash']);
const ALLOWED_METHODS = new Set([...ELECTRONIC_METHODS, 'COD']);

const app = express();
app.set('trust proxy', true);

app.use(express.json({ limit: '15mb' }));
app.use(express.urlencoded({ limit: '15mb', extended: true }));

// Optional explicit CORS origin support (never wildcard on credentialed endpoints)
const ALLOWED_CORS_ORIGINS = new Set(
  (process.env.CORS_ORIGIN || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
);

app.use((req, res, next) => {
  const origin = req.get('Origin');
  if (origin && ALLOWED_CORS_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    if (req.method === 'OPTIONS') return res.sendStatus(204);
  }
  next();
});

// Wire internal WhatsApp relay dispatcher directly to med-link queue
registerInternalWhatsAppDispatcher(async (payload) => {
  return await acceptOrderIntoQueue(payload);
});

// --- Auth & Security Helpers ---

function parseCookies(cookieHeader) {
  const map = {};
  if (!cookieHeader) return map;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) map[k] = decodeURIComponent(v);
  }
  return map;
}

function hashPinWithSalt(pin, saltHex = crypto.randomBytes(16).toString('hex')) {
  const derived = crypto.scryptSync(String(pin), saltHex, 64).toString('hex');
  return `${saltHex}:${derived}`;
}

function verifyPinHash(pin, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [saltHex, expectedHex] = storedHash.split(':');
  const derivedBuf = crypto.scryptSync(String(pin), saltHex, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (derivedBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(derivedBuf, expectedBuf);
}

function verifyEnvPin(inputPin) {
  const envPin = (process.env.CHEF_PIN || '').trim();
  if (!envPin) return null;
  const a = crypto.createHash('sha256').update(String(inputPin)).digest();
  const b = crypto.createHash('sha256').update(envPin).digest();
  return crypto.timingSafeEqual(a, b);
}

function signSessionToken() {
  const payload = {
    role: 'chef',
    exp: Date.now() + SESSION_TTL_MS,
    jti: crypto.randomBytes(12).toString('hex'),
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifySessionToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [encoded, sig] = token.split('.');
  if (!encoded || !sig) return null;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!payload.exp || Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

function setSessionCookie(res, token) {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'Secure',
    'SameSite=None',
    'Partitioned',
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
  ];
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(res) {
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=0`,
  );
}

function checkCsrfIfCookieAuth(req) {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;
  if (req.get('X-Requested-With') === 'XMLHttpRequest') return true;

  const origin = req.get('Origin');
  const host = req.get('X-Forwarded-Host') || req.get('Host');
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      if (originHost === host) return true;
    } catch {
      return false;
    }
  }
  return false;
}

function requireChefAuth(req, res, next) {
  const authHeader = req.get('Authorization') || '';
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (verifySessionToken(token)) {
      return next();
    }
  }

  const cookies = parseCookies(req.headers.cookie || '');
  const cookieToken = cookies[SESSION_COOKIE_NAME];
  if (cookieToken && verifySessionToken(cookieToken)) {
    if (!checkCsrfIfCookieAuth(req)) {
      return res.status(403).json({ error: 'فشل التحقق الأمني للطلب (CSRF)' });
    }
    return next();
  }

  return res.status(401).json({ error: 'يرجى تسجيل الدخول برمز الإدارة أولاً' });
}

// --- Schedule & Deal Expiry Reconciliation ---

let scheduleReconcileLock = false;

async function reconcileStoreSchedule(preloadedSettings = null) {
  if (scheduleReconcileLock) {
    return preloadedSettings || (await getSettings());
  }
  scheduleReconcileLock = true;
  try {
    const settings = preloadedSettings || (await getSettings());
    if (!settings.autoScheduleEnabled) return settings;

    const scheduledOpen = evaluateScheduleOpen(
      settings.openTime,
      settings.closeTime,
      settings.scheduleTimezone || 'Africa/Cairo',
      new Date(),
    );

    if (scheduledOpen === null || scheduledOpen === settings.isOpen) {
      return settings;
    }

    const wasOpen = settings.isOpen;
    const updated = await saveSettings({ isOpen: scheduledOpen });
    if (wasOpen && !scheduledOpen) {
      await softDeleteArchivedOrders();
    }
    return updated;
  } finally {
    scheduleReconcileLock = false;
  }
}

// --- Public Storefront APIs ---

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, timestamp: new Date().toISOString() });
});

app.get('/api/products', async (req, res) => {
  try {
    const fresh = req.query.fresh === '1';
    const catalog = await getCatalog(fresh);
    res.json({
      syncedAt: catalog.syncedAt,
      categories: catalog.categories,
      products: catalog.products.map(toPublicProduct),
    });
  } catch (err) {
    console.error('[api/products] Error:', err.message);
    res.status(502).json({ error: 'تعذر مزامنة المنتجات من جدول البيانات حالياً' });
  }
});

app.get('/api/settings', async (_req, res) => {
  try {
    const settings = await reconcileStoreSchedule();
    res.json({
      isOpen: settings.isOpen,
      openTime: settings.openTime,
      closeTime: settings.closeTime,
      autoScheduleEnabled: settings.autoScheduleEnabled,
      scheduleCountry: settings.scheduleCountry,
      scheduleCity: settings.scheduleCity,
      scheduleTimezone: settings.scheduleTimezone,
      customerNote: settings.customerNote,
      deliveryFee: settings.deliveryFee,
      transferNumber: settings.transferNumber,
      supportNumber: settings.supportNumber,
      currency: 'ج.م',
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/deals', async (_req, res) => {
  try {
    const deals = await getActiveDailyDeals();
    res.json({ deals });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/orders', async (req, res) => {
  try {
    const codesRaw = String(req.query.codes || '');
    const codes = codesRaw.split(',').map((s) => s.trim()).filter(Boolean);
    const phone = String(req.query.phone || '').trim();
    if (codes.length === 0 && !phone) {
      return res.json({ orders: [] });
    }
    const orders = await getCustomerOrders({ codes, phone });
    res.json({ orders });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/orders', async (req, res) => {
  try {
    const settings = await reconcileStoreSchedule();
    if (!settings.isOpen) {
      return res.status(403).json({
        error: settings.customerNote || 'المتجر مغلق حالياً ولا يمكن استقبال طلبات جديدة',
      });
    }

    const body = req.body || {};
    const customerName = String(body.customerName || '').trim();
    const customerPhone = normalizeDigits(String(body.customerPhone || '').trim());
    const phoneDigits = customerPhone.replace(/\D/g, '');
    const fulfillmentType = body.fulfillmentType === 'pickup' ? 'pickup' : 'delivery';
    const deliveryAddress =
      fulfillmentType === 'pickup'
        ? 'استلام من الفرع'
        : String(body.deliveryAddress || '').trim();
    const deliveryNotes = String(body.deliveryNotes || '').trim().slice(0, 1000);
    const paymentMethod = String(body.paymentMethod || 'COD').trim();
    const senderWalletPhone = normalizeDigits(String(body.senderWalletPhone || '').trim());
    const receiptImage = String(body.receiptImage || '').trim();
    const rawItems = Array.isArray(body.items) ? body.items : [];

    if (customerName.length < 2 || customerName.length > 120) {
      return res.status(400).json({ error: 'يرجى إدخال اسم العميل بشكل صحيح (حرفين على الأقل)' });
    }
    if (phoneDigits.length < 8 || phoneDigits.length > 15) {
      return res.status(400).json({ error: 'يرجى إدخال رقم هاتف صحيح (8 أرقام على الأقل)' });
    }
    if (fulfillmentType === 'delivery' && deliveryAddress.length < 4) {
      return res.status(400).json({ error: 'يرجى إدخال عنوان التوصيل بالتفصيل' });
    }
    if (!ALLOWED_METHODS.has(paymentMethod)) {
      return res.status(400).json({ error: 'طريقة الدفع المختارة غير صالحة' });
    }
    if (rawItems.length === 0 || rawItems.length > 100) {
      return res.status(400).json({ error: 'سلة المشتريات فارغة' });
    }

    if (ELECTRONIC_METHODS.has(paymentMethod)) {
      const senderDigits = senderWalletPhone.replace(/\D/g, '');
      if (senderDigits.length < 8 || senderDigits.length > 15) {
        return res.status(400).json({ error: 'يرجى إدخال رقم المحفظة أو حساب إنستا باي المحول منه' });
      }
      if (!receiptImage) {
        return res.status(400).json({ error: 'يرجى إرفاق صورة إيصال التحويل لإتمام الطلب' });
      }
      const validDataUri = /^data:image\/(jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(receiptImage);
      const validHttpUrl = /^https?:\/\/.+/i.test(receiptImage);
      if (!validDataUri && !validHttpUrl) {
        return res.status(400).json({ error: 'صيغة صورة إيصال التحويل غير صالحة' });
      }
    }

    // Strict server-side price and profit resolution
    const [catalog, activeDeals] = await Promise.all([getCatalog(false), getActiveDailyDeals()]);
    const productById = new Map(catalog.products.map((p) => [p.id, p]));
    const dealById = new Map(activeDeals.map((d) => [`deal-${d.id}`, d]));

    const resolvedItems = [];
    let subtotal = 0;
    let totalProfit = 0;

    for (const reqItem of rawItems) {
      const id = String(reqItem?.id || '').trim();
      const qty = Math.min(99, Math.max(1, Number.parseInt(reqItem?.quantity, 10) || 0));
      if (!id || qty <= 0) {
        return res.status(400).json({ error: 'بيانات المنتجات غير صالحة' });
      }

      const prod = productById.get(id);
      const deal = dealById.get(id) || activeDeals.find((d) => d.id === id);

      if (prod) {
        const unitPrice = Number(prod.price);
        const unitProfitSnapshot = Number(prod.profit ?? prod.price);
        const lineTotal = Number((unitPrice * qty).toFixed(2));
        const lineProfit = Number((unitProfitSnapshot * qty).toFixed(2));
        subtotal += lineTotal;
        totalProfit += lineProfit;
        resolvedItems.push({
          id: prod.id,
          name: prod.name,
          category: prod.category,
          quantity: qty,
          unitPrice,
          unitProfitSnapshot,
          lineTotal,
          lineProfit,
          image: prod.image || '',
        });
      } else if (deal) {
        const unitPrice = Number(deal.price);
        const unitProfitSnapshot = unitPrice;
        const lineTotal = Number((unitPrice * qty).toFixed(2));
        const lineProfit = Number((unitProfitSnapshot * qty).toFixed(2));
        subtotal += lineTotal;
        totalProfit += lineProfit;
        resolvedItems.push({
          id: `deal-${deal.id}`,
          name: `${deal.name} (عرض اليوم)`,
          category: 'عروض اليوم',
          quantity: qty,
          unitPrice,
          unitProfitSnapshot,
          lineTotal,
          lineProfit,
          image: deal.imageUrl || '',
        });
      } else {
        return res.status(400).json({ error: 'أحد المنتجات أو العروض لم يعد متوفراً. يرجى تحديث الصفحة.' });
      }
    }

    subtotal = Number(subtotal.toFixed(2));
    totalProfit = Number(totalProfit.toFixed(2));
    const deliveryFee = fulfillmentType === 'pickup' ? 0 : Number(settings.deliveryFee || 0);
    const grandTotal = Number((subtotal + deliveryFee).toFixed(2));

    const order = await createOrder({
      customerName,
      customerPhone,
      deliveryAddress,
      deliveryNotes,
      paymentMethod,
      senderWalletPhone: ELECTRONIC_METHODS.has(paymentMethod) ? senderWalletPhone : '',
      receiptImage: ELECTRONIC_METHODS.has(paymentMethod) ? receiptImage : '',
      items: resolvedItems,
      subtotal,
      deliveryFee,
      grandTotal,
      totalProfit,
    });

    // Fire-and-forget WhatsApp dispatch into med-link queue
    void dispatchOrderToWhatsAppRelay(order).catch((err) => {
      console.warn('[orders] WhatsApp dispatch error:', err.message);
    });

    res.status(201).json({
      order: {
        id: order.id,
        orderCode: order.orderCode,
        status: order.status,
        fulfillmentType,
        deliveryAddress: order.deliveryAddress,
        paymentMethod: order.paymentMethod,
        subtotal: order.subtotal,
        deliveryFee: order.deliveryFee,
        grandTotal: order.grandTotal,
        createdAt: order.createdAt,
      },
    });
  } catch (err) {
    console.error('[POST /api/orders] Error:', err);
    res.status(500).json({ error: err.message || 'تعذر تسجيل الطلب' });
  }
});

// --- Admin Authentication APIs ---

app.get('/api/chef/auth/status', async (req, res) => {
  const settings = await getSettings();
  const envPinSet = Boolean((process.env.CHEF_PIN || '').trim());
  const setupRequired = !envPinSet && !settings.adminPinHash;

  let authenticated = false;
  const authHeader = req.get('Authorization') || '';
  if (authHeader.startsWith('Bearer ') && verifySessionToken(authHeader.slice(7).trim())) {
    authenticated = true;
  } else {
    const cookies = parseCookies(req.headers.cookie || '');
    if (cookies[SESSION_COOKIE_NAME] && verifySessionToken(cookies[SESSION_COOKIE_NAME])) {
      authenticated = true;
    }
  }

  res.json({ authenticated, setupRequired });
});

app.post('/api/chef/setup-pin', async (req, res) => {
  const settings = await getSettings();
  if ((process.env.CHEF_PIN || '').trim() || settings.adminPinHash) {
    return res.status(409).json({ error: 'رمز الإدارة مُعد مسبقاً' });
  }

  const pin = normalizeDigits(String(req.body?.pin || '').trim());
  if (pin.length < 4 || pin.length > 64) {
    return res.status(400).json({ error: 'يجب أن يتكون رمز الإدارة من 4 أحرف أو أرقام على الأقل' });
  }

  const adminPinHash = hashPinWithSalt(pin);
  await saveSettings({ adminPinHash });

  const token = signSessionToken();
  setSessionCookie(res, token);
  res.json({ ok: true, token });
});

app.post('/api/chef/login', async (req, res) => {
  const pin = normalizeDigits(String(req.body?.pin || '').trim());
  if (!pin) {
    return res.status(400).json({ error: 'يرجى إدخال رمز الإدارة' });
  }

  const envCheck = verifyEnvPin(pin);
  if (envCheck !== null) {
    if (!envCheck) return res.status(401).json({ error: 'رمز الإدارة غير صحيح' });
    const token = signSessionToken();
    setSessionCookie(res, token);
    return res.json({ ok: true, token });
  }

  const settings = await getSettings();
  if (!settings.adminPinHash) {
    return res.status(400).json({ error: 'لم يتم إعداد رمز الإدارة بعد', setupRequired: true });
  }

  if (!verifyPinHash(pin, settings.adminPinHash)) {
    return res.status(401).json({ error: 'رمز الإدارة غير صحيح' });
  }

  const token = signSessionToken();
  setSessionCookie(res, token);
  res.json({ ok: true, token });
});

app.post('/api/chef/logout', (_req, res) => {
  clearSessionCookie(res);
  res.json({ ok: true });
});

// --- Protected Admin APIs ---

app.get('/api/chef/catalog', requireChefAuth, async (req, res) => {
  try {
    const fresh = req.query.fresh === '1';
    const catalog = await getCatalog(fresh);
    res.json(catalog);
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

app.get('/api/chef/orders', requireChefAuth, async (req, res) => {
  try {
    await reconcileStoreSchedule();
    if (req.query.probe === '1') {
      const probe = await getOrderProbe();
      return res.json({ probe });
    }
    const orders = await listChefOrders({ includeReceipt: false });
    const relayStatusMap = getOrderStatusMapByCode();
    const enriched = orders.map((o) => ({
      ...o,
      whatsappStatus: relayStatusMap.get(o.orderCode) || null,
    }));
    res.json({ orders: enriched });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/chef/orders/:id/receipt', requireChefAuth, async (req, res) => {
  try {
    const order = await getOrderById(req.params.id);
    if (!order) return res.status(404).json({ error: 'الطلب غير موجود' });
    res.json({
      id: order.id,
      orderCode: order.orderCode,
      paymentMethod: order.paymentMethod,
      senderWalletPhone: order.senderWalletPhone,
      receiptImage: order.receiptImage || '',
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/chef/orders/:id/whatsapp-retry', requireChefAuth, async (req, res) => {
  try {
    const order = await getOrderById(req.params.id);
    if (!order) return res.status(404).json({ error: 'الطلب غير موجود' });
    const relayMap = getOrderStatusMapByCode();
    if (relayMap.has(order.orderCode)) {
      const { retryOrderNow } = await import('./lib/medlink/store.js');
      retryOrderNow(order.orderCode);
      void queueWorker.trigger();
      return res.json({ ok: true, action: 'retried' });
    }
    const result = await dispatchOrderToWhatsAppRelay(order);
    res.json({ ok: true, result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.patch('/api/chef/orders/:id', requireChefAuth, async (req, res) => {
  try {
    const existing = await getOrderById(req.params.id);
    if (!existing) return res.status(404).json({ error: 'الطلب غير موجود' });

    const action = String(req.body?.action || '').trim();
    const nowIso = new Date().toISOString();
    let patch = {};

    if (action === 'start') {
      patch = { status: 'in_progress' };
    } else if (action === 'finish') {
      patch = {
        status: 'finished',
        isPaid: true,
        completedAt: existing.completedAt || nowIso,
      };
    } else if (action === 'reject') {
      const reason = String(req.body?.rejectionReason || '').trim();
      if (!reason) {
        return res.status(400).json({ error: 'يرجى كتابة سبب رفض الطلب' });
      }
      patch = { status: 'rejected', rejectionReason: reason };
    } else if (action === 'archive') {
      patch = { isArchived: true };
    } else if (action === 'unarchive') {
      patch = { isArchived: false };
    } else {
      return res.status(400).json({ error: 'إجراء غير معروف' });
    }

    const updated = await updateOrder(existing.id, patch);
    res.json({ ok: true, order: updated });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/chef/orders/archive', requireChefAuth, async (req, res) => {
  try {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids : null;
    const count = await softDeleteArchivedOrders(ids);
    res.json({ ok: true, deletedCount: count });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/chef/orders/:id', requireChefAuth, async (req, res) => {
  try {
    const count = await softDeleteArchivedOrders([req.params.id]);
    res.json({ ok: true, deletedCount: count });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/chef/settings', requireChefAuth, async (_req, res) => {
  try {
    const settings = await reconcileStoreSchedule();
    const { adminPinHash, ...safe } = settings;
    res.json({ settings: safe });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.patch('/api/chef/settings', requireChefAuth, async (req, res) => {
  try {
    const current = await getSettings();
    const body = req.body || {};
    const patch = {};

    if (body.resetProfitCounter === true) {
      patch.profitResetAt = new Date().toISOString();
    }
    if (body.openTime !== undefined) patch.openTime = String(body.openTime).trim();
    if (body.closeTime !== undefined) patch.closeTime = String(body.closeTime).trim();
    if (body.autoScheduleEnabled !== undefined) patch.autoScheduleEnabled = Boolean(body.autoScheduleEnabled);
    if (body.scheduleCountry !== undefined) patch.scheduleCountry = String(body.scheduleCountry).trim();
    if (body.scheduleCity !== undefined) patch.scheduleCity = String(body.scheduleCity).trim();
    if (body.scheduleTimezone !== undefined) patch.scheduleTimezone = String(body.scheduleTimezone).trim();
    if (body.customerNote !== undefined) patch.customerNote = String(body.customerNote).trim();
    if (body.deliveryFee !== undefined) {
      const fee = Number(body.deliveryFee);
      if (!Number.isFinite(fee) || fee < 0) {
        return res.status(400).json({ error: 'رسوم التوصيل يجب أن تكون رقماً غير سالب' });
      }
      patch.deliveryFee = fee;
    }
    if (body.transferNumber !== undefined) patch.transferNumber = normalizeDigits(String(body.transferNumber).trim());
    if (body.supportNumber !== undefined) patch.supportNumber = normalizeDigits(String(body.supportNumber).trim());

    if (body.isOpen !== undefined && !Boolean(patch.autoScheduleEnabled ?? current.autoScheduleEnabled)) {
      patch.isOpen = Boolean(body.isOpen);
    }

    let updated = await saveSettings(patch);

    // If manually closed from Open -> Closed, auto-clear archived orders
    if (!updated.autoScheduleEnabled && current.isOpen && !updated.isOpen) {
      await softDeleteArchivedOrders();
    }

    updated = await reconcileStoreSchedule(updated);
    const { adminPinHash, ...safe } = updated;
    res.json({ ok: true, settings: safe });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// --- Admin Daily Deals APIs ---

app.get('/api/chef/deals', requireChefAuth, async (_req, res) => {
  try {
    const deals = await listDailyDeals();
    res.json({ deals });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/chef/deals', requireChefAuth, async (req, res) => {
  try {
    const body = req.body || {};
    const name = String(body.name || '').trim();
    const description = String(body.description || '').trim();
    const imageUrl = String(body.imageUrl || '').trim();
    const price = Number(body.price);
    const originalPrice = Number(body.originalPrice);
    const durationHours = Number(body.durationHours);

    if (!name || !description || !imageUrl) {
      return res.status(400).json({ error: 'جميع الحقول مطلوبة: الصورة، الاسم، الوصف، الأسعار، والمدة' });
    }
    const isValidImage =
      /^https?:\/\/.+/i.test(imageUrl) || /^data:image\/(jpeg|jpg|png|webp|gif);base64,/i.test(imageUrl);
    if (!isValidImage) {
      return res.status(400).json({ error: 'يرجى رفع صورة صالحة أو إدخال رابط صورة HTTP/HTTPS صحيح' });
    }
    if (!Number.isFinite(price) || price <= 0) {
      return res.status(400).json({ error: 'سعر العرض يجب أن يكون أكبر من صفر' });
    }
    if (!Number.isFinite(originalPrice) || originalPrice <= price) {
      return res.status(400).json({ error: 'السعر الأصلي (بدلاً من) يجب أن يكون أكبر من سعر العرض' });
    }
    if (!Number.isFinite(durationHours) || durationHours < 0.25 || durationHours > 720) {
      return res.status(400).json({ error: 'مدة العرض يجب أن تكون بين 0.25 و 720 ساعة' });
    }

    const deal = await createDailyDeal({
      name,
      description,
      imageUrl,
      price,
      originalPrice,
      durationHours,
    });
    res.status(201).json({ ok: true, deal });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/chef/deals/:id/end', requireChefAuth, async (req, res) => {
  try {
    const deal = await archiveDealManually(req.params.id);
    if (!deal) return res.status(404).json({ error: 'العرض غير موجود' });
    res.json({ ok: true, deal });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/chef/deals/archive', requireChefAuth, async (_req, res) => {
  try {
    const deletedCount = await deleteArchivedDeals(null);
    res.json({ ok: true, deletedCount });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/chef/deals/:id', requireChefAuth, async (req, res) => {
  try {
    const deletedCount = await deleteArchivedDeals(req.params.id);
    res.json({ ok: true, deletedCount });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// --- Integrated WhatsApp Relay Router ---
app.use(
  '/887med-link999/api',
  createMedlinkRouter({
    requireChefAuth,
    internalBridgeToken: INTERNAL_BRIDGE_TOKEN,
  }),
);

// --- Hidden Guessable Admin / Relay Routes (Serve public storefront cleanly) ---
app.get(['/chef', '/chef/*', '/med-link', '/med-link/*', '/admin', '/admin/*'], (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

// --- Obscure Admin & Relay UI Entry Points ---
app.get(['/887chef999', '/887chef999/'], (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, '887chef999', 'index.html'));
});

app.get(['/887med-link999', '/887med-link999/'], (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, '887med-link999', 'index.html'));
});

// --- Static Public Assets ---
app.use(
  express.static(PUBLIC_DIR, {
    index: false,
    setHeaders: (res, filePath) => {
      if (/\.(html|js|css)$/i.test(filePath) || filePath.endsWith('sw.js')) {
        res.setHeader('Cache-Control', 'no-cache, must-revalidate');
      }
    },
  }),
);

// --- SPA Fallback for Clean Product Slug Deep-Links ---
app.get('*', (req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: 'Endpoint not found' });
  }
  const indexPath = path.join(PUBLIC_DIR, 'index.html');
  if (fs.existsSync(indexPath)) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    return res.sendFile(indexPath);
  }
  return res.status(404).send('Not found');
});

// --- Background Timers & Startup ---
const scheduleTimer = setInterval(() => {
  void reconcileStoreSchedule().catch((err) => {
    console.warn('[scheduler] Error:', err.message);
  });
}, 15_000);

const dealsTimer = setInterval(() => {
  void archiveExpiredDeals().catch((err) => {
    console.warn('[deals] Expiry check error:', err.message);
  });
}, 30_000);

const server = app.listen(PORT, '0.0.0.0', async () => {
  console.log(`خالد الصالح - ماركت listening on http://0.0.0.0:${PORT}`);
  await reconcileStoreSchedule().catch(() => {});
  await archiveExpiredDeals().catch(() => {});
  queueWorker.start();
  void whatsappService.initIfSavedSession();
});

async function shutdown(signal) {
  console.log(`Received ${signal}, shutting down gracefully...`);
  clearInterval(scheduleTimer);
  clearInterval(dealsTimer);
  queueWorker.stop();
  await whatsappService.disconnect().catch(() => {});
  server.close(() => {
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 5000).unref();
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
