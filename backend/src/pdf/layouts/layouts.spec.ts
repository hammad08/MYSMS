import { ApiError } from '../../common/errors/api-error';
import type { FinalResult } from '../../results/results.service';
import { Canvas, measuringFonts } from '../canvas';
import { longDate, plainMarks } from '../labels';
import type { PdfTextFonts } from '../text';
import { layoutClassSheet } from './class-sheet';
import { layoutDiary } from './diary';
import { layoutNotice } from './notice';
import { bandNote, gradeOf, layoutReportCard } from './report-card';

let fonts: PdfTextFonts;
beforeAll(async () => { fonts = await measuringFonts(); });

const bands = [['A+', '80.00', '100.00'], ['A', '70.00', '79.99'], ['B', '33.00', '69.99'], ['F', '0.00', '32.99']].map(([grade, min_pct, max_pct]) => ({ grade, min_pct, max_pct, is_fail: grade === 'F' }));
const subject = (name: string, obtained: string | null, over: object = {}) => ({ subject: name, max: '100.00', obtained, is_absent: false, percentage: obtained, grade: 'A', passed: true, display: obtained, ...over });
const cum = (name: string, over: object = {}) => ({ subject: name, max_total: '200.00', obtained_total: '150.50', percentage: '75.25', grade: 'A', passed: true, term_max: ['50.00', '50.00', '100.00'], term_obtained: ['40.00', '40.50', '70.00'], term_absent: [false, false, false], ...over });
const result = (over: Partial<FinalResult> = {}): FinalResult => ({
  student: { id: 's1', admission_no: '2026-0101', name: 'Ayesha Khan', class_name: '5', section_name: 'A', section_id: 'x', roll_no: 1, whatsapp_opt_in: true, whatsapp_number_masked: '****4567' },
  term_no: 1, session_name: '2026-27', publication: { status: 'draft', version: 1, published_at: null, published_by: null, scheme_id: null },
  subjects: [subject('English', '70.00'), subject('Urdu', '78.50')], total_max: '200.00', total_obtained: '148.50', percentage: '74.25', outcome: 'PASS', overall_grade: 'A', rank: 2,
  cumulative: null, cumulative_percentage: null, cumulative_outcome: null, complete: true, missing_subjects: [],
  scheme: { id: 'g', pass_mark: 33, bands }, class_id: 'c', enrollment_id: 'e', ...over,
}) as FinalResult;
const term3 = (over: Partial<FinalResult> = {}) => result({ term_no: 3, cumulative: [cum('English'), cum('Urdu')], cumulative_percentage: '75.25', cumulative_outcome: 'PASS', ...over });
const texts = (c: Canvas) => c.pages.flat().flatMap((o) => (o.k === 'text' ? [o.text] : []));
const card = (r: FinalResult, lang: 'en' | 'ur' = 'en') => layoutReportCard(fonts, { school: 'Al-Noor', fatherName: 'Imran Khan', lang, result: r });
const code = (fn: () => unknown) => { try { fn(); } catch (e) { return (e as ApiError).code; } return 'no error'; };
const insidePage = (c: Canvas) => c.pages.flat().forEach((o) => {
  const w = o.k === 'text' ? fonts.width(o.text, o.size, o.bold) : o.w;
  expect(o.x).toBeGreaterThanOrEqual(c.margin - 0.1); expect(o.x + w).toBeLessThanOrEqual(c.page.w - c.margin + 0.1);
  expect(o.y).toBeLessThanOrEqual(c.page.h - c.margin + 10);
});

describe('report card', () => {
  it('prints the school, the child, every mark and the verdict on one page', () => {
    const c = card(result());
    expect(c.pages).toHaveLength(1);
    expect(texts(c)).toEqual(expect.arrayContaining(['Al-Noor', 'Report card', 'Term 1', 'Ayesha Khan', 'Imran Khan', '5, Section A', '2026-0101', '2026-27', 'English', '70', '78.5', '78.50%', '200', '148.5', '74.25%', 'PASS', 'Grade A', 'Class teacher', 'Principal']));
    expect(texts(c).join(' ')).not.toContain('4567'); // no phone number, not even masked
    insidePage(c);
  });
  it('shows ABS and FAIL, and no overall grade on a fail', () => {
    const t = texts(card(result({ subjects: [subject('English', '0.00', { is_absent: true, percentage: '0.00', grade: 'F', passed: false }), subject('Urdu', '90.00')], outcome: 'FAIL', overall_grade: null })));
    expect(t.filter((x) => x === 'FAIL')).toHaveLength(2); // total row and result strip
    expect(t).toContain('ABS');
    expect(t.some((x) => x.startsWith('Grade '))).toBe(false);
    expect(t.join(' ')).toContain('ABS means absent and counts as 0.');
  });
  it('Term 3 adds the three-term table and the verdict of all three terms', () => {
    const c = card(term3({ outcome: 'FAIL', overall_grade: null }));
    expect(texts(c)).toEqual(expect.arrayContaining(['All three terms', 'Term 2', '40.5', '150.5', '75.25%', '400', '301', '81', '140', 'PASS', 'Grade A']));
    expect(texts(c).filter((x) => x === 'FAIL')).toHaveLength(1); // Term 3's own total row
    insidePage(c);
  });
  it('is mirrored in Urdu', () => {
    const c = card(result(), 'ur');
    expect(texts(c)).toEqual(expect.arrayContaining(['رزلٹ کارڈ', 'پہلی ٹرم', 'پاس', 'Ayesha Khan']));
    const x = (t: string) => c.pages[0].find((o) => o.k === 'text' && o.text === t)!.x;
    expect(x('English')).toBeGreaterThan(x('70'));
    insidePage(c);
  });
  it('keeps ten subjects on one page and runs over tidily with twenty', () => {
    const many = (n: number) => { const s = Array.from({ length: n }, (_, i) => `Subject ${i}`); return term3({ subjects: s.map((x) => subject(x, '70.00')), cumulative: s.map((x) => cum(x)) }); };
    expect(card(many(10)).pages).toHaveLength(1);
    const long = card(many(20));
    expect(long.pages.length).toBeGreaterThan(1);
    expect(texts(long)).toContain(`Page 1 of ${long.pages.length}`);
    insidePage(long);
  });
  it('refuses an incomplete result even if the caller claims it is final', () => {
    const cases = [{ complete: false }, { percentage: null }, { outcome: null }, { subjects: [] }, { subjects: [subject('English', null)] }, { term_no: 3 },
      { term_no: 3, cumulative: [cum('English', { term_obtained: ['40.00', null, '70.00'] })], cumulative_percentage: '75.25', cumulative_outcome: 'PASS' }];
    for (const over of cases) expect(code(() => card(result(over as unknown as Partial<FinalResult>)))).toBe('incomplete_results');
  });
  it('writes the grade bands in words and reads the three-term grade from them', () => {
    expect(bandNote(bands)).toBe('A+ 80 and above, A 70 to 79, B 33 to 69, F below 33.');
    expect(gradeOf('79.99', 'PASS', bands)).toBe('A'); expect(gradeOf('80.00', 'PASS', bands)).toBe('A+'); expect(gradeOf('90.00', 'FAIL', bands)).toBeNull();
  });
});

describe('class sheet', () => {
  const sheet = (students: FinalResult[], term: 1 | 3 = 1) => layoutClassSheet(fonts, { school: 'Al-Noor', lang: 'en', className: '5', sectionName: 'A', session: '2026-27', term, students, cumulativeGrades: new Map([['s1', 'A']]) });
  it('lists every student with marks, total and result, and counts passes', () => {
    const fail = result({ outcome: 'FAIL', overall_grade: null });
    const c = sheet([result(), { ...fail, student: { ...fail.student, id: 's2', name: 'Bilal Raza', roll_no: 2 } }]);
    expect(texts(c)).toEqual(expect.arrayContaining(['1. Ayesha Khan', '2. Bilal Raza', '78.5', '148.5', 'A', 'FAIL', 'Class 5-A, Term 1, session 2026-27. Every subject is out of 100.', '1 passed, 1 failed. Marks below the pass mark are in bold.']));
    insidePage(c);
  });
  it('Term 3 adds the three-term columns', () => { expect(texts(sheet([term3()], 3))).toEqual(expect.arrayContaining(['301', '75.25%'])); });
  it('repeats the head on each page', () => {
    const c = sheet(Array.from({ length: 60 }, (_, i) => { const r = result(); return { ...r, student: { ...r.student, id: `s${i}`, roll_no: i + 1 } }; }));
    expect(c.pages.length).toBeGreaterThan(1);
    expect(texts(c).filter((t) => t === 'Name')).toHaveLength(c.pages.length);
    insidePage(c);
  });
  it('refuses while any student is incomplete, or with no students', () => {
    expect(code(() => sheet([result(), result({ complete: false, missing_subjects: ['Urdu'] } as unknown as Partial<FinalResult>)]))).toBe('incomplete_results');
    expect(code(() => sheet([]))).toBe('incomplete_results');
  });
});

describe('diary and notice', () => {
  it('prints homework, notes and deadlines', () => {
    const c = layoutDiary(fonts, { school: 'Al-Noor', lang: 'en', className: '5', sectionName: 'A', date: '2026-12-21', lines: [{ subject: 'Mathematics', homework: 'Exercise 4.2\nLearn the table', notes: 'Bring a ruler', deadline: '2026-12-23' }, { subject: 'Urdu', homework: 'سبق 7', deadline: '2027-01-04' }] });
    expect(texts(c)).toEqual(expect.arrayContaining(['Daily diary', 'Class 5-A, Monday, 21 December 2026', 'Exercise 4.2', 'Learn the table', 'Bring a ruler', 'Hand in Wednesday, 23 December', 'Hand in Monday, 4 January 2027']));
    insidePage(c);
  });
  it('keeps English homework under its subject in an Urdu diary', () => {
    const c = layoutDiary(fonts, { school: 'Al-Noor', lang: 'ur', className: '5', sectionName: 'A', date: '2026-12-21', lines: [{ subject: 'انگریزی', homework: 'Read page 12' }] });
    const op = c.pages.flat().find((o) => o.k === 'text' && o.text === 'Read page 12') as { x: number };
    expect(op.x + c.measure('Read page 12', 18)).toBeCloseTo(c.page.w - c.margin, 1);
  });
  it('a long notice runs over pages and loses no word', () => {
    const body = Array.from({ length: 1200 }, (_, i) => `w${i}`).join(' ');
    const c = layoutNotice(fonts, { school: 'Al-Noor', lang: 'en', date: '2026-12-22', title: 'Holidays', body });
    expect(c.pages.length).toBeGreaterThan(1);
    expect(texts(c).join(' ').match(/\bw\d+\b/g)).toHaveLength(1200);
    insidePage(c);
  });
});

it('formats dates and marks', () => {
  expect(longDate('2026-12-21', 'ur')).toBe('پیر، 21 دسمبر 2026');
  expect(() => longDate('2026-02-30', 'en')).toThrow();
  expect(['100.00', '44.50', '0.00', '100'].map(plainMarks)).toEqual(['100', '44.5', '0', '100']);
});
