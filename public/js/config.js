export const STORE_CONFIG = {
  storeName: 'خالد الصالح - ماركت',
  shortName: 'خالد الصالح',
  heroHeadline: 'سوبرماركت خالد الصالح',
  heroTagline: 'كل احتياجك في مكان واحد — طازج يومياً بأفضل سعر وتوصيل سريع لباب بيتك',
  footerTagline: 'خالد الصالح - ماركت — جودة طازجة ومضمونة وتوصيل فائق السرعة في كل وقت',
  currency: 'ج.م',
  defaultSupportPhone: '0123456789',
  defaultTransferPhone: '0123456789',
  logoUrl: 'https://res.cloudinary.com/h74mxqsb/image/upload/v1796819576/Untitled-1-Photoroom_jgh9bx.png',
  whatsappIconUrl: 'https://res.cloudinary.com/h74mxqsb/image/upload/v1793917546/whatsapp-logo_kv0gdr.png',
  paymentAssets: {
    vodafone_cash: {
      id: 'vodafone_cash',
      label: 'فودافون كاش',
      walletName: 'Vodafone Cash',
      logo: 'https://res.cloudinary.com/h74mxqsb/image/upload/v1793911571/Vodafone-Cash_xuedki.png',
      electronic: true,
    },
    instapay: {
      id: 'instapay',
      label: 'إنستا باي',
      walletName: 'InstaPay',
      logo: 'https://res.cloudinary.com/h74mxqsb/image/upload/v1793911571/Instapay_jnzamu.png',
      electronic: true,
    },
    orange_cash: {
      id: 'orange_cash',
      label: 'أورانج كاش',
      walletName: 'Orange Cash',
      logo: 'https://res.cloudinary.com/h74mxqsb/image/upload/v1793911571/Orange-Cash_fn9kac.png',
      electronic: true,
    },
    etisalat_cash: {
      id: 'etisalat_cash',
      label: 'اتصالات كاش',
      walletName: 'Etisalat Cash',
      logo: 'https://res.cloudinary.com/h74mxqsb/image/upload/v1793911571/Etisalat-Cash_vjact8.png',
      electronic: true,
    },
    COD: {
      id: 'COD',
      label: 'الدفع عند الاستلام',
      walletName: '',
      logo: '',
      electronic: false,
    },
  },
};

export function normalizeDigits(str) {
  return String(str || '')
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06F0));
}

export function formatMoney(amount, currency = STORE_CONFIG.currency) {
  const num = Number(amount || 0);
  const val = Number.isInteger(num) ? String(num) : num.toFixed(2);
  return `${val} ${currency}`;
}

export function formatMoneyHtml(amount, currency = STORE_CONFIG.currency) {
  const num = Number(amount || 0);
  const val = Number.isInteger(num) ? String(num) : num.toFixed(2);
  return `${escapeHtml(val)} <span class="currency-unit">${escapeHtml(currency)}</span>`;
}

export function formatWhatsAppLink(phone, text = '') {
  const digits = normalizeDigits(phone).replace(/\D/g, '');
  let intl = digits;
  if (intl.startsWith('00')) intl = intl.slice(2);
  else if (intl.startsWith('0')) intl = `20${intl.slice(1)}`;
  const url = new URL(`https://wa.me/${intl}`);
  if (text) url.searchParams.set('text', text);
  return url.toString();
}

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function compressImageFileToDataUrl(file, maxDim = 1280, quality = 0.82) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith('image/')) {
      reject(new Error('يرجى اختيار ملف صورة صالح'));
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      reject(new Error('حجم الصورة يجب ألا يتجاوز 8 ميجابايت'));
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error('تعذر قراءة الصورة'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('ملف الصورة تالف أو غير مدعوم'));
      img.onload = () => {
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          if (width >= height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

export function createSyncChannel(name = 'khalid-market-sync') {
  if (typeof BroadcastChannel === 'undefined') {
    return { postMessage() {}, addEventListener() {}, close() {} };
  }
  return new BroadcastChannel(name);
}
