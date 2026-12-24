import request from 'supertest';
import { signTestToken } from '../auth/testing/tokens';
import { seedSchool, SeededSchool } from '../common/testing/fixtures';
import { createApiTestApp, TestApp } from '../common/testing/test-app';
import { GuardiansService } from '../students/guardians.service';
import { SystemTx } from '../tenancy/system-tx';
import { excel, NEEDED } from './testing/excel';
import { readXlsx } from './xlsx-reader';

jest.setTimeout(180_000);
let t: TestApp, A: SeededSchool, B: SeededSchool, year: string;
const sql = async (q: string, p: unknown[] = []) => (await t.db.admin.query<any>(q, p)).rows;
const auth = async (s: SeededSchool, role: 'admin' | 'teacher' = 'admin') => `Bearer ${await signTestToken({ sub: role === 'admin' ? s.adminUserId : s.teacherUserId, role, schoolId: s.schoolId })}`;
const get = async (path: string, s = A) => request(t.http).get(`/api/v1${path}`).set('Authorization', await auth(s)).buffer(true);
const post = async (path: string, body: object, s = A) => request(t.http).post(`/api/v1${path}`).set('Authorization', await auth(s)).send(body);
const upload = async (file: Buffer, s = A, name = 'students.xlsx') => request(t.http).post('/api/v1/students/import/preview').set('Authorization', await auth(s)).attach('file', file, name);

type Row = (string | number | null)[];
const ALL = [...NEEDED, 'Admission No', 'Roll No', 'WhatsApp Permission', 'Message Language', 'Guardian Name', 'Address', 'Monthly Fee', 'Discount'];
let seq = 0;
/** A good row; `more` sets cells by heading. */
const child = (more: Record<string, string | number | null> = {}): Row => {
  seq += 1;
  const good: Record<string, string | number | null> = {
    'Student Name': `Child ${seq}`, Gender: 'M', 'Date of Birth': '25/03/2015', Class: 'Five', Section: 'A', 'Father Name': `Father ${seq}`,
    'Father CNIC': `35202-${2000000 + seq}-1`, 'WhatsApp Number': `0300${3000000 + seq}`, ...more,
  };
  return ALL.map((h) => good[h] ?? null);
};
const preview = async (rows: Row[]) => { const r = await upload(excel(rows, ALL)); if (r.status !== 200) throw new Error(`${r.status} ${r.text}`); return r.body; };
const commit = (p: any, on_existing = 'skip', only_valid_rows = true) => post('/students/import/commit', { import_job_id: p.import_job_id, on_existing, only_valid_rows });
const problems = (p: any) => p.errors.map((e: any) => [e.row, e.column, e.code]);
const byName = async (name: string) => (await sql(`SELECT s.*, e.section_id, e.roll_no FROM students s LEFT JOIN enrollments e ON e.student_id = s.id WHERE s.name = $1 AND s.school_id = $2`, [name, A.schoolId]))[0];
const count = async () => Number((await sql(`SELECT count(*) AS n FROM students`))[0].n);

beforeAll(async () => {
  t = await createApiTestApp(54710, { env: { THROTTLE_DEFAULT_LIMIT: '100000' } });
  A = await seedSchool(t.db, 'Alpha'); B = await seedSchool(t.db, 'Beta');
  await sql(`UPDATE classes SET name = 'Five' WHERE id = $1`, [A.classId]);
  year = (await sql(`SELECT id FROM academic_years WHERE school_id = $1`, [A.schoolId]))[0].id;
});
afterAll(async () => { await t?.close(); });

it('offers a template with the classes of the school', async () => {
  const r = await request(t.http).get('/api/v1/students/import-template').set('Authorization', await auth(A)).buffer(true).parse((res, cb) => { const d: Buffer[] = []; res.on('data', (c: Buffer) => d.push(c)); res.on('end', () => cb(null, Buffer.concat(d))); });
  expect(r.headers['content-disposition']).toContain('students-template.xlsx');
  expect(readXlsx(r.body, 'Classes', 5000).slice(1).map((x) => [...x.cells.values()].slice(0, 2).map((c) => c.text))).toEqual([['Five', 'A'], ['Five', 'B']]);
});

it('previews without adding anybody, then adds students by the same rules as the form', async () => {
  const before = await count();
  const p = await preview([
    child({ 'Student Name': 'Hira Aslam', Gender: 'female', Class: 'Class five', Section: 'section a', 'Father CNIC': 3520212345671, 'WhatsApp Number': 3001234567, 'Roll No': 7, 'WhatsApp Permission': 'Yes', 'Message Language': 'Urdu', 'Guardian Name': 'Aunt', Address: 'Lahore' }),
    child({ 'Student Name': 'Omar', 'Admission No': '2026-0003' }), child({ 'Student Name': 'Sana' }), child({ 'Student Name': 'Usman' }), child({ 'Student Name': 'Zoya' }),
  ]);
  expect(p).toMatchObject({ file_name: 'students.xlsx', total_rows: 5, ready_rows: 5, error_rows: 0, existing_rows: 0, generated_admission_rows: 4, errors: [], existing: [] });
  expect(p.sample_ready[0]).toEqual({ row: 2, admission_no: null, name: 'Hira Aslam', class: 'Five', section: 'A', will_generate_admission_no: true, existing_student_id: null });
  expect(await count()).toBe(before);
  // The rows wait in the database only encrypted.
  const [kept] = await sql(`SELECT to_jsonb(j)::text AS j FROM import_jobs j WHERE id = $1`, [p.import_job_id]);
  for (const secret of ['3520212345671', '3001234567', 'Hira']) expect(kept.j).not.toContain(secret);

  const r = await commit(p);
  expect(r.status).toBe(200);
  expect(r.body).toMatchObject({ status: 'committed', created_rows: 5, updated_rows: 0, skipped_rows: 0, error_rows: 0, created_by: A.adminUserId });
  const hira = await byName('Hira Aslam');
  expect(hira).toMatchObject({ gender: 'F', whatsapp_number: '+923001234567', whatsapp_opt_in: true, opt_in_source: 'import', preferred_language: 'ur', guardian_name: 'Aunt', address: 'Lahore', section_id: A.sectionA, roll_no: 7 });
  expect(hira.father_cnic_enc).toMatch(/^enc:v1:/);
  expect((await sql(`SELECT relation, name, is_primary, whatsapp_number, whatsapp_opt_in, opt_in_source FROM guardians WHERE student_id = $1`, [hira.id]))).toEqual([{ relation: 'guardian', name: 'Aunt', is_primary: true, whatsapp_number: '+923001234567', whatsapp_opt_in: true, opt_in_source: 'import' }]);
  // The typed 2026-0003 moved the counter, and empty permission means no.
  expect([hira.admission_no, (await byName('Omar')).admission_no, (await byName('Sana')).admission_no]).toEqual(['2026-0004', '2026-0003', '2026-0005']);
  expect((await byName('Sana')).whatsapp_opt_in).toBe(false);
  const detail = await get(`/students/${hira.id}`);
  expect(detail.body).toMatchObject({ father_cnic_masked: '*****-*******-1', enrollment: { section_name: 'A', roll_no: 7 } });

  const log = await sql(`SELECT action, after FROM audit_logs WHERE school_id = $1 AND (entity_id = $2 OR entity_id = $3) ORDER BY action`, [A.schoolId, hira.id, p.import_job_id]);
  expect(log.map((l) => l.action)).toEqual(['student.created', 'students.import']);
  expect(log[1].after).toMatchObject({ created: 5, file_name: 'students.xlsx' });
  expect(JSON.stringify(log)).not.toMatch(/3520212345671|3001234567/);
  // The next student added by hand gets the number after the imported ones.
  const next = await post('/students', { name: 'By Hand', gender: 'M', date_of_birth: '2015-01-01', section_id: A.sectionB, father_name: 'F', father_cnic: '35202-1111111-1', whatsapp_number: '03001111111', address: '' });
  expect(next.body.admission_no).toBe('2026-0008');

  const again = await commit(p); // the first answer got lost
  expect(again.body).toEqual(r.body);
  expect(await count()).toBe(before + 6);
  expect((await get(`/students/import/jobs/${p.import_job_id}`)).body).toEqual(r.body);
  expect((await sql(`SELECT rows_enc FROM import_jobs WHERE id = $1`, [p.import_job_id]))[0].rows_enc).toBeNull();
});

it('reports every problem with its row and column, and never repeats a CNIC or number', async () => {
  await sql(`INSERT INTO whatsapp_stops(school_id, whatsapp_number) VALUES ($1, '+923007770001')`, [A.schoolId]);
  const p = await preview([
    child({ 'Student Name': null, Gender: 'X', 'Date of Birth': '31/02/2015', 'Father CNIC': '98765-43', 'WhatsApp Number': '98765' }), // 2
    child({ Class: 'Nine' }), child({ Section: 'Z' }), child({ 'Roll No': 'seven' }), // 3 4 5
    child({ 'Date of Birth': '01/01/2099' }), child({ 'Student Name': 'x'.repeat(121) }), child({ 'WhatsApp Permission': 'maybe' }), // 6 7 8
    child({ 'WhatsApp Number': '03007770001', 'WhatsApp Permission': 'Yes' }), child({ 'WhatsApp Number': '03007770001' }), // 9 10
    child({ 'Admission No': 'T-1' }), child({ 'Admission No': 'T-1' }), // 11 12
    child({ 'Roll No': 30 }), child({ 'Roll No': 30 }), child({ 'Roll No': 30, Section: 'B' }), child({ 'Roll No': 7 }), // 13 14 15 16
    child({ 'Student Name': 'Twice', 'Father CNIC': '35202-5555555-1' }), child({ 'Student Name': 'twice', 'Father CNIC': '3520255555551' }), // 17 18
  ]);
  expect(problems(p)).toEqual([
    [2, 'Student Name', 'required'], [2, 'Gender', 'invalid_gender'], [2, 'Date of Birth', 'invalid_date'], [2, 'Father CNIC', 'invalid_cnic'], [2, 'WhatsApp Number', 'invalid_number'],
    [3, 'Class', 'class_not_found'], [4, 'Section', 'section_not_found'], [5, 'Roll No', 'invalid_roll_no'], [6, 'Date of Birth', 'in_future'], [7, 'Student Name', 'too_long'], [8, 'WhatsApp Permission', 'invalid_choice'],
    [9, 'WhatsApp Permission', 'opted_out'], [11, 'Admission No', 'twice_in_file'], [12, 'Admission No', 'twice_in_file'],
    [13, 'Roll No', 'twice_in_file'], [14, 'Roll No', 'twice_in_file'], [16, 'Roll No', 'roll_no_taken'], [18, 'Student Name', 'twice_in_file'],
  ]);
  expect(p.errors.filter((e: any) => e.detail !== null).map((e: any) => [e.row, e.detail])).toEqual([[3, 'Nine'], [4, 'Z'], [11, '12'], [12, '11'], [13, '14'], [14, '13'], [18, '17']]);
  expect(p).toMatchObject({ total_rows: 17, error_rows: 14, ready_rows: 3 });
  expect(JSON.stringify(p)).not.toMatch(/98765|7770001|5555555/);

  const csv = await get(`/students/import/jobs/${p.import_job_id}/errors.csv`);
  expect(csv.headers['content-type']).toContain('text/csv');
  expect(csv.text).toContain('Row,Column,Problem\r\n2,Student Name,Student Name is missing\r\n');

  const before = await count();
  const none = await commit(p, 'skip', false);
  expect(none.status).toBe(422);
  expect(none.body.error.details[0]).toEqual({ field: 'row 2: Student Name', code: 'required', message: 'Student Name is missing' });
  expect(await count()).toBe(before);
  expect((await commit(p)).body).toMatchObject({ created_rows: 3, error_rows: 14 });
  expect(await count()).toBe(before + 3);
});

it('reads the fee and discount in rupees, and an update never leaves a discount above the fee', async () => {
  const cnic = '35202-6666666-1', me = { 'Student Name': 'Feeha', 'Father CNIC': cnic, 'WhatsApp Number': '03006666661' };
  const p = await preview([
    child({ ...me, 'Monthly Fee': 'Rs. 3,500/-', Discount: 500 }), child({ 'Student Name': 'No fee' }), child({ 'Student Name': 'Only fee', 'Monthly Fee': '2000.00' }), // 2 3 4
    child({ 'Monthly Fee': 1000, Discount: '10%' }), child({ 'Monthly Fee': 1000, Discount: 1001 }), child({ Discount: 5 }), child({ 'Monthly Fee': '99.5', Discount: 5 }), // 5 6 7 8
  ]);
  expect(problems(p)).toEqual([[5, 'Discount', 'invalid_amount'], [6, 'Discount', 'discount_over_fee'], [7, 'Discount', 'discount_over_fee'], [8, 'Monthly Fee', 'invalid_amount']]);
  await commit(p);
  expect(await byName('Feeha')).toMatchObject({ monthly_fee: 3500, fee_discount: 500 });
  expect(await byName('No fee')).toMatchObject({ monthly_fee: null, fee_discount: 0 });
  expect(await byName('Only fee')).toMatchObject({ monthly_fee: 2000, fee_discount: 0 });

  expect((await commit(await preview([child({ ...me, 'Monthly Fee': 400 })]), 'update')).body).toMatchObject({ updated_rows: 0, error_rows: 1 });
  expect((await commit(await preview([child({ ...me, 'Monthly Fee': 4000 })]), 'update')).body).toMatchObject({ updated_rows: 1 });
  expect(await byName('Feeha')).toMatchObject({ monthly_fee: 4000, fee_discount: 500 });
});

it('knows students the school already has: skips or updates them, and never writes over somebody else', async () => {
  const cnic = '35202-4444444-1';
  const first = await preview([child({ 'Student Name': 'Bilal', 'Father CNIC': cnic, 'Roll No': 41, 'WhatsApp Permission': 'Yes', 'WhatsApp Number': '03004444441', Address: 'Old' }), child({ 'Student Name': 'Fatima', 'Roll No': 42 }), child({ 'Student Name': 'Gone', 'Admission No': 'G-1' })]);
  await commit(first);
  const bilal = await byName('Bilal'), fatima = await byName('Fatima'), gone = await byName('Gone');
  await request(t.http).delete(`/api/v1/students/${gone.id}`).set('Authorization', await auth(A));
  const fatimaRow = { 'Student Name': 'Fatima', 'Father CNIC': '35202-9999999-1', 'Admission No': fatima.admission_no };

  const p = await preview([
    child({ 'Student Name': 'BILAL', 'Father CNIC': cnic, 'Roll No': 42, 'WhatsApp Number': '03004444442' }), // no admission number: found by name, birth date and CNIC
    child({ ...fatimaRow, 'Roll No': 41, Address: 'New' }), // CNIC corrected, and the two swap roll numbers
    child({ 'Student Name': 'Bilal', 'Father CNIC': cnic, 'Admission No': 'OTHER-1' }),
    child({ 'Admission No': bilal.admission_no }), child({ 'Admission No': 'G-1' }),
  ]);
  expect(problems(p)).toEqual([[4, 'Admission No', 'student_exists'], [4, 'Student Name', 'twice_in_file'], [5, 'Admission No', 'number_taken'], [6, 'Admission No', 'number_reserved']]);
  expect(p.errors.map((e: any) => e.detail)).toEqual([bilal.admission_no, '2', 'Bilal', null]);
  expect(p).toMatchObject({ existing_rows: 2, ready_rows: 0, error_rows: 3 });
  expect(p.existing.map((e: any) => [e.row, e.admission_no, e.existing_student_id])).toEqual([[2, bilal.admission_no, bilal.id], [3, fatima.admission_no, fatima.id]]);
  expect(p.errors[0].message).toContain(bilal.admission_no);

  const r = await commit(p, 'update');
  expect(r.body).toMatchObject({ status: 'committed', created_rows: 0, updated_rows: 2, skipped_rows: 0 });
  // A new number needs permission again, and an empty cell clears nothing.
  expect(await byName('BILAL')).toMatchObject({ id: bilal.id, roll_no: 42, address: 'Old', whatsapp_number: '+923004444442', whatsapp_opt_in: false, admission_no: bilal.admission_no });
  const f = await byName('Fatima');
  expect(f).toMatchObject({ roll_no: 41, address: 'New' }); expect(f.father_cnic_hash).not.toBe(fatima.father_cnic_hash);

  const total = await count(), skip = await preview([child({ ...fatimaRow, Address: 'Newer' }), child()]);
  expect((await commit(skip)).body).toMatchObject({ created_rows: 1, skipped_rows: 1, updated_rows: 0 });
  expect((await byName('Fatima')).address).toBe('New');
  expect(await count()).toBe(total + 1);
});

it('gives a roll number to a new student when its holder moves away in the same file, but not when that row has an error', async () => {
  const mover = { 'Student Name': 'Mover', 'Father CNIC': '35202-6666666-1' };
  await commit(await preview([child({ ...mover, 'Roll No': 60 })]));
  const bad = await preview([child({ ...mover, Section: 'B', 'Roll No': 7000000000 }), child({ 'Roll No': 60 })]);
  expect(problems(bad)).toEqual([[2, 'Roll No', 'invalid_roll_no'], [3, 'Roll No', 'roll_no_taken']]);
  const p = await preview([child({ ...mover, Section: 'B' }), child({ 'Student Name': 'Newcomer', 'Roll No': 60 })]);
  expect(p.errors).toEqual([]);
  const refused = await commit(p, 'skip'); // then the old holder stays
  expect(refused.status).toBe(409); expect(refused.body.error.details[0].code).toBe('roll_no_taken');
  expect((await get(`/students/import/jobs/${p.import_job_id}`)).body.status).toBe('failed');
  expect((await commit(p, 'update')).body).toMatchObject({ status: 'committed', created_rows: 1, updated_rows: 1 });
  expect(await byName('Mover')).toMatchObject({ section_id: A.sectionB, roll_no: null });
  expect(await byName('Newcomer')).toMatchObject({ section_id: A.sectionA, roll_no: 60 });
});

it('imports all or nothing when the school changed after the preview', async () => {
  const same = { 'Student Name': 'Late', 'Father CNIC': '35202-7777777-1', 'WhatsApp Permission': 'Yes', 'WhatsApp Number': '03005550009' };
  const p = await preview([child(), child(same), child()]), before = await count();
  await post('/students', { name: 'late', gender: 'M', date_of_birth: '2015-03-25', section_id: A.sectionB, father_name: 'F', father_cnic: '35202-7777777-1', whatsapp_number: '03005550009', address: '' });
  const r = await commit(p);
  expect(r.status).toBe(409);
  expect(r.body.error.details).toEqual([{ field: 'row 3: Student Name', code: 'changed', message: expect.any(String) }]);
  expect(await count()).toBe(before + 1);

  // A STOP between preview and import
  const q = await preview([child({ 'WhatsApp Number': '03005550009', 'WhatsApp Permission': 'Yes' })]);
  await t.app.get(SystemTx).run((db) => t.app.get(GuardiansService).recordOptOutByNumber(db, '+923005550009'));
  const s = await commit(q);
  expect(s.status).toBe(409); expect(s.body.error.details[0].code).toBe('opted_out');
});

it('undoes everything when the database refuses in the middle, and the same import can be tried again', async () => {
  const p = await preview([child(), child(), child()]), before = await count(), counter = await sql(`SELECT * FROM admission_counters`);
  await t.db.admin.exec(`CREATE FUNCTION boom() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'boom'; END $$; CREATE TRIGGER boom BEFORE INSERT ON guardians FOR EACH ROW EXECUTE FUNCTION boom();`);
  const r = await commit(p);
  await t.db.admin.exec(`DROP TRIGGER boom ON guardians; DROP FUNCTION boom();`);
  expect(r.status).toBe(500);
  expect(await count()).toBe(before);
  expect(await sql(`SELECT * FROM admission_counters`)).toEqual(counter);
  expect((await get(`/students/import/jobs/${p.import_job_id}`)).body).toMatchObject({ status: 'failed', created_rows: 0, committed_at: null });
  expect((await commit(p)).body).toMatchObject({ status: 'committed', created_rows: 3 });
});

it('refuses an old preview, another session, other schools, teachers, and files that are not Excel', async () => {
  const p = await preview([child()]), q = await preview([child()]);
  expect((await post('/students/import/commit', { import_job_id: p.import_job_id, on_existing: 'skip' }, B)).status).toBe(404);
  expect((await get(`/students/import/jobs/${p.import_job_id}`, B)).status).toBe(404);
  expect((await request(t.http).post('/api/v1/students/import/preview').set('Authorization', await auth(A, 'teacher')).attach('file', excel([child()], ALL), 'a.xlsx')).status).toBe(403);
  await sql(`UPDATE import_jobs SET created_at = now() - interval '25 hours' WHERE id = $1`, [p.import_job_id]);
  expect((await commit(p)).status).toBe(409);
  await preview([child()]); // deletes the rows of old previews
  expect((await sql(`SELECT rows_enc FROM import_jobs WHERE id = $1`, [p.import_job_id]))[0].rows_enc).toBeNull();

  await sql(`UPDATE academic_years SET is_current = false WHERE id = $1`, [year]);
  expect((await commit(q)).status).toBe(409);
  expect((await upload(excel([child()], ALL))).status).toBe(409);
  await sql(`UPDATE academic_years SET is_current = true WHERE id = $1`, [year]);

  const no = await upload(Buffer.from('a,b'));
  expect([no.status, no.body.error.details[0]]).toEqual([422, { field: 'file', code: 'not_xlsx', message: 'This is not an Excel file (.xlsx)' }]);
  // A CNIC or number in the wrong column is not repeated, because the problems are stored as they are.
  const misplaced = await preview([child({ Class: '35202-7654321-1' }), child({ Section: '0300 7654321' }), child({ Class: 'y'.repeat(300) }), child({ 'Student Name': 'Zero_x0000_ _xD800_One' })]);
  expect(misplaced.errors.map((e: any) => [e.row, e.code, e.detail])).toEqual([[2, 'class_not_found', null], [3, 'section_not_found', null], [4, 'class_not_found', `${'y'.repeat(60)}…`]]);
  expect(JSON.stringify([misplaced, await sql(`SELECT errors FROM import_jobs`)])).not.toContain('7654321');
  expect((await commit(misplaced)).body).toMatchObject({ created_rows: 1 });
  expect(await byName('Zero One')).toBeTruthy();
  const number = await upload(excel([[...child(), '1']], [...ALL, '03007654321']));
  expect(number.body.error.details).toEqual([{ field: 'Q', code: 'unknown_column', message: expect.not.stringContaining('7654321') }]);

  const heading = await upload(excel([[...child(), 'Red', '4']], [...ALL, 'Colour', 'Bus']));
  expect([heading.status, heading.body.error.details.map((d: any) => [d.field, d.code])]).toEqual([422, [['Colour', 'unknown_column'], ['Bus', 'unknown_column']]]);
  expect((await upload(Buffer.alloc(5 * 1024 * 1024 + 1))).status).toBe(413);
  expect((await post('/students/import/preview', {})).status).toBe(422);
  expect((await upload(excel([child()], ALL), A, 'طلبہ.xlsx')).body.file_name).toBe('طلبہ.xlsx');
});

it('imports the largest file in one go', async () => {
  const p = await preview(Array.from({ length: 3000 }, () => child({ Section: 'B', 'WhatsApp Permission': 'Yes' })));
  expect(p).toMatchObject({ ready_rows: 3000, error_rows: 0 });
  const from = Date.now(), r = await commit(p);
  expect(r.body).toMatchObject({ status: 'committed', created_rows: 3000 });
  expect(Date.now() - from).toBeLessThan(60_000);
});
