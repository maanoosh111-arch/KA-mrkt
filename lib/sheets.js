// RFC-4180 Google Sheets multi-tab CSV sync & caching (Stale-While-Revalidate)

const DEFAULT_SHEET_ID = '1dFs_hto1kVxl0ErsOXM02wfxuN6_M-AQGowT1YQVa6E';
const FRESH_TTL_MS = 60 * 1000;        // 60 seconds fresh window
const STALE_WINDOW_MS = 15 * 60 * 1000; // 15 minutes background revalidate window
const FETCH_TIMEOUT_MS = 12 * 1000;

let catalogCache = {
  data: null,
  fetchedAt: 0,
  refreshPromise: null,
};

const ARABIC_TO_LATIN = {
  أ: 'a', إ: 'i', آ: 'a', ا: 'a', ب: 'b', ت: 't', ث: 'th',
  ج: 'g', ح: 'h', خ: 'kh', د: 'd', ذ: 'dh', ر: 'r', ز: 'z',
  س: 's', ش: 'sh', ص: 's', ض: 'd', ط: 't', ظ: 'z', ع: 'a',
  غ: 'gh', ف: 'f', ق: 'q', ك: 'k', ل: 'l', م: 'm', ن: 'n',
  ه: 'h', ة: 'a', و: 'w', ؤ: 'o', ي: 'y', ى: 'a', ئ: 'e',
  ء: '',
};

export function normalizeDigits(str) {
  return String(str || '')
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06F0));
}

export function parseNumber(val, fallback = 0) {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  const cleaned = normalizeDigits(String(val || ''))
    .replace(/,/g, '')
    .replace(/[^\d.-]/g, '');
  if (!cleaned || cleaned === '-' || cleaned === '.') return fallback;
  const parsed = Number.parseFloat(cleaned);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function parseCsvRfc4180(rawText) {
  const text = String(rawText || '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}

export function extractValidUrls(rawCell) {
  const val = String(rawCell || '').trim();
  if (!val) return [];
  // Strictly ignore spreadsheet formulas such as =IMAGE(...)
  if (val.startsWith('=')) return [];

  const tokens = val
    .split(/[\n\r,;| ]+/)
    .map((t) => t.trim().replace(/^["']|["']$/g, ''))
    .filter(Boolean);

  const valid = [];
  for (const token of tokens) {
    if (!/^https?:\/\//i.test(token)) continue;
    try {
      const u = new URL(token);
      if (u.protocol === 'http:' || u.protocol === 'https:') {
        valid.push(u.toString());
      }
    } catch {
      // Skip malformed URLs
    }
  }
  return valid;
}

function transliterateSlug(text, fallback) {
  const normalized = normalizeDigits(String(text || '').trim());
  let out = '';
  for (const ch of normalized) {
    if (ARABIC_TO_LATIN[ch] !== undefined) {
      out += ARABIC_TO_LATIN[ch];
    } else if (/[\u064B-\u065F\u0670]/.test(ch)) {
      // Strip Arabic diacritics
    } else {
      out += ch;
    }
  }
  const slug = out
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);

  return slug || fallback;
}

function classifyHeader(rawHeader) {
  const h = String(rawHeader || '').trim().toLowerCase();
  if (!h) return 'empty';
  if (/^(prev|preview|معاينة)$/.test(h)) return 'ignore';
  if (/(category\s*logo|cat\s*logo|شعار\s*القسم|لوجو\s*القسم)/.test(h)) return 'categoryLogo';
  if (/(product\s*name|item\s*name|^name$|اسم\s*المنتج|المنتج|الاسم)/.test(h)) return 'name';
  if (/(^price$|سعر\s*البيع|السعر)/.test(h)) return 'price';
  if (/(^cost$|التكلفة|سعر\s*التكلفة|الشراء)/.test(h)) return 'cost';
  if (/(^profit$|الربح|المكسب)/.test(h)) return 'profit';
  if (/(description|desc|التفاصيل|الوصف)/.test(h)) return 'description';
  if (/(primary\s*image|main\s*image|^image$|^img$|الصورة\s*الرئيسية|صورة\s*المنتج|الصورة)/.test(h)) return 'primaryImage';
  if (/(extra\s*images|images|gallery|صور\s*اضافية|صور\s*إضافية)/.test(h)) return 'extraImages';
  return 'trailing';
}

function unescapeJsString(str) {
  return String(str || '')
    .replace(/\\x([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, '\\');
}

async function fetchWithTimeout(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; StoreCatalogSync/1.0)',
      },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} fetching ${url}`);
    }
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

async function discoverSheetTabs(sheetId) {
  const htmlUrl = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(sheetId)}/htmlview`;
  const html = await fetchWithTimeout(htmlUrl);

  const tabs = [];
  const seenGids = new Set();

  // Primary: parse items.push({name: "...", ..., gid: "..."})
  const pushRegex = /items\.push\(\s*\{[\s\S]*?name\s*:\s*"((?:[^"\\]|\\.)*)"[\s\S]*?gid\s*:\s*"([^"]+)"[\s\S]*?\}\s*\)/g;
  let match;
  while ((match = pushRegex.exec(html)) !== null) {
    const name = unescapeJsString(match[1]).trim();
    const gid = match[2].trim();
    if (name && gid && !seenGids.has(gid)) {
      seenGids.add(gid);
      tabs.push({ name, gid });
    }
  }

  // Fallback: DOM tab list regex <li id="sheet-button-123"><a ...>Name</a></li>
  if (tabs.length === 0) {
    const domRegex = /id=["']sheet-button-([^"']+)["'][^>]*>\s*<a[^>]*>([^<]+)<\/a>/gi;
    while ((match = domRegex.exec(html)) !== null) {
      const gid = match[1].trim();
      const name = match[2].trim();
      if (name && gid && !seenGids.has(gid)) {
        seenGids.add(gid);
        tabs.push({ name, gid });
      }
    }
  }

  // Ultimate fallback: default tab gid=0
  if (tabs.length === 0) {
    tabs.push({ name: 'جميع المنتجات', gid: '0' });
  }

  return tabs;
}

async function fetchTabProducts(sheetId, tab, tabIdx, usedSlugs) {
  const csvUrl = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(sheetId)}/gviz/tq?tqx=out:csv&gid=${encodeURIComponent(tab.gid)}`;
  const csvText = await fetchWithTimeout(csvUrl);
  const rows = parseCsvRfc4180(csvText);
  if (rows.length < 2) {
    return { products: [], categoryLogo: '' };
  }

  const headers = rows[0].map(classifyHeader);
  const idxMap = {
    name: headers.indexOf('name'),
    price: headers.indexOf('price'),
    cost: headers.indexOf('cost'),
    profit: headers.indexOf('profit'),
    description: headers.indexOf('description'),
    primaryImage: headers.indexOf('primaryImage'),
    categoryLogo: headers.indexOf('categoryLogo'),
  };

  // Fallback positional indices if headers didn't match cleanly
  if (idxMap.name === -1) idxMap.name = 0;
  if (idxMap.price === -1) idxMap.price = 1;

  const extraIndices = [];
  headers.forEach((type, idx) => {
    if (type === 'extraImages' || type === 'trailing') {
      extraIndices.push(idx);
    }
  });

  let categoryLogo = '';
  const products = [];

  for (let r = 1; r < rows.length; r += 1) {
    const cols = rows[r];
    if (!cols || cols.every((c) => !String(c || '').trim())) continue;

    if (!categoryLogo && idxMap.categoryLogo !== -1 && cols[idxMap.categoryLogo]) {
      const logos = extractValidUrls(cols[idxMap.categoryLogo]);
      if (logos.length > 0) categoryLogo = logos[0];
    }

    const name = String(cols[idxMap.name] || '').trim();
    if (!name) continue;

    const price = parseNumber(cols[idxMap.price], 0);
    if (price < 0) continue;

    const hasCost = idxMap.cost !== -1 && String(cols[idxMap.cost] || '').trim() !== '';
    const cost = hasCost ? parseNumber(cols[idxMap.cost], 0) : 0;

    const hasProfit = idxMap.profit !== -1 && String(cols[idxMap.profit] || '').trim() !== '';
    const profit = hasProfit
      ? parseNumber(cols[idxMap.profit], price - cost)
      : (hasCost ? Math.max(0, price - cost) : price);

    const description = idxMap.description !== -1 ? String(cols[idxMap.description] || '').trim() : '';

    const images = [];
    const seenImgs = new Set();

    if (idxMap.primaryImage !== -1 && cols[idxMap.primaryImage]) {
      for (const u of extractValidUrls(cols[idxMap.primaryImage])) {
        if (!seenImgs.has(u)) {
          seenImgs.add(u);
          images.push(u);
        }
      }
    }

    for (const extraIdx of extraIndices) {
      if (cols[extraIdx]) {
        for (const u of extractValidUrls(cols[extraIdx])) {
          if (!seenImgs.has(u)) {
            seenImgs.add(u);
            images.push(u);
          }
        }
      }
    }

    const id = `p-${tabIdx}-${r}`;
    const baseSlug = transliterateSlug(name, `item-${tabIdx}-${r}`);
    let slug = baseSlug;
    let suffix = 2;
    while (usedSlugs.has(slug)) {
      slug = `${baseSlug}-${suffix}`;
      suffix += 1;
    }
    usedSlugs.add(slug);

    products.push({
      id,
      slug,
      name,
      category: tab.name,
      categoryGid: tab.gid,
      price,
      cost,
      profit,
      description,
      image: images[0] || '',
      images,
    });
  }

  return { products, categoryLogo };
}

async function syncFromGoogleSheets() {
  const sheetId = (process.env.GOOGLE_SPREADSHEET_ID || DEFAULT_SHEET_ID).trim();
  const tabs = await discoverSheetTabs(sheetId);
  const usedSlugs = new Set();

  const tabResults = await Promise.all(
    tabs.map((tab, idx) =>
      fetchTabProducts(sheetId, tab, idx, usedSlugs).catch((err) => {
        console.error(`[sheets] Failed syncing tab "${tab.name}" (${tab.gid}):`, err.message);
        return { products: [], categoryLogo: '' };
      }),
    ),
  );

  // Re-deduplicate slugs deterministically across tabs in tab order
  usedSlugs.clear();
  const products = [];
  const categories = [];

  tabs.forEach((tab, idx) => {
    const res = tabResults[idx];
    for (const item of res.products) {
      const baseSlug = transliterateSlug(item.name, item.id.replace(/^p-/, 'item-'));
      let slug = baseSlug;
      let suffix = 2;
      while (usedSlugs.has(slug)) {
        slug = `${baseSlug}-${suffix}`;
        suffix += 1;
      }
      usedSlugs.add(slug);
      item.slug = slug;
      products.push(item);
    }

    if (res.products.length > 0) {
      categories.push({
        name: tab.name,
        gid: tab.gid,
        count: res.products.length,
        logo: res.categoryLogo || res.products[0]?.image || '',
      });
    }
  });

  const payload = {
    sheetId,
    syncedAt: new Date().toISOString(),
    categories,
    products,
  };

  catalogCache.data = payload;
  catalogCache.fetchedAt = Date.now();
  return payload;
}

export async function getCatalog(forceFresh = false) {
  const now = Date.now();
  const age = now - catalogCache.fetchedAt;

  if (!forceFresh && catalogCache.data && age < FRESH_TTL_MS) {
    return catalogCache.data;
  }

  if (!forceFresh && catalogCache.data && age < STALE_WINDOW_MS) {
    if (!catalogCache.refreshPromise) {
      catalogCache.refreshPromise = syncFromGoogleSheets()
        .catch((err) => {
          console.error('[sheets] Background refresh error:', err.message);
        })
        .finally(() => {
          catalogCache.refreshPromise = null;
        });
    }
    return catalogCache.data;
  }

  if (!catalogCache.refreshPromise) {
    catalogCache.refreshPromise = syncFromGoogleSheets().finally(() => {
      catalogCache.refreshPromise = null;
    });
  }

  try {
    return await catalogCache.refreshPromise;
  } catch (err) {
    if (catalogCache.data) {
      console.warn('[sheets] Returning stale catalog after fetch failure:', err.message);
      return catalogCache.data;
    }
    throw err;
  }
}

export function toPublicProduct(product) {
  return {
    id: product.id,
    slug: product.slug,
    name: product.name,
    category: product.category,
    categoryGid: product.categoryGid,
    price: product.price,
    description: product.description,
    image: product.image,
    images: product.images,
  };
}
