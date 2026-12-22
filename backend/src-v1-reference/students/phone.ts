import { parsePhoneNumberFromString } from 'libphonenumber-js';

const E164 = /^\+[1-9]\d{7,14}$/;

/**
 * Normalise a WhatsApp number to E.164. Local Pakistani numbers (03xx..., 3xx...) default to +92.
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

/** Mask all digits except the last 4, e.g. +923001234567 -> +********4567. Never returns the full number. */
export function maskPhone(value: unknown): string {
  if (typeof value !== 'string') return '[masked]';
  const digits = value.replace(/\D/g, '');
  const keep = digits.length > 4 ? 4 : 0;
  let seen = 0;
  const total = digits.length;
  return value.replace(/\d/g, () => (++seen > total - keep ? digits[seen - 1] : '*'));
}

/** Deep copy with every `whatsapp_e164` value masked (used for audit payloads). */
export function maskPhonesDeep(value: unknown, depth = 0): unknown {
  if (value === null || typeof value !== 'object' || depth > 8) return value;
  if (value instanceof Date) return value;
  if (Array.isArray(value)) return value.map((v) => maskPhonesDeep(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = k === 'whatsapp_e164' ? maskPhone(v) : maskPhonesDeep(v, depth + 1);
  }
  return out;
}

/**
 * The global AuditInterceptor records the handler's return value as `after`. To keep full guardian
 * numbers out of the audit log while the HTTP response stays exact, the returned object exposes a
 * masked copy through its enumerable properties (what audit sees) and the real payload through
 * toJSON() (what Express serialises).
 */
export function auditSafe<T extends object>(response: T): T {
  const view = maskPhonesDeep(response) as Record<string, unknown>;
  Object.defineProperty(view, 'toJSON', { value: () => response, enumerable: false });
  return view as T;
}
