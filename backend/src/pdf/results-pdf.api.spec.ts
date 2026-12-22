import { createTestDb } from '../../test/db/harness';
import { seedSchool, SeededSchool } from '../common/testing/fixtures';
import { createApiTestApp, TestApp } from '../common/testing/test-app';
import { mkApi } from '../exams/testing/api-helpers';
import { ExamFixture, seedExam } from '../exams/testing/fixtures';
import { SystemTx } from '../tenancy/system-tx';
import { MediaLoaderRegistry } from '../whatsapp/media-loader';
import { PdfFilesService } from './pdf-files.service';
import { PdfService } from './pdf.service';

let t: TestApp; let A: SeededSchool; let B: SeededSchool; let FA: ExamFixture; let FB: ExamFixture;
let call: ReturnType<typeof mkApi>;
const save = async (term: number, i: number, marks: (string | null)[]) => {
  const entries = [FA.csMaths, FA.csEnglish].flatMap((cs, k) => (marks[k] === null ? [] : [{ enrollment_id: FA.students[i].enrollmentId, class_subject_id: cs, obtained: marks[k], is_absent: false }]));
  expect((await call.put('admin', '/exams/marks', { section_id: A.sectionA, term_no: term, entries })).body.rejected).toEqual([]);
};
const isPdf = (r: { status: number; headers: Record<string, string>; body: Buffer }) => {
  expect(r.status).toBe(200);
  expect(r.headers['content-type']).toBe('application/pdf');
  expect(r.headers['cache-control']).toBe('no-store');
  expect(Buffer.from(r.body).subarray(0, 5).toString()).toBe('%PDF-');
};

beforeAll(async () => {
  t = await createApiTestApp(54703, { db: await createTestDb(), env: { THROTTLE_DEFAULT_LIMIT: '100000' } });
  A = await seedSchool(t.db, 'Alpha'); B = await seedSchool(t.db, 'Beta');
  FA = await seedExam(t.db, A, 2, { maxAll: '100' }); FB = await seedExam(t.db, B, 1, { maxAll: '100' });
  call = mkApi(t, () => ({ school: A, englishTeacherUserId: FA.englishTeacherUserId }));
  await save(1, 0, ['90', '80']); await save(1, 1, ['70', null]);
});
afterAll(async () => { await t.close(); });

describe('results as PDF', () => {
  const student = (i: number) => `/results/student/${FA.students[i].studentId}/pdf`;

  it('admin downloads a report card in either language', async () => {
    const en = await call.get('admin', `${student(0)}?term=1`);
    isPdf(en);
    expect(en.headers['content-disposition']).toBe('attachment; filename="report-card-Alpha-1-term-1.pdf"');
    const ur = await call.get('admin', `${student(0)}?term=1&lang=ur`);
    isPdf(ur);
    expect(ur.body.length).toBeGreaterThan(en.body.length); // the Urdu font is embedded
  });
  it('refuses an incomplete result, for the child and for the class', async () => {
    for (const url of [`${student(1)}?term=1`, `/results/section/${A.sectionA}/pdf?term=1`, `${student(0)}?term=3`]) {
      const r = await call.get('admin', url);
      expect(r.status).toBe(422);
      expect(JSON.stringify(r.body)).toContain('incomplete_results');
    }
    await save(1, 1, ['70', '60']);
    isPdf(await call.get('admin', `/results/section/${A.sectionA}/pdf?term=1`));
  });
  it('is closed to teachers, other schools and bad input', async () => {
    expect((await call.get('teacher', `${student(0)}?term=1`)).status).toBe(403);
    expect((await call.get('teacher', `/results/section/${A.sectionA}/pdf?term=1`)).status).toBe(403);
    expect((await call.get('admin', `/results/student/${FB.students[0].studentId}/pdf?term=1`)).status).toBe(404);
    expect((await call.as(B, 'admin', 'get', `/results/section/${A.sectionA}/pdf?term=1`)).status).toBe(404);
    expect((await call.get('admin', `${student(0)}?term=1&lang=fr`)).status).toBe(422);
    expect((await call.get('admin', student(0))).status).toBe(422);
  });
  it('prints in the school default language, works for jobs, and the worker can read the stored file', async () => {
    await t.db.db.query(`INSERT INTO school_settings(school_id, default_language) VALUES ($1,'ur') ON CONFLICT (school_id) DO UPDATE SET default_language='ur'`, [A.schoolId]);
    const pdfs = t.app.get(PdfService);
    const d = await t.app.get(SystemTx).run((db) => pdfs.loadReportCard(db, FA.students[0].studentId, 1, { schoolId: A.schoolId }));
    expect(d).toMatchObject({ school: 'Alpha', lang: 'ur', fatherName: 'Dad' });
    const file = await pdfs.reportCard(d);
    const ref = await t.app.get(PdfFilesService).store(A.schoolId, 'result', file);
    expect((await t.app.get(MediaLoaderRegistry).get()!.load(ref, { schoolId: A.schoolId })).data.equals(file)).toBe(true);
    await expect(t.app.get(MediaLoaderRegistry).get()!.load(ref, { schoolId: B.schoolId })).rejects.toThrow();
  });
});
