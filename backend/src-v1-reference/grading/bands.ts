import { D, Dec } from '../exams/decimal';

/** A grade band as stored (percent values may arrive as strings, numbers or Prisma Decimals). */
export interface BandInput {
  grade: string;
  min_percent: unknown;
  max_percent: unknown;
  remark?: string | null;
  is_fail?: boolean | null;
}

export interface ParsedBand { grade: string; min: Dec; max: Dec; remark: string | null; is_fail: boolean }
export interface BandIssue { field: string; message: string; code: 'invalid' | 'duplicate_grade' | 'gap' | 'overlap' | 'not_start_zero' | 'not_end_100' | 'empty' }

/**
 * Convention (matches the seeded scale): both ends inclusive and percentages are rounded to 2 decimals,
 * so the next band must start exactly 0.01 above the previous band's max (e.g. 80-89.99, 90-100).
 */
export const BAND_STEP = new D('0.01');

const num = (v: unknown): Dec | null => {
  if (typeof v !== 'string' && typeof v !== 'number' && !(v && typeof (v as { toString?: unknown }).toString === 'function' && typeof v === 'object')) return null;
  const s = String(typeof v === 'object' ? (v as { toString(): string }).toString() : v).trim();
  return /^\d+(\.\d{1,2})?$/.test(s) ? new D(s) : null;
};

export function parseBands(bands: BandInput[]): ParsedBand[] {
  return bands.map((b) => ({ grade: b.grade, min: new D(String(b.min_percent)), max: new D(String(b.max_percent)), remark: b.remark ?? null, is_fail: !!b.is_fail }));
}

/** Validates a band set: 0..100 covered, no gaps, no overlaps. Returns [] when valid. */
export function validateBands(bands: BandInput[]): BandIssue[] {
  const issues: BandIssue[] = [];
  if (!Array.isArray(bands) || bands.length === 0) return [{ field: 'bands', message: 'at least one band is required', code: 'empty' }];
  const ok: { i: number; grade: string; min: Dec; max: Dec }[] = [];
  const seen = new Set<string>();
  bands.forEach((b, i) => {
    const p = `bands[${i}]`;
    const grade = typeof b.grade === 'string' ? b.grade.trim() : '';
    if (!grade) issues.push({ field: `${p}.grade`, message: 'grade is required', code: 'invalid' });
    else if (seen.has(grade)) issues.push({ field: `${p}.grade`, message: `duplicate grade "${grade}"`, code: 'duplicate_grade' });
    seen.add(grade);
    const min = num(b.min_percent);
    const max = num(b.max_percent);
    if (!min) issues.push({ field: `${p}.min_percent`, message: 'must be a number from 0 to 100 with at most 2 decimals', code: 'invalid' });
    if (!max) issues.push({ field: `${p}.max_percent`, message: 'must be a number from 0 to 100 with at most 2 decimals', code: 'invalid' });
    if (min && min.gt(100)) issues.push({ field: `${p}.min_percent`, message: 'must not exceed 100', code: 'invalid' });
    if (max && max.gt(100)) issues.push({ field: `${p}.max_percent`, message: 'must not exceed 100', code: 'invalid' });
    if (min && max && min.gt(max)) issues.push({ field: `${p}.min_percent`, message: 'min_percent must not exceed max_percent', code: 'invalid' });
    if (min && max && min.lte(max) && min.lte(100) && max.lte(100) && grade) ok.push({ i, grade, min, max });
  });
  if (issues.length > 0) return issues;

  const sorted = [...ok].sort((a, b) => a.min.cmp(b.min) || a.max.cmp(b.max));
  if (!sorted[0].min.eq(0)) issues.push({ field: `bands[${sorted[0].i}].min_percent`, message: `bands must start at 0 (lowest band starts at ${sorted[0].min.toFixed(2)})`, code: 'not_start_zero' });
  for (let k = 1; k < sorted.length; k++) {
    const prev = sorted[k - 1];
    const cur = sorted[k];
    const expected = prev.max.plus(BAND_STEP);
    if (cur.min.lte(prev.max)) issues.push({ field: `bands[${cur.i}].min_percent`, message: `"${cur.grade}" overlaps "${prev.grade}" (${cur.min.toFixed(2)} is not above ${prev.max.toFixed(2)})`, code: 'overlap' });
    else if (cur.min.gt(expected)) issues.push({ field: `bands[${cur.i}].min_percent`, message: `gap between "${prev.grade}" (ends ${prev.max.toFixed(2)}) and "${cur.grade}" (starts ${cur.min.toFixed(2)}); next band must start at ${expected.toFixed(2)}`, code: 'gap' });
  }
  const last = sorted[sorted.length - 1];
  if (!last.max.eq(100)) issues.push({ field: `bands[${last.i}].max_percent`, message: `bands must end at 100 (highest band ends at ${last.max.toFixed(2)})`, code: 'not_end_100' });
  return issues;
}

/** Band containing a percentage (inclusive both ends). Throws if the scale does not cover it. */
export function findBand(bands: ParsedBand[], percentage: Dec): ParsedBand {
  const hit = bands.find((b) => percentage.gte(b.min) && percentage.lte(b.max));
  if (!hit) throw new Error(`No grade band covers ${percentage.toFixed(2)}%`);
  return hit;
}
