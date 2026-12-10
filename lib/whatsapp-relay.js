// SSRF-hardened internal & external WhatsApp relay client

import dns from 'dns/promises';
import net from 'net';

const PAYMENT_METHOD_LABELS = {
  vodafone_cash: { method: 'فودافون كاش', wallet: 'Vodafone Cash' },
  instapay: { method: 'إنستا باي', wallet: 'InstaPay' },
  orange_cash: { method: 'أورانج كاش', wallet: 'Orange Cash' },
  etisalat_cash: { method: 'اتصالات كاش', wallet: 'Etisalat Cash' },
  COD: { method: 'الدفع عند الاستلام', wallet: '' },
};

let internalDispatcher = null;

export function registerInternalWhatsAppDispatcher(fn) {
  internalDispatcher = fn;
}

function isBlockedIp(ip) {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map((n) => Number.parseInt(n, 10));
    const [a, b] = parts;
    if (a === 10) return true;
    if (a === 127) return true;
    if (a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const low = ip.toLowerCase();
    if (low === '::1' || low === '::') return true;
    if (low.startsWith('fc') || low.startsWith('fd') || low.startsWith('fe80')) return true;
    if (low.startsWith('::ffff:')) {
      return isBlockedIp(low.slice(7));
    }
  }
  return true;
}

export async function validateWebhookUrlSafety(rawUrl) {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Relay URL must use http or https');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Relay URL must not include credentials');
  }
  const host = parsed.hostname.toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('Relay URL points to a blocked local hostname');
  }
  if (net.isIP(host)) {
    if (isBlockedIp(host)) throw new Error('Relay URL points to a private IP');
  } else {
    const records = await dns.lookup(host, { all: true });
    if (!records.length || records.some((r) => isBlockedIp(r.address))) {
      throw new Error('Relay URL resolves to a private or reserved IP');
    }
  }
  return parsed.toString();
}

export function buildRelayPayload(order) {
  const payMeta = PAYMENT_METHOD_LABELS[order.paymentMethod] || {
    method: order.paymentMethod || 'الدفع عند الاستلام',
    wallet: '',
  };

  return {
    orderId: order.orderCode,
    customerName: order.customerName,
    customerPhone: order.customerPhone,
    deliveryAddress: order.deliveryAddress || 'استلام من الفرع',
    items: (order.items || []).map((it) => ({
      name: it.name,
      quantity: it.quantity,
      price: it.unitPrice,
      notes: it.category || '',
    })),
    subtotal: Number(order.subtotal || 0),
    deliveryFee: Number(order.deliveryFee || 0),
    totalAmount: Number(order.grandTotal || 0),
    currency: 'ج.م',
    customerNotes: order.deliveryNotes || '',
    paymentMethod: payMeta.method,
    walletName: payMeta.wallet,
    transferReference: order.senderWalletPhone || '',
    paymentReceiptUrl: order.receiptImage || '',
  };
}

export async function dispatchOrderToWhatsAppRelay(order) {
  const payload = buildRelayPayload(order);
  const externalUrl = (process.env.WHATSAPP_RELAY_URL || '').trim();

  if (externalUrl) {
    const safeUrl = await validateWebhookUrlSafety(externalUrl);
    const headers = { 'Content-Type': 'application/json' };
    const secret = (process.env.WHATSAPP_RELAY_SECRET || '').trim();
    if (secret) headers['X-Webhook-Secret'] = secret;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12_000);
    try {
      const res = await fetch(safeUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok && res.status !== 409) {
        throw new Error(data.error || `Relay returned HTTP ${res.status}`);
      }
      return { ok: true, mode: 'external', ...data };
    } finally {
      clearTimeout(timer);
    }
  }

  if (!internalDispatcher) {
    throw new Error('Internal WhatsApp relay dispatcher is not initialized');
  }

  return await internalDispatcher(payload);
}
