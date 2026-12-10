// Dual Persistence Layer: Supabase REST API + Resilient Atomic Local JSON Store

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { normalizeDigits } from './sheets.js';

const LOCAL_DATA_DIR = path.resolve(process.cwd(), 'data');
const LOCAL_STORE_PATH = path.join(LOCAL_DATA_DIR, 'store.json');
const TMP_STORE_PATH = '/tmp/khalid-market-store.json';

let activeStorePath = LOCAL_STORE_PATH;
let optionalColumnsUnsupported = false;
let dealsTableUnsupported = false;

const DEFAULT_SETTINGS = {
  id: 'default',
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
  adminPinHash: null,
  updatedAt: new Date().toISOString(),
};

function defaultState() {
  return {
    settings: { ...DEFAULT_SETTINGS },
    orders: [],
    dailyDeals: [],
    orderCounter: 1000,
  };
}

function ensureLocalDir() {
  try {
    if (!fs.existsSync(LOCAL_DATA_DIR)) {
      fs.mkdirSync(LOCAL_DATA_DIR, { recursive: true });
    }
    fs.accessSync(LOCAL_DATA_DIR, fs.constants.W_OK);
    activeStorePath = LOCAL_STORE_PATH;
  } catch {
    activeStorePath = TMP_STORE_PATH;
  }
}

function readLocalState() {
  ensureLocalDir();
  try {
    if (!fs.existsSync(activeStorePath)) {
      const initial = defaultState();
      writeLocalState(initial);
      return initial;
    }
    const raw = fs.readFileSync(activeStorePath, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      settings: { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) },
      orders: Array.isArray(parsed.orders) ? parsed.orders : [],
      dailyDeals: Array.isArray(parsed.dailyDeals) ? parsed.dailyDeals : [],
      orderCounter: Number(parsed.orderCounter) || 1000,
    };
  } catch (err) {
    console.warn('[db] Local read error, resetting fallback store:', err.message);
    return defaultState();
  }
}

function writeLocalState(state) {
  ensureLocalDir();
  const tmpPath = `${activeStorePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(tmpPath, activeStorePath);
}

function getSupabaseConfig() {
  const url = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !key) return null;
  return { url, key };
}

async function supabaseFetch(endpoint, options = {}) {
  const cfg = getSupabaseConfig();
  if (!cfg) return null;

  const headers = {
    apikey: cfg.key,
    Authorization: `Bearer ${cfg.key}`,
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };

  const res = await fetch(`${cfg.url}/rest/v1/${endpoint}`, {
    ...options,
    headers,
  });

  if (!res.ok) {
    const bodyText = await res.text().catch(() => '');
    const err = new Error(`Supabase REST ${res.status}: ${bodyText}`);
    err.status = res.status;
    err.body = bodyText;
    throw err;
  }

  if (res.status === 204) return null;
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

function dbRowToSettings(row) {
  if (!row) return { ...DEFAULT_SETTINGS };
  return {
    id: row.id || 'default',
    isOpen: row.is_open !== undefined ? Boolean(row.is_open) : true,
    openTime: row.open_time || '09:00',
    closeTime: row.close_time || '23:59',
    autoScheduleEnabled: Boolean(row.auto_schedule_enabled),
    scheduleCountry: row.schedule_country || 'EG',
    scheduleCity: row.schedule_city || 'القاهرة',
    scheduleTimezone: row.schedule_timezone || 'Africa/Cairo',
    customerNote: row.customer_note || '',
    deliveryFee: Number(row.delivery_fee ?? 20),
    transferNumber: row.transfer_number || '0123456789',
    supportNumber: row.support_number || '0123456789',
    profitResetAt: row.profit_reset_at || null,
    adminPinHash: row.admin_pin_hash || null,
    updatedAt: row.updated_at || new Date().toISOString(),
  };
}

function settingsToDbRow(settings, includeOptional = true) {
  const base = {
    id: 'default',
    is_open: Boolean(settings.isOpen),
    open_time: settings.openTime,
    close_time: settings.closeTime,
    customer_note: settings.customerNote || '',
    delivery_fee: Number(settings.deliveryFee ?? 20),
    transfer_number: settings.transferNumber || '0123456789',
    support_number: settings.supportNumber || '0123456789',
    profit_reset_at: settings.profitResetAt || null,
    updated_at: new Date().toISOString(),
  };

  if (includeOptional && !optionalColumnsUnsupported) {
    base.auto_schedule_enabled = Boolean(settings.autoScheduleEnabled);
    base.schedule_country = settings.scheduleCountry || 'EG';
    base.schedule_city = settings.scheduleCity || 'القاهرة';
    base.schedule_timezone = settings.scheduleTimezone || 'Africa/Cairo';
    if (settings.adminPinHash !== undefined) {
      base.admin_pin_hash = settings.adminPinHash;
    }
  }
  return base;
}

function dbRowToOrder(row) {
  return {
    id: row.id,
    orderCode: row.order_code,
    status: row.status,
    rejectionReason: row.rejection_reason || '',
    isArchived: Boolean(row.is_archived),
    isDeletedFromArchive: Boolean(row.is_deleted_from_archive),
    isPaid: Boolean(row.is_paid),
    customerName: row.customer_name,
    customerPhone: row.customer_phone,
    deliveryAddress: row.delivery_address || '',
    deliveryNotes: row.delivery_notes || '',
    paymentMethod: row.payment_method || 'COD',
    senderWalletPhone: row.sender_wallet_phone || '',
    receiptImage: row.receipt_image || '',
    hasReceipt: Boolean(row.receipt_image || row.has_receipt),
    items: Array.isArray(row.items) ? row.items : [],
    subtotal: Number(row.subtotal || 0),
    deliveryFee: Number(row.delivery_fee || 0),
    grandTotal: Number(row.grand_total || 0),
    totalProfit: Number(row.total_profit || 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at || null,
  };
}

function dbRowToDeal(row) {
  return {
    id: row.id,
    name: row.name,
    description: row.description || '',
    imageUrl: row.image_url || '',
    price: Number(row.price || 0),
    originalPrice: Number(row.original_price || 0),
    durationHours: Number(row.duration_hours || 24),
    isArchived: Boolean(row.is_archived),
    archiveReason: row.archive_reason || '',
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    archivedAt: row.archived_at || null,
    updatedAt: row.updated_at,
  };
}

export function normalizePhoneForLookup(raw) {
  const digits = normalizeDigits(String(raw || '')).replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('00')) return digits.slice(2);
  if (digits.startsWith('20') && digits.length >= 11) return digits.slice(2);
  if (digits.startsWith('0')) return digits.slice(1);
  return digits;
}

export async function getSettings() {
  const local = readLocalState();
  const cfg = getSupabaseConfig();
  if (!cfg) return local.settings;

  try {
    const rows = await supabaseFetch('store_settings?id=eq.default&limit=1');
    if (Array.isArray(rows) && rows.length > 0) {
      const merged = { ...local.settings, ...dbRowToSettings(rows[0]) };
      local.settings = merged;
      writeLocalState(local);
      return merged;
    }
    // Seed default row in Supabase
    await saveSettings(local.settings);
    return local.settings;
  } catch (err) {
    console.warn('[db] Supabase getSettings fallback:', err.message);
    return local.settings;
  }
}

export async function saveSettings(patch) {
  const local = readLocalState();
  const next = {
    ...local.settings,
    ...patch,
    updatedAt: new Date().toISOString(),
  };
  local.settings = next;
  writeLocalState(local);

  const cfg = getSupabaseConfig();
  if (!cfg) return next;

  try {
    await supabaseFetch('store_settings?on_conflict=id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
      body: JSON.stringify(settingsToDbRow(next, true)),
    });
  } catch (err) {
    if (String(err.message).includes('column') || err.status === 400) {
      optionalColumnsUnsupported = true;
      try {
        await supabaseFetch('store_settings?on_conflict=id', {
          method: 'POST',
          headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
          body: JSON.stringify(settingsToDbRow(next, false)),
        });
      } catch (err2) {
        console.warn('[db] Supabase saveSettings fallback:', err2.message);
      }
    } else {
      console.warn('[db] Supabase saveSettings fallback:', err.message);
    }
  }
  return next;
}

export async function getNextOrderCode() {
  const local = readLocalState();
  const cfg = getSupabaseConfig();
  let maxNum = local.orderCounter || 1000;

  if (cfg) {
    try {
      const rows = await supabaseFetch('orders?select=order_code&order=created_at.desc&limit=50');
      if (Array.isArray(rows)) {
        for (const r of rows) {
          const m = String(r.order_code || '').match(/(\d+)$/);
          if (m) {
            const num = Number.parseInt(m[1], 10);
            if (num > maxNum) maxNum = num;
          }
        }
      }
    } catch {
      // Fallback to local counter
    }
  }

  for (const ord of local.orders) {
    const m = String(ord.orderCode || '').match(/(\d+)$/);
    if (m) {
      const num = Number.parseInt(m[1], 10);
      if (num > maxNum) maxNum = num;
    }
  }

  const nextNum = maxNum + 1;
  local.orderCounter = nextNum;
  writeLocalState(local);
  return `ORD-${nextNum}`;
}

export async function createOrder(orderData) {
  const local = readLocalState();
  const now = new Date().toISOString();
  const orderCode = orderData.orderCode || (await getNextOrderCode());
  const order = {
    id: crypto.randomUUID(),
    orderCode,
    status: 'pending',
    rejectionReason: '',
    isArchived: false,
    isDeletedFromArchive: false,
    isPaid: false,
    customerName: orderData.customerName,
    customerPhone: orderData.customerPhone,
    deliveryAddress: orderData.deliveryAddress || '',
    deliveryNotes: orderData.deliveryNotes || '',
    paymentMethod: orderData.paymentMethod || 'COD',
    senderWalletPhone: orderData.senderWalletPhone || '',
    receiptImage: orderData.receiptImage || '',
    hasReceipt: Boolean(orderData.receiptImage),
    items: orderData.items || [],
    subtotal: Number(orderData.subtotal || 0),
    deliveryFee: Number(orderData.deliveryFee || 0),
    grandTotal: Number(orderData.grandTotal || 0),
    totalProfit: Number(orderData.totalProfit || 0),
    createdAt: now,
    updatedAt: now,
    completedAt: null,
  };

  local.orders.unshift(order);
  writeLocalState(local);

  const cfg = getSupabaseConfig();
  if (cfg) {
    try {
      await supabaseFetch('orders', {
        method: 'POST',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          id: order.id,
          order_code: order.orderCode,
          status: order.status,
          rejection_reason: order.rejectionReason,
          is_archived: order.isArchived,
          is_deleted_from_archive: order.isDeletedFromArchive,
          is_paid: order.isPaid,
          customer_name: order.customerName,
          customer_phone: order.customerPhone,
          delivery_address: order.deliveryAddress,
          delivery_notes: order.deliveryNotes,
          payment_method: order.paymentMethod,
          sender_wallet_phone: order.senderWalletPhone,
          receipt_image: order.receiptImage,
          items: order.items,
          subtotal: order.subtotal,
          delivery_fee: order.deliveryFee,
          grand_total: order.grandTotal,
          total_profit: order.totalProfit,
          created_at: order.createdAt,
          updated_at: order.updatedAt,
          completed_at: order.completedAt,
        }),
      });
    } catch (err) {
      console.warn('[db] Supabase createOrder fallback (kept in local store):', err.message);
    }
  }

  return order;
}

export async function listChefOrders({ includeReceipt = false } = {}) {
  const local = readLocalState();
  const cfg = getSupabaseConfig();

  if (cfg) {
    try {
      const cols = includeReceipt
        ? '*'
        : 'id,order_code,status,rejection_reason,is_archived,is_deleted_from_archive,is_paid,customer_name,customer_phone,delivery_address,delivery_notes,payment_method,sender_wallet_phone,items,subtotal,delivery_fee,grand_total,total_profit,created_at,updated_at,completed_at';
      const rows = await supabaseFetch(`orders?select=${cols}&order=created_at.desc&limit=500`);
      if (Array.isArray(rows)) {
        const localById = new Map(local.orders.map((o) => [o.id, o]));
        const mapped = rows.map((r) => {
          const o = dbRowToOrder(r);
          if (!includeReceipt) {
            const cached = localById.get(o.id);
            o.hasReceipt = cached ? Boolean(cached.receiptImage) : Boolean(o.senderWalletPhone && o.paymentMethod !== 'COD');
          }
          return o;
        });
        return mapped;
      }
    } catch (err) {
      console.warn('[db] Supabase listChefOrders fallback:', err.message);
    }
  }

  return local.orders.map((o) => ({
    ...o,
    hasReceipt: Boolean(o.receiptImage),
    receiptImage: includeReceipt ? o.receiptImage : '',
  }));
}

export async function getOrderProbe() {
  const cfg = getSupabaseConfig();
  if (cfg) {
    try {
      const rows = await supabaseFetch('orders?select=id,updated_at&order=updated_at.desc&limit=1');
      if (Array.isArray(rows) && rows.length > 0) {
        return `${rows[0].id}:${rows[0].updated_at}`;
      }
      return 'empty';
    } catch {
      // Fallback
    }
  }
  const local = readLocalState();
  const latest = local.orders.reduce((acc, o) => (o.updatedAt > acc ? o.updatedAt : acc), '');
  return `${local.orders.length}:${latest}`;
}

export async function getOrderById(id) {
  const local = readLocalState();
  const cfg = getSupabaseConfig();
  if (cfg) {
    try {
      const rows = await supabaseFetch(`orders?id=eq.${encodeURIComponent(id)}&limit=1`);
      if (Array.isArray(rows) && rows.length > 0) {
        return dbRowToOrder(rows[0]);
      }
    } catch (err) {
      console.warn('[db] Supabase getOrderById fallback:', err.message);
    }
  }
  return local.orders.find((o) => o.id === id) || null;
}

export async function getCustomerOrders({ codes = [], phone = '' }) {
  const cleanCodes = new Set(codes.map((c) => String(c).trim().toUpperCase()).filter(Boolean));
  const normPhone = normalizePhoneForLookup(phone);

  let all = await listChefOrders({ includeReceipt: false });
  return all
    .filter((o) => !o.isDeletedFromArchive)
    .filter((o) => {
      if (cleanCodes.has(String(o.orderCode || '').toUpperCase())) return true;
      if (normPhone && normalizePhoneForLookup(o.customerPhone) === normPhone) return true;
      return false;
    })
    .map((o) => ({
      id: o.id,
      orderCode: o.orderCode,
      status: o.status,
      rejectionReason: o.rejectionReason,
      isArchived: o.isArchived,
      isPaid: o.isPaid,
      customerName: o.customerName,
      customerPhone: o.customerPhone,
      deliveryAddress: o.deliveryAddress,
      deliveryNotes: o.deliveryNotes,
      paymentMethod: o.paymentMethod,
      items: (o.items || []).map((it) => ({
        name: it.name,
        category: it.category,
        quantity: it.quantity,
        unitPrice: it.unitPrice,
        lineTotal: it.lineTotal,
      })),
      subtotal: o.subtotal,
      deliveryFee: o.deliveryFee,
      grandTotal: o.grandTotal,
      createdAt: o.createdAt,
      updatedAt: o.updatedAt,
      completedAt: o.completedAt,
    }));
}

export async function updateOrder(id, patch) {
  const local = readLocalState();
  const idx = local.orders.findIndex((o) => o.id === id);
  const now = new Date().toISOString();

  let updated = null;
  if (idx !== -1) {
    updated = { ...local.orders[idx], ...patch, updatedAt: now };
    local.orders[idx] = updated;
    writeLocalState(local);
  }

  const cfg = getSupabaseConfig();
  if (cfg) {
    try {
      const dbPatch = { updated_at: now };
      if (patch.status !== undefined) dbPatch.status = patch.status;
      if (patch.rejectionReason !== undefined) dbPatch.rejection_reason = patch.rejectionReason;
      if (patch.isArchived !== undefined) dbPatch.is_archived = patch.isArchived;
      if (patch.isDeletedFromArchive !== undefined) dbPatch.is_deleted_from_archive = patch.isDeletedFromArchive;
      if (patch.isPaid !== undefined) dbPatch.is_paid = patch.isPaid;
      if (patch.completedAt !== undefined) dbPatch.completed_at = patch.completedAt;

      const rows = await supabaseFetch(`orders?id=eq.${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify(dbPatch),
      });
      if (Array.isArray(rows) && rows.length > 0) {
        return dbRowToOrder(rows[0]);
      }
    } catch (err) {
      console.warn('[db] Supabase updateOrder fallback:', err.message);
    }
  }

  return updated;
}

export async function softDeleteArchivedOrders(ids = null) {
  const local = readLocalState();
  const now = new Date().toISOString();
  const idSet = Array.isArray(ids) && ids.length > 0 ? new Set(ids) : null;

  let count = 0;
  local.orders = local.orders.map((o) => {
    if (o.isArchived && !o.isDeletedFromArchive && (!idSet || idSet.has(o.id))) {
      count += 1;
      return { ...o, isDeletedFromArchive: true, updatedAt: now };
    }
    return o;
  });
  writeLocalState(local);

  const cfg = getSupabaseConfig();
  if (cfg) {
    try {
      let query = 'orders?is_archived=eq.true&is_deleted_from_archive=eq.false';
      if (idSet) {
        const inList = Array.from(idSet).map((id) => `"${id}"`).join(',');
        query = `orders?id=in.(${encodeURIComponent(inList)})&is_archived=eq.true`;
      }
      await supabaseFetch(query, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ is_deleted_from_archive: true, updated_at: now }),
      });
    } catch (err) {
      console.warn('[db] Supabase softDeleteArchivedOrders fallback:', err.message);
    }
  }

  return count;
}

// --- Daily Deals Persistence ---

export async function archiveExpiredDeals() {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const local = readLocalState();
  let changed = false;

  local.dailyDeals = local.dailyDeals.map((d) => {
    if (!d.isArchived && new Date(d.expiresAt).getTime() <= nowMs) {
      changed = true;
      return {
        ...d,
        isArchived: true,
        archiveReason: 'expired',
        archivedAt: nowIso,
        updatedAt: nowIso,
      };
    }
    return d;
  });

  if (changed) {
    writeLocalState(local);
  }

  const cfg = getSupabaseConfig();
  if (cfg && !dealsTableUnsupported) {
    try {
      await supabaseFetch(
        `daily_deals?is_archived=eq.false&expires_at=lte.${encodeURIComponent(nowIso)}`,
        {
          method: 'PATCH',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify({
            is_archived: true,
            archive_reason: 'expired',
            archived_at: nowIso,
            updated_at: nowIso,
          }),
        },
      );
    } catch (err) {
      if (err.status === 404 || String(err.message).includes('does not exist')) {
        dealsTableUnsupported = true;
      }
    }
  }
}

export async function listDailyDeals() {
  await archiveExpiredDeals();
  const local = readLocalState();
  const cfg = getSupabaseConfig();

  if (cfg && !dealsTableUnsupported) {
    try {
      const rows = await supabaseFetch('daily_deals?order=created_at.desc&limit=200');
      if (Array.isArray(rows)) {
        const mapped = rows.map(dbRowToDeal);
        local.dailyDeals = mapped;
        writeLocalState(local);
        return mapped;
      }
    } catch (err) {
      if (err.status === 404 || String(err.message).includes('does not exist')) {
        dealsTableUnsupported = true;
      }
    }
  }

  return local.dailyDeals;
}

export async function getActiveDailyDeals() {
  const all = await listDailyDeals();
  const nowMs = Date.now();
  return all.filter((d) => !d.isArchived && new Date(d.expiresAt).getTime() > nowMs);
}

export async function createDailyDeal({ name, description, imageUrl, price, originalPrice, durationHours }) {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const expiresIso = new Date(nowMs + Number(durationHours) * 3600 * 1000).toISOString();

  const deal = {
    id: crypto.randomUUID(),
    name,
    description,
    imageUrl,
    price: Number(price),
    originalPrice: Number(originalPrice),
    durationHours: Number(durationHours),
    isArchived: false,
    archiveReason: '',
    createdAt: nowIso,
    expiresAt: expiresIso,
    archivedAt: null,
    updatedAt: nowIso,
  };

  const local = readLocalState();
  local.dailyDeals.unshift(deal);
  writeLocalState(local);

  const cfg = getSupabaseConfig();
  if (cfg && !dealsTableUnsupported) {
    try {
      await supabaseFetch('daily_deals', {
        method: 'POST',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          id: deal.id,
          name: deal.name,
          description: deal.description,
          image_url: deal.imageUrl,
          price: deal.price,
          original_price: deal.originalPrice,
          duration_hours: deal.durationHours,
          is_archived: false,
          archive_reason: '',
          created_at: deal.createdAt,
          expires_at: deal.expiresAt,
          archived_at: null,
          updated_at: deal.updatedAt,
        }),
      });
    } catch (err) {
      if (err.status === 404 || String(err.message).includes('does not exist')) {
        dealsTableUnsupported = true;
      }
    }
  }

  return deal;
}

export async function archiveDealManually(id) {
  const nowIso = new Date().toISOString();
  const local = readLocalState();
  let found = null;

  local.dailyDeals = local.dailyDeals.map((d) => {
    if (d.id === id) {
      found = {
        ...d,
        isArchived: true,
        archiveReason: 'manual',
        archivedAt: nowIso,
        updatedAt: nowIso,
      };
      return found;
    }
    return d;
  });

  if (found) writeLocalState(local);

  const cfg = getSupabaseConfig();
  if (cfg && !dealsTableUnsupported) {
    try {
      await supabaseFetch(`daily_deals?id=eq.${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({
          is_archived: true,
          archive_reason: 'manual',
          archived_at: nowIso,
          updated_at: nowIso,
        }),
      });
    } catch {
      // Ignored
    }
  }

  return found;
}

export async function deleteArchivedDeals(id = null) {
  const local = readLocalState();
  const before = local.dailyDeals.length;
  local.dailyDeals = local.dailyDeals.filter((d) => {
    if (!d.isArchived) return true;
    if (id) return d.id !== id;
    return false;
  });
  writeLocalState(local);

  const cfg = getSupabaseConfig();
  if (cfg && !dealsTableUnsupported) {
    try {
      const q = id
        ? `daily_deals?id=eq.${encodeURIComponent(id)}&is_archived=eq.true`
        : 'daily_deals?is_archived=eq.true';
      await supabaseFetch(q, { method: 'DELETE' });
    } catch {
      // Ignored
    }
  }

  return before - local.dailyDeals.length;
}
