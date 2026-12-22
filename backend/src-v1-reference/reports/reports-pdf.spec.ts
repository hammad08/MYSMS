import 'reflect-metadata';
import { execFileSync } from 'child_process';
import { mkdtempSync, writeFileSync, existsSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { PDFName, PDFDocument } from 'pdf-lib';
import { ReportsPdfService } from './reports-pdf.service';
import { ReportsPdfController } from './reports-pdf.controller';
import { LruPdfCache } from './reports-pdf.cache';
import { PdfFonts } from './reports-pdf.fonts';
import { sanitiseForPdf } from './reports-pdf.sanitise';
import { layoutStudentCard } from './reports-pdf.student';
import { layoutClassSheet } from './reports-pdf.class';
import type { DocModel } from './reports-pdf.model';
import { A4, PageBuilder } from './reports-pdf.model';
import { ResultsService } from '../results/results.service';
import { TeacherScopeService } from '../auth/teacher-scope.service';
import { ROLES_KEY } from '../auth/decorators';
import type { AuthUser } from '../auth/auth.types';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const SESSION = id(1), CLASS = id(2), SEC_A = id(3), SEC_B = id(4), T1 = id(11), T2 = id(12), T3 = id(13);
const admin: AuthUser = { id: id(90), role: 'admin', name: 'Admin' };
const teacher: AuthUser = { id: id(91), role: 'teacher', name: 'T' };
const scale = { id: id(8), session_id: SESSION, name: 'Default', is_active: true, bands: [
  { grade: 'A', min_percent: '50', max_percent: '100', remark: 'Good', is_fail: false },
  { grade: 'F', min_percent: '0', max_percent: '49.99', remark: 'Weak', is_fail: true },
] };
const TERMS: Record<string, any> = { [T1]: { id: T1, session_id: SESSION, number: 1, name: 'Term 1', session: { name: '2026-27' } }, [T2]: { id: T2, session_id: SESSION, number: 2, name: 'Term 2', session: { name: '2026-27' } }, [T3]: { id: T3, session_id: SESSION, number: 3, name: 'Term 3', session: { name: '2026-27' } } };

interface St { n: number; sec?: string; name?: string; /** subject index -> obtained | null (missing) | 'ABS' ; default 70 */ marks?: Record<number, string | null>; t1?: string; t2?: string }
interface Opts { students: St[]; subjects?: number; subjectNames?: string[]; assigned?: string[]; max?: number }

function setup(o: Opts) {
  const nSub = o.subjects ?? 3;
  const subs = Array.from({ length: nSub }, (_, i) => ({ id: id(200 + i), name: o.subjectNames?.[i] ?? `Subject ${String.fromCharCode(65 + i)}` }));
  const state = { marks: new Map<string, string | null | 'ABS'>(), maxMarks: o.max ?? 100 };
  const cfgId = (term: string, i: number) => id(1000 + (+term.slice(-2)) * 50 + i);
  const enr = o.students.map((s) => ({
    student_id: id(100 + s.n), session_id: SESSION, class_id: CLASS, section_id: s.sec ?? SEC_A, roll_no: String(s.n),
    student: { id: id(100 + s.n), admission_no: `AD${s.n}`, full_name: s.name ?? `Student ${s.n}`, is_active: true },
    class: { name: 'Class 5' }, section: { name: (s.sec ?? SEC_A) === SEC_A ? 'A' : 'B' },
  }));
  for (const s of o.students) for (const t of [T1, T2, T3]) subs.forEach((_, i) => {
    const v = s.marks && i in s.marks ? s.marks[i] : t === T3 ? '70' : t === T1 ? (s.t1 ?? '60') : (s.t2 ?? '65');
    state.marks.set(`${s.n}|${t}|${i}`, v);
  });
  const prisma: any = {
    term: {
      findUnique: jest.fn(async ({ where }: any) => TERMS[where.id] ?? null),
      findMany: jest.fn(async () => Object.values(TERMS)),
    },
    gradingScale: { findFirst: jest.fn(async () => scale) },
    enrollment: {
      findFirst: jest.fn(async ({ where }: any) => enr.find((e) => e.student_id === where.student_id) ?? null),
      findMany: jest.fn(async ({ where }: any) => enr.filter((e) => !where.section_id || (where.section_id.in ? where.section_id.in.includes(e.section_id) : where.section_id === e.section_id))),
    },
    examSubjectConfig: {
      findMany: jest.fn(async ({ where }: any) => subs.map((s, i) => ({ id: cfgId(where.term_id, i), subject_id: s.id, subject: { name: s.name }, max_marks: String(state.maxMarks), pass_marks: '33.00' }))),
    },
    mark: {
      findMany: jest.fn(async ({ where }: any) => {
        const out: any[] = [];
        for (const s of o.students) for (const t of [T1, T2, T3]) subs.forEach((_, i) => {
          if (!where.exam_subject_config_id.in.includes(cfgId(t, i)) || !where.student_id.in.includes(id(100 + s.n))) return;
          const v = state.marks.get(`${s.n}|${t}|${i}`);
          if (v === null || v === undefined) return;
          out.push({ student_id: id(100 + s.n), exam_subject_config_id: cfgId(t, i), obtained_marks: v === 'ABS' ? null : v, is_absent: v === 'ABS' });
        });
        return out;
      }),
    },
    termWeight: { findMany: jest.fn(async () => []) },
    teacherAssignment: {
      findFirst: jest.fn(async ({ where }: any) => ((o.assigned ?? []).includes(where.section_id) ? { id: 'x' } : null)),
      findMany: jest.fn(async () => (o.assigned ?? []).map((s) => ({ class_id: CLASS, section_id: s, subject_id: null }))),
    },
  };
  const grading: any = { activeScale: jest.fn(async () => scale) };
  const results = new ResultsService(prisma, new TeacherScopeService(prisma), grading);
  const audit: any = { record: jest.fn(async () => undefined) };
  const cache = new LruPdfCache(200);
  const svc = new ReportsPdfService(prisma, results, grading, audit, cache);
  return { svc, state, audit, cache, prisma, setMark: (n: number, term: string, i: number, v: string | null) => state.marks.set(`${n}|${term}|${i}`, v) };
}

async function pageCount(buf: Buffer) { return (await PDFDocument.load(buf)).getPageCount(); }
const textOf = (m: DocModel) => m.pages.flatMap((p) => p.ops.filter((o) => o.k === 'text').map((o: any) => o.text)).join(' ').replace(/\s+/g, ' ');
async function model(fn: (f: PdfFonts) => DocModel) { return fn(await PdfFonts.standalone()); }
function pdftotext(buf: Buffer): string | null {
  try {
    const f = join(mkdtempSync(join(tmpdir(), 'rp-')), 'a.pdf');
    writeFileSync(f, buf);
    return execFileSync('pdftotext', ['-layout', f, '-'], { encoding: 'utf8' });
  } catch { return null; }
}

describe('sanitiseForPdf', () => {
  it('replaces unencodable characters with ? and never throws', () => {
    expect(sanitiseForPdf('Ali \u0627\u0644\u06CC \u{1F600} Zoe')).toBe('Ali \u0627\u0644\u06CC ? Zoe'); // Urdu is kept, emoji is not drawable
    expect(sanitiseForPdf('\u0627\u0628')).toBe('\u0627\u0628');
    expect(sanitiseForPdf('\u4E2D\u6587')).toBe('??');
    expect(sanitiseForPdf('a\nb\tc')).toBe('a b c');
    expect(sanitiseForPdf(null)).toBe('');
  });
});

describe('student report card', () => {
  it('Term 1: renders a one page PDF starting with %PDF and has the expected text', async () => {
    const { svc, audit } = setup({ students: [{ n: 1, name: 'Ayesha Khan' }] });
    process.env.SCHOOL_NAME = 'Green Valley School';
    const r = await svc.studentPdf(admin, id(101), T1);
    expect(r.pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(await pageCount(r.pdf)).toBe(1);
    expect(r.filename).toBe('result-AD1-term1.pdf');
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'results.pdf.student', entityId: id(101) }));
    const txt = pdftotext(r.pdf);
    if (txt) for (const s of ['Green Valley School', 'Ayesha Khan', 'AD1', 'Class 5 - A', '2026-27', 'Term 1', 'Subject A', 'Overall percentage', 'PASS']) expect(txt).toContain(s);
    if (txt) expect(txt).not.toContain('Cumulative');
  });

  it('layout model carries the required fields and no cumulative columns for Term 1', async () => {
    const { svc } = setup({ students: [{ n: 1, name: 'Ayesha Khan' }] });
    const v = await (svc as any).results.studentResult(id(101), T1, admin);
    const m = await model((f) => layoutStudentCard(f, v, { schoolName: 'S', sessionName: '2026-27' }));
    const t = textOf(m);
    for (const s of ['Subject', 'Max marks', 'Obtained', 'Percentage', 'Grade', 'Result', 'Total', '180.00', '60.00%', 'Remarks', 'Good']) expect(t).toContain(s);
    expect(t).not.toMatch(/Cumulative/);
  });

  it('Term 3: includes T1, T2, T3, cumulative obtained, max, percentage and grade', async () => {
    const { svc } = setup({ students: [{ n: 1 }] });
    const v = await (svc as any).results.studentResult(id(101), T3, admin);
    const m = await model((f) => layoutStudentCard(f, v, { schoolName: 'S', sessionName: '2026-27' }));
    const t = textOf(m);
    for (const s of ['Term 1 obtained', 'Term 2 obtained', 'Term 3 obtained', 'Cumulative obtained', 'Cumulative max', 'Cumulative percentage', 'Cumulative grade']) expect(t).toContain(s);
    // 3 subjects: T1 180, T2 195, T3 210 -> 585 / 900 = 65.00%
    for (const s of ['180.00', '195.00', '210.00', '585.00', '900.00', '65.00%']) expect(t).toContain(s);
    const r = await svc.studentPdf(admin, id(101), T3);
    expect(r.pdf.subarray(0, 4).toString()).toBe('%PDF');
    const txt = pdftotext(r.pdf);
    if (txt) { expect(txt).toContain('Cumulative'); expect(txt).toContain('585.00'); }
  });

  it('incomplete result: 409 listing the missing subjects, no PDF', async () => {
    const { svc } = setup({ students: [{ n: 1, marks: { 0: '50', 1: null, 2: null } }], subjectNames: ['Math', 'Urdu', 'Science'] });
    const err: any = await svc.studentPdf(admin, id(101), T3).catch((e) => e);
    expect(err.getStatus()).toBe(409);
    const body = err.getResponse();
    expect(body.code).toBe('CONFLICT');
    expect(body.fields.map((f: any) => f.message).filter((m: string) => m.startsWith('Marks'))).toEqual(['Marks missing for Urdu', 'Marks missing for Science']);
    expect(body.message).toContain('Urdu');
  });

  it('Term 3 with an incomplete earlier term is 409 too', async () => {
    const { svc, state } = setup({ students: [{ n: 1 }] });
    state.marks.set(`1|${T1}|0`, null);
    const err: any = await svc.studentPdf(admin, id(101), T3).catch((e) => e);
    expect(err.getStatus()).toBe(409);
    expect(err.getResponse().fields).toEqual([{ field: 'term_1', message: expect.stringContaining('Term 1') }]);
  });

  it('absent student: shows ABS and still renders', async () => {
    const { svc } = setup({ students: [{ n: 1, marks: { 0: 'ABS' } }] });
    const v = await (svc as any).results.studentResult(id(101), T3, admin);
    expect(textOf(await model((f) => layoutStudentCard(f, v, { schoolName: 'S', sessionName: 'x' })))).toContain('ABS');
    await expect(svc.studentPdf(admin, id(101), T3)).resolves.toBeDefined();
  });

  it('very long name, long school name and 15 subjects do not throw and nothing is clipped', async () => {
    const long = 'Muhammad Abdul Rahman Ibn Abdullah Al-Farooqui Hashmi Siddiqui '.repeat(3);
    const names = Array.from({ length: 15 }, (_, i) => `Advanced Computational Mathematics and Applied Sciences Part ${i + 1}`);
    process.env.SCHOOL_NAME = 'The Very Long Named Public School and Intermediate College of Excellence for Boys and Girls Lahore';
    const { svc } = setup({ students: [{ n: 1, name: long }], subjects: 15, subjectNames: names });
    const r = await svc.studentPdf(admin, id(101), T3);
    expect(r.pdf.subarray(0, 4).toString()).toBe('%PDF');
    const v = await (svc as any).results.studentResult(id(101), T3, admin);
    const f = await PdfFonts.standalone();
    const m = layoutStudentCard(f, v, { schoolName: process.env.SCHOOL_NAME!, sessionName: '2026-27' });
    // every drawn text stays inside the page margins
    for (const p of m.pages) for (const o of p.ops) if (o.k === 'text') {
      expect(o.x).toBeGreaterThanOrEqual(0); if (o.x + f.width(o.text, o.size, o.bold) > p.width - 20) throw new Error(`overflow: ${o.text} @${o.x} size ${o.size}`); expect(o.y).toBeGreaterThan(0);
    }
    // the whole long name is present (wrapped over lines), not truncated
    const joined = textOf(m).replace(/\s+/g, ' ');
    for (const w of long.trim().split(' ').slice(0, 6)) expect(joined).toContain(w);
    process.env.SCHOOL_NAME = 'Green Valley School';
  });

  it('Urdu is kept, undrawable symbols (emoji) become ? and nothing crashes', async () => {
    const { svc } = setup({ students: [{ n: 1, name: '\u0639\u0627\u0626\u0634\u06C1 Khan \u{1F600}' }], subjectNames: ['\u0627\u0631\u062F\u0648', 'Math', 'Sci'] });
    const r = await svc.studentPdf(admin, id(101), T1);
    expect(r.pdf.subarray(0, 4).toString()).toBe('%PDF');
    const v = await (svc as any).results.studentResult(id(101), T1, admin);
    const t = textOf(await model((f) => layoutStudentCard(f, v, { schoolName: 'S', sessionName: 'x' })));
    expect(t).toContain('\u0639\u0627\u0626\u0634\u06C1 Khan ?');
    expect(t).toContain('\u0627\u0631\u062F\u0648');
    expect(t).not.toMatch(/[^\x20-\x7e\n\xa0-\xff\u0600-\u06ff]/);
  });

  it('teacher: 403 outside assigned section, allowed inside', async () => {
    const out = setup({ students: [{ n: 1 }], assigned: [SEC_B] });
    await expect(out.svc.studentPdf(teacher, id(101), T1)).rejects.toMatchObject({ status: 403 });
    const ok = setup({ students: [{ n: 1 }], assigned: [SEC_A] });
    await expect(ok.svc.studentPdf(teacher, id(101), T1)).resolves.toMatchObject({ cached: false });
  });

  it('unknown student 404, bad id 422', async () => {
    const { svc } = setup({ students: [{ n: 1 }] });
    await expect(svc.studentPdf(admin, id(555), T1)).rejects.toMatchObject({ status: 404 });
    await expect(svc.studentPdf(admin, 'nope', T1)).rejects.toMatchObject({ status: 422 });
  });
});

describe('cache', () => {
  it('serves unchanged data from cache and renders a new PDF after a mark changes', async () => {
    const { svc, setMark, cache } = setup({ students: [{ n: 1 }] });
    const a = await svc.studentPdf(admin, id(101), T1);
    const b = await svc.studentPdf(admin, id(101), T1);
    expect([a.cached, b.cached]).toEqual([false, true]);
    expect(b.pdf).toBe(a.pdf);
    setMark(1, T1, 0, '61');
    const c = await svc.studentPdf(admin, id(101), T1);
    expect(c.cached).toBe(false);
    expect(c.pdf.equals(a.pdf)).toBe(false);
    expect(cache.size).toBe(2);
  });
  it('class sheet is cached and invalidated the same way', async () => {
    const { svc, setMark } = setup({ students: [{ n: 1 }, { n: 2 }] });
    const q = { class: CLASS, term: T1 };
    expect((await svc.classPdf(admin, q)).cached).toBe(false);
    expect((await svc.classPdf(admin, q)).cached).toBe(true);
    setMark(2, T1, 1, '10');
    expect((await svc.classPdf(admin, q)).cached).toBe(false);
  });
  it('LRU evicts the least recently used entry beyond max', () => {
    const c = new LruPdfCache(2);
    c.set('a', Buffer.from('a')); c.set('b', Buffer.from('b')); c.get('a'); c.set('c', Buffer.from('c'));
    expect(c.get('b')).toBeUndefined(); expect(c.get('a')).toBeDefined(); expect(c.size).toBe(2);
    expect(new LruPdfCache().size).toBe(0);
  });
});

describe('class sheet', () => {
  const many = (n: number, extra: St[] = []) => [...Array.from({ length: n }, (_, i): St => ({ n: i + 1, name: `Student Number ${i + 1}`, marks: { 0: String(40 + (i % 50)) } })), ...extra];

  it('landscape, paginates with repeated headers, ranks and a clearly marked Incomplete section', async () => {
    const { svc } = setup({ students: many(120, [{ n: 500, name: 'Missing Marks Kid', marks: { 1: null } }]) });
    const r = await svc.classPdf(admin, { class: CLASS, term: T1 });
    expect(r.pdf.subarray(0, 4).toString()).toBe('%PDF');
    const doc = await PDFDocument.load(r.pdf);
    expect(doc.getPageCount()).toBeGreaterThanOrEqual(3);
    const { width, height } = doc.getPage(0).getSize();
    expect(width).toBeGreaterThan(height);
    const res = await (svc as any).results.classResult({ class: CLASS, term: T1 }, admin);
    const m = await model((f) => layoutClassSheet(f, res, { schoolName: 'S', sessionName: '2026-27' }));
    expect(m.pages.length).toBe(doc.getPageCount());
    // header cell "Student" repeated on every page that holds ranked rows
    m.pages.slice(0, -1).forEach((p) => expect(p.ops.some((o: any) => o.k === 'text' && o.text === 'Student')).toBe(true));
    const t = textOf(m);
    expect(t).toContain('INCOMPLETE - NOT RANKED');
    expect(t).toContain('Missing Marks Kid');
    expect(t).toContain('Subject B');
    // the incomplete student is listed after the marker and has no rank
    expect(t.indexOf('Missing Marks Kid')).toBeGreaterThan(t.indexOf('INCOMPLETE - NOT RANKED'));
    expect(t).toContain('Rank'); expect(t).toContain('Total');
  });

  it('Term 3 sheet has the cumulative columns', async () => {
    const { svc } = setup({ students: many(30) });
    const res = await (svc as any).results.classResult({ class: CLASS, term: T3 }, admin);
    const t = textOf(await model((f) => layoutClassSheet(f, res, { schoolName: 'S', sessionName: '2026-27' })));
    for (const s of ['Term 1 obt.', 'Term 2 obt.', 'Term 3 obt.', 'Cumul. obt.', 'Cumul. max', 'Cumul. %', 'Cumul. grade']) expect(t).toContain(s);
    const r = await svc.classPdf(admin, { class: CLASS, term: T3 });
    const txt = pdftotext(r.pdf);
    if (txt) expect(txt).toContain('Cumul.');
  });

  it('Term 3: student whose Term 1 is incomplete goes to Incomplete with a reason', async () => {
    const { svc, state } = setup({ students: many(3) });
    state.marks.set(`2|${T1}|0`, null);
    const res = await (svc as any).results.classResult({ class: CLASS, term: T3 }, admin);
    const t = textOf(await model((f) => layoutClassSheet(f, res, { schoolName: 'S', sessionName: 'x' })));
    expect(t).toContain('Term 1 result incomplete');
  });

  it('15 subjects, long names, Term 3 and two sections do not throw and stay inside the page', async () => {
    const names = Array.from({ length: 15 }, (_, i) => `Comparative Religion Studies ${i + 1}`);
    const { svc } = setup({ subjects: 15, subjectNames: names, students: [{ n: 1, name: 'Muhammad Abdul Rahman Ibn Abdullah Al-Farooqui Hashmi Siddiqui' }, { n: 2, sec: SEC_B }, ...many(40).slice(2)] });
    const r = await svc.classPdf(admin, { class: CLASS, term: T3 });
    expect(r.pdf.subarray(0, 4).toString()).toBe('%PDF');
    const res = await (svc as any).results.classResult({ class: CLASS, term: T3 }, admin);
    const f = await PdfFonts.standalone();
    const m = layoutClassSheet(f, res, { schoolName: 'S', sessionName: 'x' });
    for (const p of m.pages) for (const o of p.ops) if (o.k === 'text') expect(o.x + f.width(o.text, o.size, o.bold)).toBeLessThanOrEqual(p.width);
    expect(textOf(m)).toContain('Hashmi');
  });

  it('empty class renders a page instead of failing', async () => {
    const { svc } = setup({ students: [] });
    const r = await svc.classPdf(admin, { class: CLASS, term: T1 });
    expect(await pageCount(r.pdf)).toBe(1);
  });

  it('teacher without an assignment gets 403, assigned teacher only gets own section', async () => {
    const st = [{ n: 1 }, { n: 2, sec: SEC_B }];
    await expect(setup({ students: st }).svc.classPdf(teacher, { class: CLASS, section: SEC_A, term: T1 })).rejects.toMatchObject({ status: 403 });
    await expect(setup({ students: st, assigned: [SEC_B] }).svc.classPdf(teacher, { class: CLASS, section: SEC_A, term: T1 })).rejects.toMatchObject({ status: 403 });
    await expect(setup({ students: st, assigned: [SEC_B] }).svc.classPdf(teacher, { class: CLASS, section: SEC_B, term: T1 })).resolves.toBeDefined();
  });
});

describe('controller', () => {
  it('is restricted to admin and teacher', () => {
    expect(Reflect.getMetadata(ROLES_KEY, ReportsPdfController)).toEqual(['admin', 'teacher']);
  });
  it('sends application/pdf', async () => {
    const { svc } = setup({ students: [{ n: 1 }] });
    const c = new ReportsPdfController(svc);
    const res: any = { status: jest.fn().mockReturnThis(), set: jest.fn().mockReturnThis(), end: jest.fn() };
    await c.student(admin, id(101), { term: T1 }, '127.0.0.1', res);
    expect(res.set).toHaveBeenCalledWith(expect.objectContaining({ 'Content-Type': 'application/pdf' }));
    expect(res.end.mock.calls[0][0].subarray(0, 4).toString()).toBe('%PDF');
  });
});

describe('Urdu / Arabic script', () => {
  const fontNamesOf = async (buf: Buffer) => {
    const doc = await PDFDocument.load(buf);
    const out: string[] = [];
    for (const [, o] of doc.context.enumerateIndirectObjects()) { const b = (o as any).get?.(PDFName.of('BaseFont')); if (b) out.push(String(b.decodeText())); }
    return out;
  };

  it('student report card with Urdu name, class and subject names renders, embeds Naskh, keeps text in the model', async () => {
    const { svc } = setup({ students: [{ n: 1, name: 'عائشہ محمد خان' }], subjectNames: ['اردو', 'اسلامیات', 'ریاضی'] });
    const r = await svc.studentPdf(admin, id(101), T1);
    expect(r.pdf.subarray(0, 4).toString()).toBe('%PDF');
    expect((await fontNamesOf(r.pdf)).some((n) => n.includes('NotoNaskhArabic'))).toBe(true);
    const m = await model((f) => layoutStudentCard(f, { student: { admission_no: 'A1', full_name: 'عائشہ محمد خان' }, term: { number: 1, name: 'Term 1' }, class_name: 'Class 5', section_name: 'A',
      subjects: [{ subject_id: 's', subject_name: 'اردو', max_marks: '100', display: '70', percentage: '70.00', grade: 'A', is_fail: false }],
      total_obtained: '70', total_max: '100', percentage: '70.00', grade: 'A', remark: null, is_pass: true } as any, { schoolName: 'گورنمنٹ اسکول', sessionName: '2026-27' }));
    const t = textOf(m);
    expect(t).toContain('عائشہ محمد خان');
    expect(t).toContain('اردو');
    expect(t).toContain('گورنمنٹ اسکول');
    expect(t).not.toContain('?');
  });

  it('class sheet with mixed Urdu and English names renders', async () => {
    const { svc } = setup({ students: [{ n: 1, name: 'بلال احمد صدیقی' }, { n: 2, name: 'Ayesha احمد Khan 12' }, { n: 3, name: 'Hamza Ali' }], subjectNames: ['اردو', 'English'] });
    const r = await svc.classPdf(admin, { class: CLASS, term: T1 });
    expect(r.pdf.subarray(0, 4).toString()).toBe('%PDF');
    expect((await fontNamesOf(r.pdf)).some((n) => n.includes('NotoNaskhArabic'))).toBe(true);
  });

  it('Urdu text in a left-aligned cell is right-aligned and sized by its real shaped width', async () => {
    const f = await PdfFonts.standalone();
    const b = new PageBuilder(f, A4, 36, 'x');
    b.text('اردو', 100, 500, { size: 10, w: 200 });
    b.text('Urdu', 100, 480, { size: 10, w: 200 });
    const ops = b.pages[0].ops.filter((o: any) => o.k === 'text') as any[];
    expect(ops[0].x + f.width('اردو', 10)).toBeCloseTo(300, 3); // right edge of the cell
    expect(ops[1].x).toBe(100); // Latin stays left-aligned
    expect(f.width('اردو', 10)).not.toBe(f.width('اردو'.replace(/./g, 'x'), 10));
  });

  it('long Urdu names wrap inside the column', async () => {
    const f = await PdfFonts.standalone();
    const b = new PageBuilder(f, A4, 36, 'x');
    const long = 'محمد '.repeat(30).trim();
    const lines = b.wrap(long, 10, true, 120);
    expect(lines.length).toBeGreaterThan(1);
    for (const l of lines) expect(f.width(l, 10, true)).toBeLessThanOrEqual(120 + 0.001);
  });

  it('Latin-only reports embed no Urdu font', async () => {
    const { svc } = setup({ students: [{ n: 1 }] });
    const r = await svc.studentPdf(admin, id(101), T1);
    expect((await fontNamesOf(r.pdf)).some((n) => n.includes('Noto'))).toBe(false);
  });
});

void existsSync;
