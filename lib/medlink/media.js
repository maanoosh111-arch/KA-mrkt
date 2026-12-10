import dns from 'dns/promises';
import net from 'net';

const MAX_RECEIPT_BYTES = 8 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 15_000;
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

function isBlockedIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map((n) => Number.parseInt(n, 10));
    if (a === 10 || a === 127 || a === 0) return true;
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
    if (low.startsWith('::ffff:')) return isBlockedIp(low.slice(7));
  }
  return true;
}

function detectImageMimeFromMagicBytes(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return 'image/gif';
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return 'image/webp';
  }
  return null;
}

export function isDataImageUrl(raw) {
  return typeof raw === 'string' && raw.trim().toLowerCase().startsWith('data:image/');
}

export function parseValidatedDataImage(raw) {
  const match = String(raw || '').trim().match(/^data:(image\/(?:jpeg|jpg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/i);
  if (!match) {
    throw new Error('صيغة صورة الإيصال غير مدعومة');
  }
  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.byteLength === 0 || buffer.byteLength > MAX_RECEIPT_BYTES) {
    throw new Error('حجم صورة الإيصال يتجاوز الحد المسموح (8 MB)');
  }
  const detectedMime = detectImageMimeFromMagicBytes(buffer);
  if (!detectedMime || !ALLOWED_MIME_TYPES.has(detectedMime)) {
    throw new Error('محتوى صورة الإيصال غير صالح');
  }
  return { mimeType: detectedMime, buffer };
}

export async function validateReceiptUrlSafety(rawUrl) {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Receipt URL must use http or https');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Receipt URL must not include credentials');
  }
  const hostname = parsed.hostname.toLowerCase();
  if (!hostname || hostname === 'localhost' || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
    throw new Error('Receipt URL points to a blocked local hostname');
  }
  if (net.isIP(hostname)) {
    if (isBlockedIp(hostname)) throw new Error('Receipt URL targets a private IP');
  } else {
    const records = await dns.lookup(hostname, { all: true });
    if (!records.length || records.some((r) => isBlockedIp(r.address))) {
      throw new Error('Receipt hostname resolves to a private IP');
    }
  }
  return parsed;
}

export async function fetchValidatedReceiptBuffer(rawInput) {
  if (!rawInput || !String(rawInput).trim()) return null;
  if (isDataImageUrl(rawInput)) {
    return parseValidatedDataImage(rawInput);
  }

  const safeUrl = await validateReceiptUrlSafety(rawInput);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS);

  try {
    const res = await fetch(safeUrl.toString(), {
      method: 'GET',
      redirect: 'error',
      signal: controller.signal,
      headers: { Accept: 'image/jpeg,image/png,image/webp,image/gif' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} fetching receipt`);
    if (!res.body) throw new Error('Empty receipt response');

    const reader = res.body.getReader();
    const chunks = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > MAX_RECEIPT_BYTES) {
          await reader.cancel();
          throw new Error('Receipt exceeds 8 MB limit');
        }
        chunks.push(value);
      }
    }

    const buffer = Buffer.concat(chunks, total);
    const detectedMime = detectImageMimeFromMagicBytes(buffer);
    if (!detectedMime || !ALLOWED_MIME_TYPES.has(detectedMime)) {
      throw new Error('Downloaded receipt is not a valid image');
    }
    return { mimeType: detectedMime, buffer };
  } finally {
    clearTimeout(timer);
  }
}
