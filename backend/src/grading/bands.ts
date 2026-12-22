import { D, Dec } from '../exams/decimal';

/** A grade band as the API carries it (percent values are decimal strings). Ported from v1 with the contract's field names. */
export interface BandInput {
  grade: string;
  min_pct: unknown;
  max_pct: unknown;
  is_fail?: boolean | null;
}

export interface ParsedBand { grade: string; min: Dec; max: Dec; is_fail: boolean }
export interface BandIssue { field: string; message: string; code: 'invalid' | 'duplicate_grade' | 'gap' | 'overlap' | 'not_start_zero' | 'not_end_100' | 'empty' | 'fail_band' }

/**
 * Convention (matches the presets): both ends inclusive and percentages are rounded to 2 decimals, so the next band must
 * start exactly 0.01 above the previous band's max (for example 80-89.99, 90-100).
 */
export const BAND_STEP = new D('0.01');

const num = (v: unknown): Dec | null => {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  const s = String(v).trim();
  return /^\d+(\.\d{1,2})?$/.test(s) ? new D(s) : null;
};

export function parseBands(bands: BandInput[]): ParsedBand[] {
  return bands.map((b) => ({ grade: b.grade, min: new D(String(b.min_pct)), max: new D(String(b.max_pct)), is_fail: !!b.is_fail }));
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
    const min = num(b.min_pct);
    const max = num(b.max_pct);
    if (!min) issues.push({ field: `${p}.min_pct`, message: 'must be a number from 0 to 100 with at most 2 decimals', code: 'invalid' });
    if (!max) issues.push({ field: `${p}.max_pct`, message: 'must be a number from 0 to 100 with at most 2 decimals', code: 'invalid' });
    if (min && min.gt(100)) issues.push({ field: `${p}.min_pct`, message: 'must not exceed 100', code: 'invalid' });
    if (max && max.gt(100)) issues.push({ field: `${p}.max_pct`, message: 'must not exceed 100', code: 'invalid' });
    if (min && max && min.gt(max)) issues.push({ field: `${p}.min_pct`, message: 'min_pct must not exceed max_pct', code: 'invalid' });
    if (min && max && min.lte(max) && min.lte(100) && max.lte(100) && grade) ok.push({ i, grade, min, max });
  });
  if (issues.length > 0) return issues;

  const sorted = [...ok].sort((a, b) => a.min.cmp(b.min) || a.max.cmp(b.max));
  if (!sorted[0].min.eq(0)) issues.push({ field: `bands[${sorted[0].i}].min_pct`, message: `bands must start at 0 (lowest band starts at ${sorted[0].min.toFixed(2)})`, code: 'not_start_zero' });
  for (let k = 1; k < sorted.length; k++) {
    const prev = sorted[k - 1];
    const cur = sorted[k];
    const expected = prev.max.plus(BAND_STEP);
    if (cur.min.lte(prev.max)) issues.push({ field: `bands[${cur.i}].min_pct`, message: `"${cur.grade}" overlaps "${prev.grade}" (${cur.min.toFixed(2)} is not above ${prev.max.toFixed(2)})`, code: 'overlap' });
    else if (cur.min.gt(expected)) issues.push({ field: `bands[${cur.i}].min_pct`, message: `gap between "${prev.grade}" (ends ${prev.max.toFixed(2)}) and "${cur.grade}" (starts ${cur.min.toFixed(2)}); next band must start at ${expected.toFixed(2)}`, code: 'gap' });
  }
  const last = sorted[sorted.length - 1];
  if (!last.max.eq(100)) issues.push({ field: `bands[${last.i}].max_pct`, message: `bands must end at 100 (highest band ends at ${last.max.toFixed(2)})`, code: 'not_end_100' });
  return issues;
}

/**
 * The fail band must end just below the pass mark: every band below the pass mark is a fail band, every band from the pass mark up
 * is not, and no band straddles it. With contiguous bands this makes the highest fail band end at pass_mark - 0.01.
 */
export function validateFailBands(bands: BandInput[], passMark: number): BandIssue[] {
  const issues: BandIssue[] = [];
  const pass = new D(passMark);
  bands.forEach((b, i) => {
    const min = num(b.min_pct); const max = num(b.max_pct);
    if (!min || !max) return;
    const p = `bands[${i}].is_fail`;
    if (min.lt(pass) && max.gte(pass)) issues.push({ field: p, message: `"${b.grade}" (${min.toFixed(2)}-${max.toFixed(2)}) straddles the pass mark ${passMark}; the fail band must end at ${pass.minus(BAND_STEP).toFixed(2)}`, code: 'fail_band' });
    else if (max.lt(pass) && !b.is_fail) issues.push({ field: p, message: `"${b.grade}" is below the pass mark ${passMark}, so it must be a fail band`, code: 'fail_band' });
    else if (min.gte(pass) && b.is_fail) issues.push({ field: p, message: `"${b.grade}" is at or above the pass mark ${passMark}, so it cannot be a fail band`, code: 'fail_band' });
  });
  return issues;
}

/** Band containing a percentage (inclusive both ends). Throws if the scale does not cover it. */
export function findBand(bands: ParsedBand[], percentage: Dec): ParsedBand {
  const hit = bands.find((b) => percentage.gte(b.min) && percentage.lte(b.max));
  if (!hit) throw new Error(`No grade band covers ${percentage.toFixed(2)}%`);
  return hit;
}

/** Highest-scoring fail band (used when a subject fails on its exact marks but its rounded percentage already reaches the pass mark). */
export function topFailBand(bands: ParsedBand[]): ParsedBand | null {
  const fails = bands.filter((b) => b.is_fail).sort((a, b) => b.max.cmp(a.max));
  return fails[0] ?? null;
}
