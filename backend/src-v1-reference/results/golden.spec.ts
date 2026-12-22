/**
 * Golden fixtures for the results calculator. Every expected value is a literal worked out by hand
 * (the working is in the comment) so a teacher can check it with a pocket calculator.
 *
 * Scale used (inclusive both ends, same as the seeded default):
 *   A+ 90-100 | A 80-89.99 | B 70-79.99 | C 60-69.99 | D 50-59.99 | E 33-49.99 | F 0-32.99 (fail band)
 */
import { parseBands } from '../grading/bands';
import { calculateCumulative, calculateSubject, calculateTerm, rankStudents, buildSnapshotPayload, validateWeights, SubjectInput } from './results.calc';

const bands = parseBands([
  { grade: 'A+', min_percent: '90', max_percent: '100', remark: 'Outstanding' },
  { grade: 'A', min_percent: '80', max_percent: '89.99', remark: 'Excellent' },
  { grade: 'B', min_percent: '70', max_percent: '79.99', remark: 'Very good' },
  { grade: 'C', min_percent: '60', max_percent: '69.99', remark: 'Good' },
  { grade: 'D', min_percent: '50', max_percent: '59.99', remark: 'Satisfactory' },
  { grade: 'E', min_percent: '33', max_percent: '49.99', remark: 'Needs work' },
  { grade: 'F', min_percent: '0', max_percent: '32.99', remark: 'Fail', is_fail: true },
]);

const sub = (id: string, max: string, pass: string, obtained: string | null, absent = false): SubjectInput =>
  ({ subject_id: id, subject_name: id, max_marks: max, pass_marks: pass, obtained_marks: obtained, is_absent: absent });
/** one-subject term with obtained/max (pass mark = 33% is irrelevant to these cumulative cases) */
const one = (max: string, obtained: string) => calculateTerm([sub('S', max, '0', obtained)], bands);

describe('golden: subject', () => {
  // [label, max, pass, obtained, expected pct, grade, is_fail]
  const cases: [string, string, string, string, string, string, boolean][] = [
    ['exactly on A+ edge', '100', '33', '90', '90.00', 'A+', false], // 90/100*100 = 90.00 -> top band starts at 90
    ['just below A+ edge', '100', '33', '89.99', '89.99', 'A', false], // 89.99/100*100 = 89.99
    ['exactly on A edge', '100', '33', '80', '80.00', 'A', false], // 80.00
    ['just below A edge', '100', '33', '79.99', '79.99', 'B', false], // 79.99
    ['pass mark exactly met', '100', '33', '33', '33.00', 'E', false], // 33 is not below pass 33 -> pass; 33.00 is E
    ['one hundredth below pass mark', '100', '33', '32.99', '32.99', 'F', true], // 32.99 < 33 -> fail; band F
    ['pass mark lower than the F band edge', '100', '32.99', '32.99', '32.99', 'F', false], // subject pass is decided by pass_marks only: 32.99 is not below 32.99
    ['half-up: 33.335 rounds to 33.34', '200', '66', '66.67', '33.34', 'E', false], // 66.67/200 = 0.33335 -> 33.335 -> 33.34 (half-up); float math gives 33.33
    ['half-up: 12.625 rounds to 12.63', '8', '2.64', '1.01', '12.63', 'F', true], // 1.01/8 = 0.12625 -> 12.625 -> 12.63; 1.01 < 2.64 fail
    ['one third rounds down', '30', '10', '10', '33.33', 'E', false], // 10/30 = 33.3333.. -> 33.33; 10 is not below pass 10
    ['two thirds rounds up', '30', '10', '20', '66.67', 'C', false], // 20/30 = 66.6666.. -> 66.67
    ['full marks', '100', '33', '100', '100.00', 'A+', false], // 100/100
    ['entered zero is a mark, not ABS', '100', '33', '0', '0.00', 'F', true], // 0/100 = 0.00; 0 < 33 fail
    ['max 20', '20', '6.60', '18', '90.00', 'A+', false], // 18/20 = 0.9 -> 90.00 (edge of A+)
    ['max 50 pass 33% = 16.50 met', '50', '16.50', '16.5', '33.00', 'E', false], // 16.5/50 = 33.00; equals pass -> pass
    ['max 50 just below pass 16.50', '50', '16.50', '16.49', '32.98', 'F', true], // 16.49/50 = 0.3298 -> 32.98; < 16.50 fail
    ['max 10', '10', '3.30', '9', '90.00', 'A+', false], // 9/10 = 90.00
    ['fractional max 0.5', '0.5', '0.17', '0.45', '90.00', 'A+', false], // 0.45/0.5 = 0.9 -> 90.00
  ];
  test.each(cases)('%s', (_l, max, pass, obt, pct, grade, fail) => {
    const r = calculateSubject(sub('S', max, pass, obt), bands);
    expect(r.status).toBe('entered');
    expect(r.percentage).toBe(pct);
    expect(r.grade).toBe(grade);
    expect(r.is_fail).toBe(fail);
  });

  test('absent: counts as 0, shows ABS, is Fail', () => {
    // absent -> obtained 0.00; 0/100 = 0.00 -> band F; fail regardless of band
    const r = calculateSubject(sub('S', '100', '33', null, true), bands);
    expect(r).toMatchObject({ status: 'absent', obtained_marks: '0.00', display: 'ABS', percentage: '0.00', grade: 'F', is_fail: true, is_absent: true });
  });

  test('absent wins over a stale obtained value', () => {
    // flag says absent, so the 50 is ignored: 0.00 not 50.00
    const r = calculateSubject(sub('S', '100', '33', '50', true), bands);
    expect(r).toMatchObject({ obtained_marks: '0.00', display: 'ABS', is_fail: true });
  });

  test('absent is Fail even when the scale has no failing band for 0', () => {
    const lenient = parseBands([{ grade: 'X', min_percent: '0', max_percent: '100' }]);
    expect(calculateSubject(sub('S', '100', '0', null, true), lenient).is_fail).toBe(true); // absent rule, not band rule
  });

  test('missing (not entered) is not 0: no percentage, no grade, no verdict', () => {
    const r = calculateSubject(sub('S', '100', '33', null), bands);
    expect(r).toMatchObject({ status: 'missing', obtained_marks: null, percentage: null, grade: null, is_fail: null, display: null });
  });
});

describe('golden: term', () => {
  test('three subjects with different max marks', () => {
    // Eng 70/100 (70.00 B), Math 45/50 (90.00 A+), Sci 28/30 (93.33 A+)
    // total 70+45+28 = 143, max 100+50+30 = 180, 143/180 = 0.79444 -> 79.44 -> B
    const t = calculateTerm([sub('Eng', '100', '33', '70'), sub('Math', '50', '16.5', '45'), sub('Sci', '30', '10', '28')], bands);
    expect(t.subjects.map((s) => s.percentage)).toEqual(['70.00', '90.00', '93.33']);
    expect(t).toMatchObject({ total_obtained: '143.00', total_max: '180.00', percentage: '79.44', grade: 'B', is_pass: true, is_complete: true, missing_subjects: [] });
  });

  test('one failed subject fails the term even with a high overall percentage', () => {
    // Eng 100/100, Math 10/100 (pass 33 -> fail); total 110/200 = 55.00 -> D, but is_pass false
    const t = calculateTerm([sub('Eng', '100', '33', '100'), sub('Math', '100', '33', '10')], bands);
    expect(t).toMatchObject({ total_obtained: '110.00', percentage: '55.00', grade: 'D', is_pass: false });
  });

  test('absent subject adds 0 to the total and fails the term', () => {
    // Eng 60/100, Math ABS/100 -> total 60+0 = 60, max 200 -> 30.00 -> F
    const t = calculateTerm([sub('Eng', '100', '33', '60'), sub('Math', '100', '33', null, true)], bands);
    expect(t).toMatchObject({ total_obtained: '60.00', total_max: '200.00', percentage: '30.00', grade: 'F', is_pass: false, is_complete: true });
    expect(t.subjects[1].display).toBe('ABS');
  });

  test('missing mark makes the result incomplete and lists the subject', () => {
    // Eng 80/100 entered, Math not entered: no overall percentage/grade/pass; partial total 80/100 is informational
    const t = calculateTerm([sub('Eng', '100', '33', '80'), sub('Math', '100', '33', null)], bands);
    expect(t.is_complete).toBe(false);
    expect(t.missing_subjects).toEqual([{ subject_id: 'Math', subject_name: 'Math' }]);
    expect(t).toMatchObject({ total_obtained: '80.00', total_max: '100.00', percentage: null, grade: null, is_pass: null });
  });

  test('a term with no configured subjects is incomplete', () => {
    expect(calculateTerm([], bands)).toMatchObject({ is_complete: false, percentage: null, is_pass: null });
  });

  test('overall rounding can cross a band edge (half-up)', () => {
    // 89.99 + 90 = 179.99 over 200 -> 0.89995 -> 89.995 -> 90.00 half-up -> A+ (subject grades are A and A+)
    const t = calculateTerm([sub('A', '100', '33', '89.99'), sub('B', '100', '33', '90')], bands);
    expect(t).toMatchObject({ total_obtained: '179.99', percentage: '90.00', grade: 'A+' });
    expect(t.subjects[0].grade).toBe('A');
  });

  test('0.1 + 0.2 is exactly 0.30 (floats would give 0.30000000000000004)', () => {
    // 0.1 + 0.2 = 0.30 over 1+1 = 2.00 -> 0.30/2 = 15.00 -> F
    const t = calculateTerm([sub('A', '1', '0.33', '0.1'), sub('B', '1', '0.33', '0.2')], bands);
    expect(t).toMatchObject({ total_obtained: '0.30', total_max: '2.00', percentage: '15.00', grade: 'F' });
  });

  test('many small decimals add exactly', () => {
    // 10 x 0.1 = 1.00 exactly (float sum is 0.9999999999999999); max 10 x 1 = 10 -> 10.00
    const subs = Array.from({ length: 10 }, (_, i) => sub('S' + i, '1', '0.33', '0.1'));
    expect(calculateTerm(subs, bands)).toMatchObject({ total_obtained: '1.00', total_max: '10.00', percentage: '10.00' });
  });

  test('bands are configurable data: same marks, different scale, different grade', () => {
    // 75/100 = 75.00. Default scale -> B. Custom 2-band scale (0-49.99 Fail, 50-100 Pass) -> Pass
    const custom = parseBands([{ grade: 'Fail', min_percent: '0', max_percent: '49.99', is_fail: true }, { grade: 'Pass', min_percent: '50', max_percent: '100' }]);
    expect(calculateTerm([sub('A', '100', '33', '75')], bands).grade).toBe('B');
    expect(calculateTerm([sub('A', '100', '33', '75')], custom).grade).toBe('Pass');
  });
});

describe('golden: Term 3 cumulative', () => {
  test('unweighted, equal max: simple sum', () => {
    // T1 80/100, T2 70/100, T3 90/100 -> 240/300 = 80.00 -> A
    const c = calculateCumulative([one('100', '80'), one('100', '70'), one('100', '90')], bands);
    expect(c).toMatchObject({ method: 'sum', t1_obtained: '80.00', t2_obtained: '70.00', t3_obtained: '90.00', cumulative_obtained: '240.00', cumulative_max: '300.00', cumulative_percentage: '80.00', cumulative_grade: 'A', is_complete: true });
  });

  test('unweighted, different max per term: sum of marks, not average of percentages', () => {
    // T1 40/50, T2 55/100, T3 60/100 -> 155/250 = 62.00 -> C (average of percentages would be (80+55+60)/3 = 65.00)
    const c = calculateCumulative([one('50', '40'), one('100', '55'), one('100', '60')], bands);
    expect(c).toMatchObject({ cumulative_obtained: '155.00', cumulative_max: '250.00', cumulative_percentage: '62.00', cumulative_grade: 'C' });
  });

  test('weighted 20/30/50', () => {
    // 80% x 0.20 = 16; 70% x 0.30 = 21; 90% x 0.50 = 45; total 82.00 -> A. Reported out of 100.
    const c = calculateCumulative([one('100', '80'), one('100', '70'), one('100', '90')], bands, { 1: '20', 2: '30', 3: '50' });
    expect(c).toMatchObject({ method: 'weighted', cumulative_obtained: '82.00', cumulative_max: '100.00', cumulative_percentage: '82.00', cumulative_grade: 'A' });
  });

  test('weighted with different max per term uses each term percentage', () => {
    // T1 40/50 = 80%, T2 55/100 = 55%, T3 18/20 = 90%; weights 25/25/50
    // 80 x .25 = 20; 55 x .25 = 13.75; 90 x .5 = 45; total 78.75 -> B
    const ts: [any, any, any] = [one('50', '40'), one('100', '55'), one('20', '18')];
    expect(calculateCumulative(ts, bands, { 1: '25', 2: '25', 3: '50' })).toMatchObject({ cumulative_percentage: '78.75', cumulative_grade: 'B' });
    // same marks unweighted: (40+55+18)/(50+100+20) = 113/170 = 66.47 -> C
    expect(calculateCumulative(ts, bands)).toMatchObject({ cumulative_percentage: '66.47', cumulative_grade: 'C' });
  });

  test('weighted result is rounded half-up once, at the end', () => {
    // weights 12.5/12.5/75; T1 0.01/1 = 1% -> 1 x 12.5/100 = 0.125 -> 0.13 (half-up); T2, T3 zero
    const c = calculateCumulative([one('1', '0.01'), one('1', '0'), one('1', '0')], bands, { 1: '12.5', 2: '12.5', 3: '75' });
    expect(c.cumulative_percentage).toBe('0.13');
  });

  test('weights can use the exact term ratio, not the rounded term percentage', () => {
    // each term 1/3 (33.3333%); weights 30/30/40 -> 100 x 1/3 = 33.3333 -> 33.33 -> E
    const c = calculateCumulative([one('3', '1'), one('3', '1'), one('3', '1')], bands, { 1: '30', 2: '30', 3: '40' });
    expect(c).toMatchObject({ cumulative_percentage: '33.33', cumulative_grade: 'E' });
  });

  test('absent in an earlier term still counts as 0 in the cumulative', () => {
    // T1 absent (0/100), T2 60/100, T3 90/100 -> 150/300 = 50.00 -> D
    const t1 = calculateTerm([sub('S', '100', '33', null, true)], bands);
    const c = calculateCumulative([t1, one('100', '60'), one('100', '90')], bands);
    expect(c).toMatchObject({ t1_obtained: '0.00', cumulative_obtained: '150.00', cumulative_percentage: '50.00', cumulative_grade: 'D' });
  });

  test('an incomplete earlier term makes the cumulative incomplete and names the term', () => {
    const t2 = calculateTerm([sub('S', '100', '33', null)], bands); // T2 mark not entered
    const c = calculateCumulative([one('100', '80'), t2, one('100', '90')], bands);
    expect(c).toMatchObject({ is_complete: false, incomplete_terms: [2], cumulative_obtained: null, cumulative_percentage: null, cumulative_grade: null, t1_obtained: '80.00', t3_obtained: '90.00' });
  });

  test('a term with no data at all (null) is incomplete', () => {
    const c = calculateCumulative([null, one('100', '80'), one('100', '90')], bands);
    expect(c).toMatchObject({ is_complete: false, incomplete_terms: [1], t1_obtained: null });
  });

  test('weights must sum to exactly 100', () => {
    expect(validateWeights({ 1: '30', 2: '30', 3: '40' })).toEqual([]); // 30+30+40 = 100
    expect(validateWeights({ 1: '33.33', 2: '33.33', 3: '33.33' })[0].message).toMatch(/99\.99/); // 99.99
    expect(validateWeights({ 1: '0.1', 2: '0.2', 3: '99.7' })).toEqual([]); // 0.1+0.2+99.7 = 100.0 exactly in decimal
    expect(validateWeights({ 1: '50', 2: '50' })[0].message).toMatch(/term 3/);
    expect(() => calculateCumulative([one('1', '1'), one('1', '1'), one('1', '1')], bands, { 1: '50', 2: '50', 3: '10' })).toThrow(/sum to 100/);
  });
});

describe('golden: ranking', () => {
  const r = (scores: (string | null)[]) => { const m = rankStudents(scores.map((s, i) => ({ id: 's' + i, score: s }))); return scores.map((_, i) => m.get('s' + i)); };

  test('distinct scores', () => expect(r(['90', '80', '70'])).toEqual([1, 2, 3])); // 90 > 80 > 70
  test('order of input does not matter', () => expect(r(['70', '90', '80'])).toEqual([3, 1, 2]));
  test('tie shares a rank and next rank skips', () => expect(r(['90', '85', '85', '70'])).toEqual([1, 2, 2, 4])); // 85,85 both 2; next is 4
  test('tie at the top', () => expect(r(['95', '95', '90'])).toEqual([1, 1, 3]));
  test('three-way tie', () => expect(r(['90', '80', '80', '80', '70'])).toEqual([1, 2, 2, 2, 5]));
  test('everyone tied', () => expect(r(['75.5', '75.50', '75.500'])).toEqual([1, 1, 1])); // same decimal value
  test('null score (incomplete) is unranked and does not take a place', () => expect(r(['80', null, '70'])).toEqual([1, null, 2]));
  test('ties compare as decimals, not floats', () => {
    // 0.1 + 0.2 as exact decimal = 0.3, equals "0.30"
    expect(r(['0.30', '0.3', '0.31'])).toEqual([2, 2, 1]);
  });
});

describe('golden: snapshot payload', () => {
  const scale = { id: 'sc1', name: 'Default', bands: [{ grade: 'A', min_percent: '0', max_percent: '100', remark: null, is_fail: false }] };
  const base = { student: { id: 'st1', admission_no: 'A-1', full_name: 'Ayesha' }, session_id: 'se1', term: { id: 't1', number: 1, name: 'Term 1' }, grading_scale: scale, generated_at: '2026-12-22T00:00:00.000Z' };

  test('complete result builds a payload with scale and no rank', () => {
    const result = calculateTerm([sub('Eng', '100', '33', '70')], bands);
    const s = buildSnapshotPayload({ ...base, result });
    expect(s).toMatchObject({ student_id: 'st1', term_id: 't1', session_id: 'se1', grading_scale_id: 'sc1' });
    expect(s.payload).toMatchObject({ total_obtained: '70.00', percentage: '70.00', grade: 'B', is_pass: true, schema_version: 1 });
    expect(s.payload).not.toHaveProperty('rank');
    expect((s.payload as any).grading_scale.bands[0].max_percent).toBe('100.00');
  });

  test('incomplete result is refused', () => {
    expect(() => buildSnapshotPayload({ ...base, result: calculateTerm([sub('Eng', '100', '33', null)], bands) })).toThrow(/incomplete/);
  });

  test('Term 3 needs a complete cumulative', () => {
    const result = one('100', '90');
    const t3 = { ...base, term: { id: 't3', number: 3, name: 'Term 3' }, result };
    expect(() => buildSnapshotPayload(t3)).toThrow(/cumulative/);
    const cumulative = calculateCumulative([one('100', '80'), one('100', '70'), result], bands);
    expect((buildSnapshotPayload({ ...t3, cumulative }).payload as any).cumulative.cumulative_percentage).toBe('80.00');
  });
});
