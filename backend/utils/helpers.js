import crypto from 'crypto';

export function cleanStr(val, maxLen = 255) {
  if (val === undefined || val === null) return '';
  return String(val).trim().slice(0, maxLen);
}

export function normalizePhone(raw) {
  if (!raw) return null;
  const digits = String(raw).replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    return digits.slice(2);
  }
  if (digits.length === 10) return digits;
  return null;
}

export function isValidIndianPhone(raw) {
  const norm = normalizePhone(raw);
  return Boolean(norm && /^[6-9]\d{9}$/.test(norm));
}

/**
 * Normalize a stored phone and optional country code into a clean E.164 dial number (e.g. "+919876543210")
 * without duplicating country codes. Returns null when missing or invalid.
 */
export function formatDialPhone(rawPhone, rawCountryCode = '+91') {
  if (!rawPhone) return null;
  const trimmed = String(rawPhone).trim();
  if (!trimmed) return null;

  const digits = trimmed.replace(/\D/g, '');
  if (trimmed.startsWith('+')) {
    if (trimmed.startsWith('+91')) {
      const ind = digits.length === 12 ? digits.slice(2) : digits;
      return /^[6-9]\d{9}$/.test(ind) ? `+91${ind}` : null;
    }
    return digits.length >= 7 && digits.length <= 15 && !digits.startsWith('0')
      ? `+${digits}`
      : null;
  }

  const ccDigits = String(rawCountryCode || '+91').replace(/\D/g, '') || '91';
  if (ccDigits === '91') {
    const ind = normalizePhone(digits.length === 11 && digits.startsWith('0') ? digits.slice(1) : digits);
    return ind && /^[6-9]\d{9}$/.test(ind) ? `+91${ind}` : null;
  }

  const withoutPrefix = digits.startsWith(ccDigits) ? digits.slice(ccDigits.length) : digits;
  const combined = `${ccDigits}${withoutPrefix.replace(/^0+/, '')}`;
  return combined.length >= 7 && combined.length <= 15 ? `+${combined}` : null;
}

export function haversineKm(lat1, lng1, lat2, lng2) {
  if (
    lat1 == null || lng1 == null || lat2 == null || lng2 == null ||
    Number.isNaN(Number(lat1)) || Number.isNaN(Number(lng1)) ||
    Number.isNaN(Number(lat2)) || Number.isNaN(Number(lng2))
  ) {
    return null;
  }
  const R = 6371;
  const toRad = (deg) => (Number(deg) * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 10) / 10;
}

export function generateArrivalCode() {
  return String(crypto.randomInt(1000, 10000));
}

export function asyncHandler(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

export function httpError(status, message, code) {
  const err = new Error(message);
  err.status = status;
  if (code) err.code = code;
  return err;
}
