/**
 * Pure, side-effect-free result calculations. No Prisma, no Nest, no clock, no randomness.
 * All arithmetic uses decimal.js (half-up); JS floats are never used for marks or percentages.
 */
import { D, Dec } from '../exams/decimal';
import { findBand, ParsedBand } from '../grading/bands';

export const HUNDRED = new D(100);
const dec = (v: unknown): Dec => new D(String(v));
const r2 = (d: Dec): Dec => d.toDecimalPlaces(2, D.ROUND_HALF_UP);
const f2 = (d: Dec): string => r2(d).toFixed(2);

/** percentage = obtained / max * 100, rounded to 2 decimals half-up. max <= 0 gives 0. */
export function percentOf(obtained: Dec, max: Dec): Dec {
  if (max.lte(0)) return new D(0);
  return r2(obtained.mul(HUNDRED).div(max));
}

// ---------- subject ----------
export interface SubjectInput {
  subject_id: string;
  subject_name?: string;
  max_marks: unknown;
  pass_marks: unknown;
  /** null/undefined = not entered */
  obtained_marks?: unknown | null;
  is_absent?: boolean | null;
}

export type SubjectStatus = 'entered' | 'absent' | 'missing';

export interface SubjectCalc {
  subject_id: string;
  subject_name?: string;
  status: SubjectStatus;
  max_marks: string;
  pass_marks: string;
  /** null only when missing. Absent counts as "0.00". */
  obtained_marks: string | null;
  is_absent: boolean;
  /** "ABS" for absent, otherwise obtained_marks (null when missing) */
  display: string | null;
  percentage: string | null;
  grade: string | null;
  remark: string | null;
  /** null when missing (unknown), true for absent or obtained < pass_marks */
  is_fail: boolean | null;
}

export function calculateSubject(input: SubjectInput, bands: ParsedBand[]): SubjectCalc {
  const max = dec(input.max_marks);
  const pass = dec(input.pass_marks);
  const base = { subject_id: input.subject_id, subject_name: input.subject_name, max_marks: f2(max), pass_marks: f2(pass) };
  const absent = input.is_absent === true;
  const hasMark = input.obtained_marks !== null && input.obtained_marks !== undefined && input.obtained_marks !== '';
  if (!absent && !hasMark) {
    return { ...base, status: 'missing', obtained_marks: null, is_absent: false, display: null, percentage: null, grade: null, remark: null, is_fail: null };
  }
  const obtained = absent ? new D(0) : dec(input.obtained_marks);
  const pct = percentOf(obtained, max);
  const band = findBand(bands, pct);
  return {
    ...base,
    status: absent ? 'absent' : 'entered',
    obtained_marks: f2(obtained),
    is_absent: absent,
    display: absent ? 'ABS' : f2(obtained),
    percentage: pct.toFixed(2),
    grade: band.grade,
    remark: band.remark,
    is_fail: absent || obtained.lt(pass),
  };
}

// ---------- term ----------
export interface TermCalc {
  subjects: SubjectCalc[];
  is_complete: boolean;
  missing_subjects: { subject_id: string; subject_name?: string }[];
  /** Over entered (and absent) subjects; when incomplete these are partial and informational only. */
  total_obtained: string;
  total_max: string;
  /** null when incomplete or no subjects */
  percentage: string | null;
  grade: string | null;
  remark: string | null;
  /** null when incomplete */
  is_pass: boolean | null;
}

export function calculateTerm(subjects: SubjectInput[], bands: ParsedBand[]): TermCalc {
  const calcs = subjects.map((s) => calculateSubject(s, bands));
  const missing = calcs.filter((c) => c.status === 'missing').map((c) => ({ subject_id: c.subject_id, subject_name: c.subject_name }));
  const counted = calcs.filter((c) => c.status !== 'missing');
  const totalObtained = counted.reduce((a, c) => a.plus(c.obtained_marks!), new D(0));
  const totalMaxAll = calcs.reduce((a, c) => a.plus(c.max_marks), new D(0));
  const totalMaxCounted = counted.reduce((a, c) => a.plus(c.max_marks), new D(0));
  const complete = calcs.length > 0 && missing.length === 0;
  const out: TermCalc = {
    subjects: calcs,
    is_complete: complete,
    missing_subjects: missing,
    total_obtained: f2(totalObtained),
    total_max: f2(complete ? totalMaxAll : totalMaxCounted),
    percentage: null, grade: null, remark: null, is_pass: null,
  };
  if (!complete) return out;
  const pct = percentOf(totalObtained, totalMaxAll);
  const band = findBand(bands, pct);
  out.percentage = pct.toFixed(2);
  out.grade = band.grade;
  out.remark = band.remark;
  out.is_pass = calcs.every((c) => c.is_fail === false);
  return out;
}

// ---------- cumulative (Term 3) ----------
export type TermWeights = { 1: unknown; 2: unknown; 3: unknown };

export interface WeightIssue { message: string }
/** Weights must be three non-negative numbers (2 decimals) summing to exactly 100. */
export function validateWeights(w: Partial<Record<1 | 2 | 3, unknown>>): WeightIssue[] {
  const out: WeightIssue[] = [];
  let sum = new D(0);
  for (const n of [1, 2, 3] as const) {
    const v = w[n];
    if (v === undefined || v === null) { out.push({ message: `weight for term ${n} is missing` }); continue; }
    const s = String(v);
    if (!/^\d+(\.\d{1,2})?$/.test(s)) { out.push({ message: `weight for term ${n} must be a non-negative number` }); continue; }
    sum = sum.plus(s);
  }
  if (out.length === 0 && !sum.eq(100)) out.push({ message: `weights must sum to 100 (got ${sum.toFixed(2)})` });
  return out;
}

export interface CumulativeCalc {
  method: 'sum' | 'weighted';
  t1_obtained: string | null;
  t2_obtained: string | null;
  t3_obtained: string | null;
  /** sum: Σ obtained. weighted: weighted score out of 100 (equals cumulative_percentage). null if incomplete */
  cumulative_obtained: string | null;
  /** sum: Σ max. weighted: "100.00". */
  cumulative_max: string | null;
  cumulative_percentage: string | null;
  cumulative_grade: string | null;
  is_complete: boolean;
  /** term numbers whose result is missing or incomplete */
  incomplete_terms: number[];
}

/** terms: results of Term 1, 2, 3 in that order; null when the term has no result data at all. */
export function calculateCumulative(terms: [TermCalc | null, TermCalc | null, TermCalc | null], bands: ParsedBand[], weights?: TermWeights | null): CumulativeCalc {
  const incomplete = terms.flatMap((t, i) => (t && t.is_complete ? [] : [i + 1]));
  const obt = (i: number) => (terms[i] ? terms[i]!.total_obtained : null);
  const out: CumulativeCalc = {
    method: weights ? 'weighted' : 'sum',
    t1_obtained: obt(0), t2_obtained: obt(1), t3_obtained: obt(2),
    cumulative_obtained: null, cumulative_max: null, cumulative_percentage: null, cumulative_grade: null,
    is_complete: incomplete.length === 0, incomplete_terms: incomplete,
  };
  if (incomplete.length > 0) return out;
  const ts = terms as [TermCalc, TermCalc, TermCalc];
  let pct: Dec;
  if (weights) {
    const issues = validateWeights(weights);
    if (issues.length) throw new Error(`Invalid term weights: ${issues[0].message}`);
    // Σ weight_n * (obtained_n / max_n), exact until the single final rounding.
    const ratio = ts.reduce((a, t, i) => a.plus(dec(weights[(i + 1) as 1 | 2 | 3]).mul(dec(t.total_obtained)).div(dec(t.total_max))), new D(0));
    pct = r2(ratio);
    out.cumulative_obtained = pct.toFixed(2);
    out.cumulative_max = '100.00';
  } else {
    const o = ts.reduce((a, t) => a.plus(t.total_obtained), new D(0));
    const m = ts.reduce((a, t) => a.plus(t.total_max), new D(0));
    pct = percentOf(o, m);
    out.cumulative_obtained = f2(o);
    out.cumulative_max = f2(m);
  }
  out.cumulative_percentage = pct.toFixed(2);
  out.cumulative_grade = findBand(bands, pct).grade;
  return out;
}

// ---------- ranking ----------
export interface RankInput { id: string; /** null = not rankable (incomplete) */ score: unknown | null }

/** Competition ranking: equal scores share a rank and the next rank skips (1,2,2,4). null score = null rank. */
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

// ---------- snapshot payload ----------
export interface SnapshotInput {
  student: { id: string; admission_no: string; full_name: string; roll_no?: string | null };
  session_id: string;
  term: { id: string; number: number; name?: string };
  class_name?: string;
  section_name?: string;
  result: TermCalc;
  cumulative?: CumulativeCalc | null;
  grading_scale: { id: string; name: string; bands: { grade: string; min_percent: unknown; max_percent: unknown; remark?: string | null; is_fail?: boolean }[] };
  generated_at: string;
}

/**
 * Payload for result_snapshots (written by the send task). Contains only this student's data.
 * Class rank is deliberately excluded (section 11 rule 4: rank is not sent to parents).
 * Throws if the result is incomplete: an incomplete result must not be sent.
 */
export function buildSnapshotPayload(i: SnapshotInput): { grading_scale_id: string; session_id: string; term_id: string; student_id: string; payload: Record<string, unknown> } {
  if (!i.result.is_complete) throw new Error('Cannot build a snapshot for an incomplete result');
  if (i.term.number === 3 && !(i.cumulative && i.cumulative.is_complete)) throw new Error('Cannot build a Term 3 snapshot without a complete cumulative result');
  return {
    student_id: i.student.id, session_id: i.session_id, term_id: i.term.id, grading_scale_id: i.grading_scale.id,
    payload: {
      schema_version: 1,
      generated_at: i.generated_at,
      student: i.student,
      term: i.term,
      class_name: i.class_name ?? null,
      section_name: i.section_name ?? null,
      subjects: i.result.subjects.map(({ status: _s, ...rest }) => rest),
      total_obtained: i.result.total_obtained,
      total_max: i.result.total_max,
      percentage: i.result.percentage,
      grade: i.result.grade,
      remark: i.result.remark,
      is_pass: i.result.is_pass,
      cumulative: i.term.number === 3 ? i.cumulative : undefined,
      grading_scale: { id: i.grading_scale.id, name: i.grading_scale.name, bands: i.grading_scale.bands.map((b) => ({ grade: b.grade, min_percent: f2(dec(b.min_percent)), max_percent: f2(dec(b.max_percent)), remark: b.remark ?? null, is_fail: !!b.is_fail })) },
    },
  };
}
