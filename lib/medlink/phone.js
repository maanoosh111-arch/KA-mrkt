import { normalizeDigits } from '../sheets.js';

export function normalizeWhatsAppDigits(rawInput, defaultCountryCode = '20') {
  const trimmed = normalizeDigits(String(rawInput || '').trim());
  const hasPlus = trimmed.startsWith('+');
  let digits = trimmed.replace(/\D/g, '');
  const cleanCountry = normalizeDigits(String(defaultCountryCode || '20')).replace(/\D/g, '') || '20';

  if (!digits) return '';
  if (digits.startsWith('00')) return digits.slice(2);
  if (hasPlus) return digits;
  if (digits.startsWith('0')) return `${cleanCountry}${digits.slice(1)}`;
  return digits;
}

export function toWhatsAppJid(rawInput, defaultCountryCode = '20') {
  const digits = normalizeWhatsAppDigits(rawInput, defaultCountryCode);
  if (!digits) {
    throw new Error('رقم واتساب غير صالح');
  }
  return `${digits}@s.whatsapp.net`;
}

export function isValidPhoneInput(rawInput) {
  const digits = normalizeDigits(String(rawInput || '')).replace(/\D/g, '');
  return digits.length >= 8 && digits.length <= 15;
}
