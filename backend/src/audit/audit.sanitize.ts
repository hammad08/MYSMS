import { maskPhone } from '../common/http/mask';
import { redactString } from '../common/logging/redact';

/** Values under these keys never reach the audit trail. */
const SECRET_KEY = /passw(or)?d|passphrase|passcode|(^|[_-])pwd($|[_-])|(^|[_-])pass$|token|secret|authorization|api[_-]?key|apikey|service[_-]?key|credential|private|cookie|(^|[_-])otp($|[_-])|signature/i;
const CNIC_KEY = /cnic|national[_-]?id/i;
const PHONE_KEY = /phone|mobile|whatsapp|msisdn/i;
/** Already masked by the caller (phone_masked, whatsapp_number_masked): keep as is, masking twice would destroy the last 4. */
const ALREADY_MASKED_KEY = /(_masked|_last4)$/i;
const MAX_DEPTH = 6;
const MAX_JSON_CHARS = 16_000;

/**
 * Deep copy that is safe to store and show: secret-looking keys become [REDACTED], CNIC keys are dropped to [REDACTED],
 * phone-like keys keep only the last 4 digits, and free text is scrubbed for tokens, CNICs and phone numbers.
 * Never throws; cycles and deep structures are cut.
 */
export function sanitizeForAudit(value: unknown, depth = 0, seen: WeakSet<object> = new WeakSet()): unknown {
  if (value === null || value === undefined) return value ?? null;
  if (typeof value === 'string') return redactString(value);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'function' || typeof value === 'symbol') return undefined;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) return '[binary]';
  if (typeof value !== 'object') return undefined;
  if (seen.has(value)) return '[circular]';
  if (depth >= MAX_DEPTH) return '[truncated]';
  seen.add(value);
  if (Array.isArray(value)) return value.map((v) => sanitizeForAudit(v, depth + 1, seen) ?? null);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (v === undefined) continue;
    if (SECRET_KEY.test(k)) { out[k] = '[REDACTED]'; continue; }
    if (CNIC_KEY.test(k)) { out[k] = v === null ? null : '[REDACTED]'; continue; }
    if (PHONE_KEY.test(k) && !ALREADY_MASKED_KEY.test(k) && (typeof v === 'string' || typeof v === 'number')) { out[k] = maskPhone(String(v)); continue; }
    out[k] = sanitizeForAudit(v, depth + 1, seen);
  }
  return out;
}

/** Sanitise and cap the stored size. Returns null for nothing to store. */
export function auditJson(value: unknown): Record<string, unknown> | unknown[] | null {
  if (value === undefined || value === null) return null;
  const clean = sanitizeForAudit(value);
  if (clean === null || clean === undefined) return null;
  const wrapped = typeof clean === 'object' ? (clean as Record<string, unknown> | unknown[]) : { value: clean };
  if (JSON.stringify(wrapped).length > MAX_JSON_CHARS) return { _truncated: true };
  return wrapped;
}
