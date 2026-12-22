import Decimal from 'decimal.js';

/** Isolated Decimal constructor: half-up rounding, enough precision for 2-place marks. */
export const D = Decimal.clone({ precision: 20, rounding: Decimal.ROUND_HALF_UP });
export type Dec = InstanceType<typeof D>;

const TWO_PLACES = /^\d+(\.\d{1,2})?$/;
export const MAX_COLUMN = new D('9999.99'); // Decimal(6,2)

export type ParseResult = { ok: true; value: Dec } | { ok: false; message: string };

/** Parse a marks value that arrives as a string (preferred) or a JSON number. Never uses float arithmetic. */
export function parseDecimal2(raw: unknown): ParseResult {
  if (typeof raw !== 'string' && typeof raw !== 'number') return { ok: false, message: 'must be a decimal number' };
  if (typeof raw === 'number' && !Number.isFinite(raw)) return { ok: false, message: 'must be a decimal number' };
  const s = (typeof raw === 'number' ? String(raw) : raw).trim();
  if (/^-/.test(s) && /^-\d+(\.\d+)?$/.test(s)) return { ok: false, message: 'must not be negative' };
  if (!/^\d+(\.\d+)?$/.test(s)) return { ok: false, message: 'must be a decimal number with at most 2 decimal places' };
  if (!TWO_PLACES.test(s)) return { ok: false, message: 'must have at most 2 decimal places' };
  return { ok: true, value: new D(s) };
}

export const fmt = (d: Dec | { toString(): string } | null | undefined): string | null => (d == null ? null : new D(d.toString()).toFixed(2));
