import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const MEDLINK_PATH = path.join(DATA_DIR, 'medlink.json');
const TMP_MEDLINK_PATH = '/tmp/medlink-store.json';
let activePath = MEDLINK_PATH;

function defaultMedlinkState() {
  return {
    config: {
      senderNumber: (process.env.DEFAULT_SENDER_NUMBER || '0123456789').trim(),
      recipientNumber: (process.env.DEFAULT_RECIPIENT_NUMBER || '0123456789').trim(),
      defaultCountryCode: (process.env.DEFAULT_COUNTRY_CODE || '20').trim(),
    },
    webhookSecretHash: null,
    orders: [],
    logs: [],
  };
}

function ensureWritablePath() {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.accessSync(DATA_DIR, fs.constants.W_OK);
    activePath = MEDLINK_PATH;
  } catch {
    activePath = TMP_MEDLINK_PATH;
  }
}

function readStore() {
  ensureWritablePath();
  try {
    if (!fs.existsSync(activePath)) {
      const init = defaultMedlinkState();
      writeStore(init);
      return init;
    }
    const parsed = JSON.parse(fs.readFileSync(activePath, 'utf8'));
    return {
      config: { ...defaultMedlinkState().config, ...(parsed.config || {}) },
      webhookSecretHash: parsed.webhookSecretHash || null,
      orders: Array.isArray(parsed.orders) ? parsed.orders : [],
      logs: Array.isArray(parsed.logs) ? parsed.logs : [],
    };
  } catch {
    return defaultMedlinkState();
  }
}

function writeStore(state) {
  ensureWritablePath();
  const tmp = `${activePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(tmp, activePath);
}

export function appendLog(level, event, details = {}) {
  const store = readStore();
  store.logs.unshift({
    id: crypto.randomUUID(),
    level,
    event,
    details,
    timestamp: new Date().toISOString(),
  });
  if (store.logs.length > 100) store.logs.length = 100;
  writeStore(store);
}

export function getLogs() {
  return readStore().logs;
}

export function getAppConfig() {
  return readStore().config;
}

export function updateAppConfig(patch) {
  const store = readStore();
  store.config = { ...store.config, ...patch };
  writeStore(store);
  return store.config;
}

export function setWebhookSecretHash(hash) {
  const store = readStore();
  store.webhookSecretHash = hash;
  writeStore(store);
}

export function getWebhookSecretHash() {
  return readStore().webhookSecretHash;
}

export function enqueueOrder({ orderId, customerName, customerPhone, totalAmount, currency, formattedMessage, paymentReceiptUrl }) {
  const store = readStore();
  const existing = store.orders.find((o) => o.orderId === orderId);
  if (existing) {
    return { created: false, order: existing };
  }

  const now = new Date().toISOString();
  const entry = {
    orderId,
    customerName,
    customerPhone,
    totalAmount: Number(totalAmount || 0),
    currency: currency || 'ج.م',
    formattedMessage,
    paymentReceiptUrl: paymentReceiptUrl || '',
    hasReceipt: Boolean(paymentReceiptUrl),
    status: 'pending',
    attempts: 0,
    maxAttempts: 5,
    nextRetryAt: Date.now(),
    lastError: '',
    whatsappMessageId: '',
    resolvedJid: '',
    createdAt: now,
    updatedAt: now,
    sentAt: null,
  };

  store.orders.unshift(entry);
  if (store.orders.length > 500) store.orders.length = 500;
  writeStore(store);
  return { created: true, order: entry };
}

export function recoverInterruptedSendingOrders() {
  const store = readStore();
  let count = 0;
  const now = new Date().toISOString();
  store.orders = store.orders.map((o) => {
    if (o.status === 'sending') {
      count += 1;
      return { ...o, status: 'pending', nextRetryAt: Date.now(), updatedAt: now };
    }
    return o;
  });
  if (count > 0) writeStore(store);
  return count;
}

export function getNextDueOrder(nowMs = Date.now()) {
  const store = readStore();
  const due = store.orders
    .filter((o) => o.status === 'pending' && Number(o.nextRetryAt || 0) <= nowMs)
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  return due[0] || null;
}

export function claimOrderForSending(orderId) {
  const store = readStore();
  const idx = store.orders.findIndex((o) => o.orderId === orderId && o.status === 'pending');
  if (idx === -1) return false;
  store.orders[idx].status = 'sending';
  store.orders[idx].updatedAt = new Date().toISOString();
  writeStore(store);
  return true;
}

export function markOrderSent(orderId, messageId, resolvedJid) {
  const store = readStore();
  const idx = store.orders.findIndex((o) => o.orderId === orderId);
  if (idx === -1) return;
  const now = new Date().toISOString();
  store.orders[idx] = {
    ...store.orders[idx],
    status: 'sent',
    attempts: store.orders[idx].attempts + 1,
    whatsappMessageId: messageId || '',
    resolvedJid: resolvedJid || '',
    lastError: '',
    sentAt: now,
    updatedAt: now,
  };
  writeStore(store);
}

export function markOrderRetryOrFail(orderId, status, nextRetryAt, errorMessage) {
  const store = readStore();
  const idx = store.orders.findIndex((o) => o.orderId === orderId);
  if (idx === -1) return;
  store.orders[idx] = {
    ...store.orders[idx],
    status,
    attempts: store.orders[idx].attempts + 1,
    nextRetryAt: nextRetryAt || Date.now(),
    lastError: errorMessage || '',
    updatedAt: new Date().toISOString(),
  };
  writeStore(store);
}

export function releaseOrderWithoutAttemptPenalty(orderId, reason) {
  const store = readStore();
  const idx = store.orders.findIndex((o) => o.orderId === orderId);
  if (idx === -1) return;
  store.orders[idx] = {
    ...store.orders[idx],
    status: 'pending',
    nextRetryAt: Date.now(),
    lastError: reason || '',
    updatedAt: new Date().toISOString(),
  };
  writeStore(store);
}

export function retryOrderNow(orderId) {
  const store = readStore();
  const idx = store.orders.findIndex((o) => o.orderId === orderId);
  if (idx === -1) return null;
  store.orders[idx] = {
    ...store.orders[idx],
    status: 'pending',
    attempts: Math.min(store.orders[idx].attempts, store.orders[idx].maxAttempts - 1),
    nextRetryAt: Date.now(),
    lastError: '',
    updatedAt: new Date().toISOString(),
  };
  writeStore(store);
  return store.orders[idx];
}

export function listQueueOrders({ status = '', search = '' } = {}) {
  const store = readStore();
  const q = String(search || '').trim().toLowerCase();
  return store.orders
    .filter((o) => {
      if (status && status !== 'all' && o.status !== status) return false;
      if (q) {
        const hay = `${o.orderId} ${o.customerName} ${o.customerPhone}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .map((o) => ({
      orderId: o.orderId,
      customerName: o.customerName,
      customerPhone: o.customerPhone,
      totalAmount: o.totalAmount,
      currency: o.currency,
      hasReceipt: Boolean(o.hasReceipt || o.paymentReceiptUrl),
      status: o.status,
      attempts: o.attempts,
      maxAttempts: o.maxAttempts,
      nextRetryAt: o.nextRetryAt,
      lastError: o.lastError,
      whatsappMessageId: o.whatsappMessageId,
      createdAt: o.createdAt,
      updatedAt: o.updatedAt,
      sentAt: o.sentAt,
    }));
}

export function getQueueStats() {
  const store = readStore();
  let sent = 0;
  let pending = 0;
  let failed = 0;
  for (const o of store.orders) {
    if (o.status === 'sent') sent += 1;
    else if (o.status === 'failed') failed += 1;
    else pending += 1;
  }
  return { total: store.orders.length, sent, pending, failed };
}

export function getOrderStatusMapByCode() {
  const store = readStore();
  const map = new Map();
  for (const o of store.orders) {
    map.set(o.orderId, {
      status: o.status,
      attempts: o.attempts,
      lastError: o.lastError,
      sentAt: o.sentAt,
      updatedAt: o.updatedAt,
    });
  }
  return map;
}
