import { parsePhoneNumberFromString } from 'libphonenumber-js';

export { maskPhone } from '../common/http/mask';

const E164 = /^\+[1-9]\d{7,14}$/;

/**
 * Normalise a WhatsApp number to E.164 (ported from the first build). Local Pakistani numbers (03xx..., 3xx...) default to +92.
 * Returns null when the number is not a valid phone number.
 */
export function normalizePhone(raw: unknown, defaultCountry: 'PK' = 'PK'): string | null {
  if (typeof raw !== 'string') return null;
  let s = raw.trim().replace(/[\s\-().]/g, '');
  if (!s || !/^\+?\d+$/.test(s.replace(/^00/, '+'))) return null;
  if (s.startsWith('00')) s = `+${s.slice(2)}`;
  if (!s.startsWith('+') && /^92\d{10}$/.test(s)) s = `+${s}`;
  const parsed = s.startsWith('+') ? parsePhoneNumberFromString(s) : parsePhoneNumberFromString(s, defaultCountry);
  if (!parsed || !parsed.isValid()) return null;
  return E164.test(parsed.number) ? parsed.number : null;
}

export const E164_PATTERN = E164;
