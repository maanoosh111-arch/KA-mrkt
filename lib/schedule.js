// Timezone-aware daily open/close schedule parser and evaluator

import { normalizeDigits } from './sheets.js';

export function parseTimeToMinutes(rawTime) {
  if (!rawTime) return null;
  let str = normalizeDigits(String(rawTime).trim()).toLowerCase();
  if (!str) return null;

  let isPM = false;
  let isAM = false;

  if (/(pm|p\.m\.|م|مساء|مساءً)/.test(str)) {
    isPM = true;
    str = str.replace(/(pm|p\.m\.|م|مساءً|مساء)/g, '').trim();
  } else if (/(am|a\.m\.|ص|صباح|صباحاً)/.test(str)) {
    isAM = true;
    str = str.replace(/(am|a\.m\.|ص|صباحاً|صباح)/g, '').trim();
  }

  const match = str.match(/^(\d{1,2})(?::(\d{1,2}))?$/);
  if (!match) return null;

  let hours = Number.parseInt(match[1], 10);
  const minutes = match[2] !== undefined ? Number.parseInt(match[2], 10) : 0;

  if (Number.isNaN(hours) || Number.isNaN(minutes) || minutes < 0 || minutes > 59) {
    return null;
  }

  if (isPM || isAM) {
    if (hours < 1 || hours > 12) return null;
    if (isAM && hours === 12) hours = 0;
    if (isPM && hours !== 12) hours += 12;
  } else if (hours < 0 || hours > 23) {
    return null;
  }

  return hours * 60 + minutes;
}

export function getMinutesInTimezone(timezone = 'Africa/Cairo', date = new Date()) {
  let validTz = timezone || 'Africa/Cairo';
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: validTz,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(date);

    const hourPart = parts.find((p) => p.type === 'hour')?.value ?? '0';
    const minutePart = parts.find((p) => p.type === 'minute')?.value ?? '0';
    let hour = Number.parseInt(hourPart, 10);
    if (hour === 24) hour = 0;
    const minute = Number.parseInt(minutePart, 10);
    return hour * 60 + minute;
  } catch {
    const fallbackParts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Cairo',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(date);
    const h = Number.parseInt(fallbackParts.find((p) => p.type === 'hour')?.value ?? '0', 10) % 24;
    const m = Number.parseInt(fallbackParts.find((p) => p.type === 'minute')?.value ?? '0', 10);
    return h * 60 + m;
  }
}

export function evaluateScheduleOpen(openTime, closeTime, timezone = 'Africa/Cairo', now = new Date()) {
  const openMin = parseTimeToMinutes(openTime);
  const closeMin = parseTimeToMinutes(closeTime);
  if (openMin === null || closeMin === null) return null;

  if (openMin === closeMin) return true;

  const currentMin = getMinutesInTimezone(timezone, now);

  if (openMin < closeMin) {
    // Standard same-day window (e.g. 09:00 -> 23:30)
    return currentMin >= openMin && currentMin < closeMin;
  }

  // Overnight window (e.g. 11:00 -> 04:00)
  return currentMin >= openMin || currentMin < closeMin;
}
