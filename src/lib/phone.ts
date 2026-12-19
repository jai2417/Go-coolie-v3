export function getConfiguredOtpLength(): number {
  const raw = Number(import.meta.env.VITE_SUPABASE_OTP_LENGTH || 6);
  if (Number.isNaN(raw)) return 6;
  return Math.min(8, Math.max(4, Math.round(raw)));
}

export function normalizeIndianPhoneDigits(raw: string): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    return digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    return digits.slice(1, 11);
  }
  return digits.slice(0, 10);
}

export function isValidIndianMobile(raw: string): boolean {
  const trimmed = String(raw || '').trim();
  if (trimmed.startsWith('+') && !trimmed.startsWith('+91')) {
    return false;
  }
  const digits = normalizeIndianPhoneDigits(raw);
  return /^[6-9]\d{9}$/.test(digits);
}

export function toE164IndianPhone(raw: string): string | null {
  const trimmed = String(raw || '').trim();
  if (trimmed.startsWith('+') && !trimmed.startsWith('+91')) {
    return null;
  }
  const digits = normalizeIndianPhoneDigits(raw);
  if (!/^[6-9]\d{9}$/.test(digits)) {
    return null;
  }
  return `+91${digits}`;
}

/**
 * Formats a stored phone number and optional country code into a dialable E.164 number
 * (e.g. "+919876543210") without duplicating "+91" or other country codes.
 * Returns null if missing or invalid.
 */
export function formatDialPhoneNumber(
  rawPhone?: string | null,
  rawCountryCode?: string | null
): string | null {
  if (!rawPhone) return null;
  const trimmed = String(rawPhone).trim();
  if (!trimmed) return null;

  const digits = trimmed.replace(/\D/g, '');
  if (!digits) return null;

  if (trimmed.startsWith('+')) {
    if (trimmed.startsWith('+91')) {
      return toE164IndianPhone(trimmed);
    }
    const intl = digits.replace(/^0+/, '');
    return intl.length >= 7 && intl.length <= 15 ? `+${intl}` : null;
  }

  const ccDigits = String(rawCountryCode || '+91').replace(/\D/g, '') || '91';
  if (ccDigits === '91') {
    const localDigits =
      digits.length === 12 && digits.startsWith('91')
        ? digits.slice(2)
        : digits.length === 11 && digits.startsWith('0')
        ? digits.slice(1)
        : digits;
    return /^[6-9]\d{9}$/.test(localDigits) ? `+91${localDigits}` : null;
  }

  const subscriber = digits.startsWith(ccDigits) ? digits.slice(ccDigits.length) : digits;
  const combined = `${ccDigits}${subscriber.replace(/^0+/, '')}`;
  return combined.length >= 7 && combined.length <= 15 ? `+${combined}` : null;
}

export function buildTelUri(
  rawPhone?: string | null,
  rawCountryCode?: string | null
): string | null {
  const dialNumber = formatDialPhoneNumber(rawPhone, rawCountryCode);
  return dialNumber ? `tel:${dialNumber}` : null;
}

export function isValidOtpCode(otp: string, expectedLength = getConfiguredOtpLength()): boolean {
  const clean = String(otp || '').trim();
  if (!/^\d+$/.test(clean)) return false;
  if (expectedLength >= 4 && expectedLength <= 8) {
    return clean.length === expectedLength;
  }
  return clean.length >= 4 && clean.length <= 8;
}

export function mapSupabasePhoneError(err: unknown): string {
  const msg =
    err instanceof Error
      ? err.message
      : typeof err === 'object' && err && 'message' in err
      ? String((err as { message: unknown }).message || '')
      : String(err || '');

  const lower = msg.toLowerCase();

  if (!msg) {
    return 'Unable to complete phone verification. Please try again.';
  }
  if (lower.includes('country code') || lower.includes('invalid phone number format')) {
    return 'Please enter a valid 10-digit Indian mobile number (+91).';
  }
  if (lower.includes('expired') || lower.includes('otp_expired') || lower.includes('token has expired')) {
    return 'This OTP has expired. Please request a new OTP code.';
  }
  if (
    lower.includes('invalid') &&
    (lower.includes('otp') || lower.includes('token') || lower.includes('code'))
  ) {
    return 'Invalid OTP code. Please double-check the digits and try again.';
  }
  if (lower.includes('572002') || lower.includes('verified recipient')) {
    return 'SMS delivery is restricted by the configured SMS provider. Verification cannot proceed until OTP is delivered.';
  }
  if (lower.includes('sms_send_failed') || lower.includes('error sending confirmation otp')) {
    return 'Unable to deliver OTP via the SMS provider. Please try again.';
  }
  if (lower.includes('rate limit') || lower.includes('too many') || lower.includes('over_sms') || lower.includes('security purposes')) {
    const secMatch = msg.match(/(\d+)\s*seconds?/i);
    if (secMatch) {
      return `Please wait ${secMatch[1]}s before requesting another OTP.`;
    }
    return 'Too many OTP requests or attempts. Please wait a moment before trying again.';
  }
  if (lower.includes('already registered') || lower.includes('already exists') || lower.includes('already in use') || lower.includes('phone_exists')) {
    return 'This mobile number is already registered with another account.';
  }
  if (lower.includes('phone provider') || lower.includes('unsupported phone') || lower.includes('not configured') || lower.includes('phone_provider_disabled')) {
    return 'Phone OTP service is not enabled or configured.';
  }
  if (lower.includes('session_not_found') || lower.includes('refresh_token') || lower.includes('jwt expired')) {
    return 'Your authentication session has expired. Please sign in or request a new OTP.';
  }
  if (lower.includes('network') || lower.includes('fetch') || lower.includes('failed to fetch')) {
    return 'Network error while contacting authentication service. Please check your connection.';
  }

  return msg;
}
