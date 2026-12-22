import { spawnSync } from 'child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { parseBands, validateBands, validateFailBands } from '../grading/bands';
import { PASS_MARKS, PassMark, PRESETS } from '../grading/presets';
import { calculateCumulative, calculateSubject, calculateTerm, CalcScheme, rankStudents, SubjectInput } from './results.calc';

const scheme = (pm: PassMark): CalcScheme => ({ passMark: pm, bands: parseBands(PRESETS[pm]) });
const S33 = scheme(33);
const sub = (id: string, max: string, obtained: string | null, absent = false): SubjectInput => ({ subject_id: id, subject_name: id, max, obtained, is_absent: absent });

describe('presets', () => {
  it.each(PASS_MARKS)('preset %i is a valid scale and its fail band ends just below the pass mark', (pm) => {
    expect(validateBands(PRESETS[pm])).toEqual([]);
    expect(validateFailBands(PRESETS[pm], pm)).toEqual([]);
    const fail = PRESETS[pm].filter((b) => b.is_fail);
    expect(fail).toHaveLength(1);
    expect(String(fail[0].max_pct)).toBe(pm === 33 ? '32.99' : pm === 40 ? '39.99' : '49.99');
  });
  it('rejects a fail band that does not end just below the pass mark, and gaps and overlaps', () => {
    const bad = PRESETS[33].map((b) => (b.grade === 'F' ? { ...b, max_pct: '30.00' } : b));
    expect(validateBands(bad).map((i) => i.code)).toContain('gap');
    const straddle = PRESETS[33].map((b) => (b.grade === 'E' ? { ...b, min_pct: '30.00' } : b.grade === 'F' ? { ...b, max_pct: '29.99' } : b));
    expect(validateBands(straddle)).toEqual([]);
    expect(validateFailBands(straddle, 33).map((i) => i.code)).toContain('fail_band');
    expect(validateFailBands(PRESETS[33].map((b) => (b.grade === 'F' ? { ...b, is_fail: false } : b)), 33)).not.toEqual([]);
    expect(validateBands(PRESETS[33].map((b) => (b.grade === 'A' ? { ...b, max_pct: '80.00' } : b))).map((i) => i.code)).toContain('overlap');
  });
});

describe('subject calculation', () => {
  it('computes percentage half up, grade and pass', () => {
    expect(calculateSubject(sub('M', '200', '66.75'), S33)).toMatchObject({ percentage: '33.38', grade: 'E', passed: true, display: '66.75' });
    expect(calculateSubject(sub('M', '100', '32.99'), S33)).toMatchObject({ percentage: '32.99', grade: 'F', passed: false });
    expect(calculateSubject(sub('M', '100', '33'), S33)).toMatchObject({ percentage: '33.00', grade: 'E', passed: true });
    expect(calculateSubject(sub('M', '100', '80'), S33)).toMatchObject({ grade: 'A+' });
    expect(calculateSubject(sub('M', '100', '80'), scheme(40))).toMatchObject({ grade: 'A' });
  });
  it('absent is zero and a fail, shown as ABS', () => {
    expect(calculateSubject(sub('M', '50', null, true), S33)).toMatchObject({ status: 'absent', obtained: '0.00', percentage: '0.00', grade: 'F', passed: false, display: 'ABS', is_absent: true });
  });
  it('a missing mark is missing, never zero', () => {
    expect(calculateSubject(sub('M', '50', null), S33)).toMatchObject({ status: 'missing', obtained: null, passed: null, grade: null });
  });
  it('fails on exact marks even when the rounded percentage reaches the pass mark, and never shows a passing grade for it', () => {
    // 98.99 / 300 = 32.9967 -> 33.00 rounded, but below 99 marks
    expect(calculateSubject(sub('M', '300', '98.99'), S33)).toMatchObject({ percentage: '33.00', passed: false, grade: 'F' });
    expect(calculateSubject(sub('M', '300', '99'), S33)).toMatchObject({ percentage: '33.00', passed: true, grade: 'E' });
  });
  it('uses decimals, not floats (0.1 + 0.2 style sums)', () => {
    const t = calculateTerm([sub('A', '0.3', '0.1'), sub('B', '0.3', '0.2')], S33);
    expect(t.total_obtained).toBe('0.30'); expect(t.total_max).toBe('0.60'); expect(t.percentage).toBe('50.00');
    expect(calculateSubject(sub('M', '3', '1.1'), S33).percentage).toBe('36.67');
  });
});

describe('term calculation', () => {
  it('passes only when every subject passes; the overall grade is shown only for a pass', () => {
    const pass = calculateTerm([sub('E', '100', '90'), sub('M', '100', '80')], S33);
    expect(pass).toMatchObject({ complete: true, percentage: '85.00', outcome: 'PASS', overall_grade: 'A+', total_obtained: '170.00', total_max: '200.00' });
    const fail = calculateTerm([sub('E', '100', '95'), sub('M', '100', '20')], S33);
    expect(fail).toMatchObject({ percentage: '57.50', outcome: 'FAIL', overall_grade: null });
  });
  it('absent in one subject fails the term and counts as zero in the total', () => {
    const t = calculateTerm([sub('E', '100', '100'), sub('M', '100', null, true)], S33);
    expect(t).toMatchObject({ percentage: '50.00', outcome: 'FAIL', overall_grade: null, total_obtained: '100.00' });
    expect(t.subjects[1].display).toBe('ABS');
  });
  it('is incomplete when any subject has neither a mark nor ABS (no outcome, no percentage)', () => {
    const t = calculateTerm([sub('E', '100', '100'), sub('M', '100', null)], S33);
    expect(t).toMatchObject({ complete: false, percentage: null, outcome: null, overall_grade: null, missing_subjects: [{ subject_id: 'M', subject_name: 'M' }] });
    expect(calculateTerm([], S33).complete).toBe(false);
  });
});

describe('Term 3 cumulative, per subject', () => {
  const cs = (id: string, a: [string, string], b: [string, string], c: [string, string, boolean?]) => ({ subject_id: id, subject_name: id, terms: [sub(id, a[0], a[1]), sub(id, b[0], b[1]), sub(id, c[0], c[1], c[2])] as [SubjectInput, SubjectInput, SubjectInput] });
  it('(O1+O2+O3)/(T1+T2+T3) with its own percentage, grade and pass', () => {
    const c = calculateCumulative([cs('E', ['50', '40'], ['50', '45'], ['100', '90']), cs('M', ['50', '10'], ['50', '12'], ['100', '60'])], S33);
    expect(c.complete).toBe(true);
    expect(c.subjects[0]).toMatchObject({ max_total: '200.00', obtained_total: '175.00', percentage: '87.50', grade: 'A+', passed: true, term_max: ['50.00', '50.00', '100.00'], term_obtained: ['40.00', '45.00', '90.00'] });
    expect(c.subjects[1]).toMatchObject({ obtained_total: '82.00', percentage: '41.00', grade: 'D', passed: true });
    expect(c).toMatchObject({ percentage: '64.25', outcome: 'PASS' });
  });
  it('a subject can pass cumulatively although it failed in Term 3, and fail cumulatively although it passed in Term 3', () => {
    const c = calculateCumulative([cs('A', ['100', '90'], ['100', '90'], ['100', '10']), cs('B', ['100', '0'], ['100', '0'], ['100', '90'])], S33);
    expect(c.subjects[0]).toMatchObject({ percentage: '63.33', passed: true });
    expect(c.subjects[1]).toMatchObject({ percentage: '30.00', passed: false, grade: 'F' });
    expect(c.outcome).toBe('FAIL');
  });
  it('absent in a term counts as zero; a missing earlier term makes the cumulative incomplete', () => {
    const c = calculateCumulative([cs('A', ['100', '50'], ['100', '50'], ['100', '0', true])], S33);
    expect(c.subjects[0]).toMatchObject({ obtained_total: '100.00', percentage: '33.33', passed: true });
    const inc = calculateCumulative([{ subject_id: 'A', subject_name: 'A', terms: [sub('A', '100', null), sub('A', '100', '50'), sub('A', '100', '50')] }], S33);
    expect(inc).toMatchObject({ complete: false, percentage: null, outcome: null });
    expect(inc.subjects[0]).toMatchObject({ complete: false, percentage: null, passed: null });
  });
});

describe('ranking', () => {
  it('equal scores share a rank and the next rank skips; incomplete students are unranked', () => {
    const r = rankStudents([{ id: 'a', score: '90.00' }, { id: 'b', score: '85.50' }, { id: 'c', score: '85.50' }, { id: 'd', score: '70' }, { id: 'e', score: null }, { id: 'f', score: '85.5' }]);
    expect([r.get('a'), r.get('b'), r.get('c'), r.get('f'), r.get('d'), r.get('e')]).toEqual([1, 2, 2, 2, 5, null]);
  });
});

// ------------------------------------------------------------------------------------------------------------------------------
// Independent cross-check: the same cases through Python's decimal module (testing/crosscheck.py shares no code with the engine).
function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const MAXES = ['10', '20', '25', '30', '40', '50', '60', '75', '80', '100', '120', '150', '200', '300', '1000', '9999.99'];

interface PCase { pass_mark: PassMark; subjects: { max: string; obtained: string; absent: boolean }[]; earlier?: { max: string; obtained: string; absent: boolean }[][] }

function genSubject(r: () => number, max?: string) {
  const mx = max ?? MAXES[Math.floor(r() * MAXES.length)];
  const cents = Math.round(Number(mx) * 100);
  const pick = r();
  let c: number;
  if (pick < 0.12) c = Math.floor(r() * 3) === 0 ? 0 : cents; // extremes
  else if (pick < 0.45) { // around a pass boundary (33/40/50 percent) +-3 cents, the hardest rounding cases
    const pm = [33, 40, 50][Math.floor(r() * 3)];
    c = Math.max(0, Math.min(cents, Math.round((cents * pm) / 100) + Math.floor(r() * 7) - 3));
  } else if (pick < 0.6) { // around a band edge (50..90)
    const edge = [50, 60, 70, 80, 90][Math.floor(r() * 5)];
    c = Math.max(0, Math.min(cents, Math.round((cents * edge) / 100) + Math.floor(r() * 5) - 2));
  } else c = Math.floor(r() * (cents + 1));
  const absent = r() < 0.05;
  return { max: mx, obtained: (c / 100).toFixed(2), absent };
}

function genCases(n: number, seed: number): PCase[] {
  const r = rng(seed); const out: PCase[] = [];
  for (let i = 0; i < n; i++) {
    const pm = PASS_MARKS[Math.floor(r() * 3)];
    const k = 1 + Math.floor(r() * 8);
    const maxes = Array.from({ length: k }, () => MAXES[Math.floor(r() * MAXES.length)]);
    const c: PCase = { pass_mark: pm, subjects: maxes.map((m) => genSubject(r, m)) };
    if (i % 3 === 0) c.earlier = [1, 2].map(() => maxes.map((m) => genSubject(r, r() < 0.7 ? m : MAXES[Math.floor(r() * MAXES.length)])));
    out.push(c);
  }
  return out;
}

describe('cross-check against an independent Python Decimal implementation', () => {
  const N = 3000;
  const cases = genCases(N, 20261222);
  const rankings = Array.from({ length: 200 }, (_, i) => { const r = rng(i + 1); const size = 2 + Math.floor(r() * 30); return Array.from({ length: size }, () => (Math.floor(r() * 12) * 7.25 + 20).toFixed(2)); });
  let py: { cases: any[]; rankings: Record<string, number>[] };

  beforeAll(() => {
    const dir = mkdtempSync(join(tmpdir(), 'bd2-xcheck-'));
    writeFileSync(join(dir, 'in.json'), JSON.stringify({ cases, rankings }));
    const run = spawnSync('python3', ['-I', join(__dirname, 'testing', 'crosscheck.py'), join(dir, 'in.json'), join(dir, 'out.json')], { encoding: 'utf8' });
    if (run.status !== 0) throw new Error(`python failed: ${run.stderr}`);
    py = JSON.parse(readFileSync(join(dir, 'out.json'), 'utf8'));
  });

  it(`matches on ${N} random term results (subjects, totals, percentage, outcome, overall grade)`, () => {
    expect(py.cases).toHaveLength(N);
    let subjectsChecked = 0;
    cases.forEach((c, i) => {
      const t = calculateTerm(c.subjects.map((s, j) => sub(`s${j}`, s.max, s.absent ? null : s.obtained, s.absent)), scheme(c.pass_mark));
      const e = py.cases[i];
      try {
        expect({ total_obtained: t.total_obtained, total_max: t.total_max, percentage: t.percentage, outcome: t.outcome, overall_grade: t.overall_grade }).toEqual({ total_obtained: e.total_obtained, total_max: e.total_max, percentage: e.percentage, outcome: e.outcome, overall_grade: e.overall_grade });
        expect(t.subjects.map((s) => ({ obtained: s.obtained, percentage: s.percentage, grade: s.grade, passed: s.passed, display: s.display }))).toEqual(e.subjects);
      } catch (err) { throw new Error(`case ${i} ${JSON.stringify(c)}: ${(err as Error).message}`); }
      subjectsChecked += t.subjects.length;
    });
    expect(subjectsChecked).toBeGreaterThan(10000);
  });

  it('matches on the Term 3 per-subject cumulative columns (1000 cases)', () => {
    let n = 0;
    cases.forEach((c, i) => {
      if (!c.earlier) return;
      const mk = (list: PCase['subjects'], j: number) => sub(`s${j}`, list[j].max, list[j].absent ? null : list[j].obtained, list[j].absent);
      const cum = calculateCumulative(c.subjects.map((_, j) => ({ subject_id: `s${j}`, subject_name: `s${j}`, terms: [mk(c.earlier![0], j), mk(c.earlier![1], j), mk(c.subjects, j)] as [SubjectInput, SubjectInput, SubjectInput] })), scheme(c.pass_mark));
      const e = py.cases[i].term3;
      try {
        expect(cum.subjects.map((s) => ({ max_total: s.max_total, obtained_total: s.obtained_total, percentage: s.percentage, grade: s.grade, passed: s.passed }))).toEqual(e.subjects);
        expect({ percentage: cum.percentage, outcome: cum.outcome }).toEqual({ percentage: e.percentage, outcome: e.outcome });
      } catch (err) { throw new Error(`case ${i} ${JSON.stringify(c)}: ${(err as Error).message}`); }
      n += 1;
    });
    expect(n).toBeGreaterThanOrEqual(1000);
  });

  it('matches on 200 random rankings with ties', () => {
    rankings.forEach((scores, i) => {
      const got = rankStudents(scores.map((s, k) => ({ id: String(k), score: s })));
      expect(Object.fromEntries(got)).toEqual(py.rankings[i]);
    });
  });
});
