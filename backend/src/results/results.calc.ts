/**
 * Pure result calculations (no Prisma, no Nest, no clock). Ported from the first build and extended for the Design Document:
 * decimal.js everywhere (half-up, 2 places), absent = 0 and fail (shown ABS), overall grade only for a pass, Term 3 per-subject
 * cumulative columns, competition ranking with ties.
 *
 * Rounding (as v1): percentage = obtained * 100 / max rounded half up to 2 places, then matched to a band (minimums inclusive).
 * A subject FAILS when absent or when the exact (unrounded) percentage is below the pass mark. The exact test matters in a rare
 * case such as 98.99 of 300 at pass 33: it rounds to 33.00 but is below 99 marks. Its grade then comes from the top fail band so a
 * failing subject never shows a passing grade.
 */
import { D, Dec } from '../exams/decimal';
import { findBand, ParsedBand, topFailBand } from '../grading/bands';

export const HUNDRED = new D(100);
const dec = (v: unknown): Dec => new D(String(v));
const r2 = (d: Dec): Dec => d.toDecimalPlaces(2, D.ROUND_HALF_UP);
export const f2 = (d: Dec): string => r2(d).toFixed(2);

export interface CalcScheme { passMark: number; bands: ParsedBand[] }

/** percentage = obtained / max * 100, rounded to 2 decimals half up. max <= 0 gives 0. */
export function percentOf(obtained: Dec, max: Dec): Dec {
  if (max.lte(0)) return new D(0);
  return r2(obtained.mul(HUNDRED).div(max));
}

/** Exact test: obtained / max * 100 >= pass mark, with no rounding. */
export function reachesPass(obtained: Dec, max: Dec, passMark: number): boolean {
  return obtained.mul(HUNDRED).gte(max.mul(passMark));
}

function gradeFor(pct: Dec, passed: boolean, scheme: CalcScheme): string {
  const band = findBand(scheme.bands, pct);
  if (!passed && !band.is_fail) return (topFailBand(scheme.bands) ?? band).grade;
  return band.grade;
}

// ---------- subject ----------
export interface SubjectInput {
  subject_id: string;
  subject_name: string;
  max: unknown;
  /** null/undefined = not entered */
  obtained?: unknown | null;
  is_absent?: boolean | null;
}

export interface SubjectCalc {
  subject_id: string;
  subject_name: string;
  status: 'entered' | 'absent' | 'missing';
  max: string;
  /** "0.00" for absent, null only when missing */
  obtained: string | null;
  is_absent: boolean;
  /** "ABS", the marks, or null when missing */
  display: string | null;
  percentage: string | null;
  grade: string | null;
  /** null when missing */
  passed: boolean | null;
}

export function calculateSubject(input: SubjectInput, scheme: CalcScheme): SubjectCalc {
  const max = dec(input.max);
  const absent = input.is_absent === true;
  const hasMark = input.obtained !== null && input.obtained !== undefined && input.obtained !== '';
  const base = { subject_id: input.subject_id, subject_name: input.subject_name, max: f2(max) };
  if (!absent && !hasMark) return { ...base, status: 'missing', obtained: null, is_absent: false, display: null, percentage: null, grade: null, passed: null };
  const obtained = absent ? new D(0) : dec(input.obtained);
  const pct = percentOf(obtained, max);
  const passed = !absent && reachesPass(obtained, max, scheme.passMark);
  return {
    ...base, status: absent ? 'absent' : 'entered', obtained: f2(obtained), is_absent: absent, display: absent ? 'ABS' : f2(obtained),
    percentage: pct.toFixed(2), grade: gradeFor(pct, passed, scheme), passed,
  };
}

// ---------- term ----------
export interface TermCalc {
  subjects: SubjectCalc[];
  complete: boolean;
  missing_subjects: { subject_id: string; subject_name: string }[];
  /** Over entered and absent subjects; partial and informational while incomplete. */
  total_obtained: string;
  total_max: string;
  /** null while incomplete */
  percentage: string | null;
  outcome: 'PASS' | 'FAIL' | null;
  /** Only for a pass; null (shown as FAIL) otherwise or while incomplete. */
  overall_grade: string | null;
}

export function calculateTerm(subjects: SubjectInput[], scheme: CalcScheme): TermCalc {
  const calcs = subjects.map((s) => calculateSubject(s, scheme));
  const missing = calcs.filter((c) => c.status === 'missing').map((c) => ({ subject_id: c.subject_id, subject_name: c.subject_name }));
  const counted = calcs.filter((c) => c.status !== 'missing');
  const totalObtained = counted.reduce((a, c) => a.plus(c.obtained!), new D(0));
  const totalMaxAll = calcs.reduce((a, c) => a.plus(c.max), new D(0));
  const totalMaxCounted = counted.reduce((a, c) => a.plus(c.max), new D(0));
  const complete = calcs.length > 0 && missing.length === 0;
  const out: TermCalc = {
    subjects: calcs, complete, missing_subjects: missing, total_obtained: f2(totalObtained), total_max: f2(complete ? totalMaxAll : totalMaxCounted),
    percentage: null, outcome: null, overall_grade: null,
  };
  if (!complete) return out;
  const pct = percentOf(totalObtained, totalMaxAll);
  const pass = calcs.every((c) => c.passed === true);
  out.percentage = pct.toFixed(2);
  out.outcome = pass ? 'PASS' : 'FAIL';
  out.overall_grade = pass ? findBand(scheme.bands, pct).grade : null;
  return out;
}

// ---------- Term 3 cumulative, per subject ----------
export interface CumulativeSubjectInput { subject_id: string; subject_name: string; terms: [SubjectInput, SubjectInput, SubjectInput] }

export interface CumulativeSubjectCalc {
  subject_id: string;
  subject: string;
  complete: boolean;
  max_total: string | null;
  obtained_total: string | null;
  percentage: string | null;
  grade: string | null;
  passed: boolean | null;
  term_max: string[];
  term_obtained: (string | null)[];
  /** Counted as 0, but the child was not there: shown as absent. */
  term_absent: boolean[];
}

/** (O1+O2+O3) / (T1+T2+T3). The subject passes on its own cumulative percentage; absent counts 0 in that term. */
export function calculateCumulativeSubject(input: CumulativeSubjectInput, scheme: CalcScheme): CumulativeSubjectCalc {
  const calcs = input.terms.map((t) => calculateSubject(t, scheme));
  const complete = calcs.every((c) => c.status !== 'missing');
  const out: CumulativeSubjectCalc = {
    subject_id: input.subject_id, subject: input.subject_name, complete, max_total: null, obtained_total: null, percentage: null, grade: null, passed: null,
    term_max: calcs.map((c) => c.max), term_obtained: calcs.map((c) => c.obtained), term_absent: calcs.map((c) => c.is_absent),
  };
  if (!complete) return out;
  const o = calcs.reduce((a, c) => a.plus(c.obtained!), new D(0));
  const m = calcs.reduce((a, c) => a.plus(c.max), new D(0));
  const pct = percentOf(o, m);
  const passed = reachesPass(o, m, scheme.passMark);
  out.max_total = f2(m); out.obtained_total = f2(o); out.percentage = pct.toFixed(2); out.passed = passed; out.grade = gradeFor(pct, passed, scheme);
  return out;
}

export interface CumulativeCalc {
  subjects: CumulativeSubjectCalc[];
  complete: boolean;
  /** Σ O / Σ T over every subject and the three terms; null while incomplete. */
  percentage: string | null;
  outcome: 'PASS' | 'FAIL' | null;
  /** Only for a pass. */
  grade: string | null;
}

export function calculateCumulative(subjects: CumulativeSubjectInput[], scheme: CalcScheme): CumulativeCalc {
  const calcs = subjects.map((s) => calculateCumulativeSubject(s, scheme));
  const complete = calcs.length > 0 && calcs.every((c) => c.complete);
  const out: CumulativeCalc = { subjects: calcs, complete, percentage: null, outcome: null, grade: null };
  if (!complete) return out;
  const o = calcs.reduce((a, c) => a.plus(c.obtained_total!), new D(0));
  const m = calcs.reduce((a, c) => a.plus(c.max_total!), new D(0));
  const pct = percentOf(o, m);
  out.percentage = pct.toFixed(2);
  out.outcome = calcs.every((c) => c.passed === true) ? 'PASS' : 'FAIL';
  if (out.outcome === 'PASS') out.grade = findBand(scheme.bands, pct).grade;
  return out;
}

// ---------- ranking ----------
export interface RankInput { id: string; /** null = not rankable (incomplete) */ score: unknown | null }

/** Competition ranking: equal scores share a rank and the next rank skips (1, 2, 2, 4). A null score gets a null rank. */
export function rankStudents(items: RankInput[]): Map<string, number | null> {
  const out = new Map<string, number | null>();
  const ranked = items.filter((i) => i.score !== null && i.score !== undefined).map((i) => ({ id: i.id, s: dec(i.score) }));
  ranked.sort((a, b) => b.s.cmp(a.s));
  let rank = 0;
  ranked.forEach((r, idx) => {
    if (idx === 0 || !r.s.eq(ranked[idx - 1].s)) rank = idx + 1;
    out.set(r.id, rank);
  });
  items.forEach((i) => { if (!out.has(i.id)) out.set(i.id, null); });
  return out;
}
