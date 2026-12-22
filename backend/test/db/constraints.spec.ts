import { createTestDb, TestDb } from './harness';

let t: TestDb;
let A: string;
let B: string;
const yearOf: Record<string, string> = {};

beforeAll(async () => {
  t = await createTestDb();
  A = await t.createSchool('School A');
  B = await t.createSchool('School B');
  for (const s of [A, B]) {
    yearOf[s] = await t.withSchool(s, 'admin', async (tx) =>
      (await tx.query<any>(`INSERT INTO academic_years(school_id,name,start_date,end_date,is_current) VALUES ($1,'2026-27','2026-04-01','2027-03-31',true) RETURNING id`, [s])).rows[0].id);
  }
});
afterAll(() => t.close());

const addClass = (s: string, name: string) =>
  t.withSchool(s, 'admin', async (tx) => (await tx.query<any>(`INSERT INTO classes(school_id,academic_year_id,name) VALUES ($1,$2,$3) RETURNING id`, [s, yearOf[s], name])).rows[0].id);

describe('unique constraints are scoped per school', () => {
  it('same class name in two schools is allowed, twice in one school is not', async () => {
    await addClass(A, 'Class 1');
    await addClass(B, 'Class 1');
    await expect(addClass(A, 'Class 1')).rejects.toThrow(/duplicate key/);
  });

  it('same subject name and same academic year name in two schools is allowed', async () => {
    for (const s of [A, B]) await t.withSchool(s, 'admin', (tx) => tx.query(`INSERT INTO subjects(school_id,name) VALUES ($1,'Urdu')`, [s]));
    await expect(t.withSchool(A, 'admin', (tx) => tx.query(`INSERT INTO subjects(school_id,name) VALUES ($1,'Urdu')`, [A]))).rejects.toThrow(/duplicate key/);
    await expect(t.withSchool(A, 'admin', (tx) => tx.query(
      `INSERT INTO academic_years(school_id,name,start_date,end_date) VALUES ($1,'2026-27','2026-04-01','2027-03-31')`, [A]))).rejects.toThrow(/duplicate key/);
  });

  it('soft-deleted rows free their name', async () => {
    const id = await addClass(A, 'Class 9');
    await t.withSchool(A, 'admin', (tx) => tx.query(`UPDATE classes SET deleted_at=now() WHERE id=$1`, [id]));
    await expect(addClass(A, 'Class 9')).resolves.toBeDefined();
  });

  it('only one current academic year per school', async () => {
    await expect(t.withSchool(A, 'admin', (tx) => tx.query(
      `INSERT INTO academic_years(school_id,name,start_date,end_date,is_current) VALUES ($1,'2027-28','2027-04-01','2028-03-31',true)`, [A]))).rejects.toThrow(/duplicate key/);
    await expect(t.withSchool(B, 'admin', (tx) => tx.query(
      `INSERT INTO academic_years(school_id,name,start_date,end_date,is_current) VALUES ($1,'2027-28','2027-04-01','2028-03-31',false)`, [B]))).resolves.toBeDefined();
  });

  it('staff: same auth user may not appear twice in a school; teacher assignment uniqueness handles NULL subject', async () => {
    const auth = '22222222-2222-2222-2222-222222222222';
    const staff = () => t.withSchool(A, 'admin', async (tx) =>
      (await tx.query<any>(`INSERT INTO staff_profiles(school_id,auth_user_id,role,name) VALUES ($1,$2,'teacher','T') RETURNING id`, [A, auth])).rows[0].id);
    const sid = await staff();
    await expect(staff()).rejects.toThrow(/duplicate key/);
    const cls = await addClass(A, 'Class 3');
    const sec = await t.withSchool(A, 'admin', async (tx) =>
      (await tx.query<any>(`INSERT INTO sections(school_id,class_id,name) VALUES ($1,$2,'A') RETURNING id`, [A, cls])).rows[0].id);
    const assign = () => t.withSchool(A, 'admin', (tx) => tx.query(
      `INSERT INTO teacher_assignments(school_id,staff_id,section_id) VALUES ($1,$2,$3)`, [A, sid, sec]));
    await assign();
    await expect(assign()).rejects.toThrow(/duplicate key/);
  });
});

describe('check constraints and triggers', () => {
  it('school_settings defaults and presets', async () => {
    await t.withSchool(A, 'admin', (tx) => tx.query(`INSERT INTO school_settings(school_id) VALUES ($1)`, [A]));
    const s = await t.withSchool(A, 'admin', async (tx) => (await tx.query<any>(`SELECT default_language, late_cutoff::text lc, pass_mark_preset, weekly_off FROM school_settings`)).rows[0]);
    expect(s).toEqual({ default_language: 'en', lc: '08:30:00', pass_mark_preset: 33, weekly_off: 0 });
    await expect(t.withSchool(A, 'admin', (tx) => tx.query(`UPDATE school_settings SET pass_mark_preset=35`))).rejects.toThrow(/check constraint/);
    await expect(t.withSchool(B, 'admin', async (tx) => {
      await tx.query(`INSERT INTO school_settings(school_id) VALUES ($1)`, [B]);
      await tx.query(`INSERT INTO school_settings(school_id) VALUES ($1)`, [B]);
    })).rejects.toThrow(/duplicate key/);
  });

  it('rejects bad role and reversed dates', async () => {
    await expect(t.withSchool(A, 'admin', (tx) => tx.query(
      `INSERT INTO staff_profiles(school_id,auth_user_id,role,name) VALUES ($1,gen_random_uuid(),'owner','x')`, [A]))).rejects.toThrow(/check constraint/);
    await expect(t.withSchool(A, 'admin', (tx) => tx.query(
      `INSERT INTO academic_years(school_id,name,start_date,end_date) VALUES ($1,'bad','2027-01-01','2026-01-01')`, [A]))).rejects.toThrow(/check constraint/);
  });

  it('updated_at moves on update', async () => {
    const r = await t.withSchool(A, 'admin', async (tx) => {
      await tx.query(`INSERT INTO subjects(school_id,name,created_at,updated_at) VALUES ($1,'Art','2020-01-01','2020-01-01')`, [A]);
      await tx.query(`UPDATE subjects SET display_order=5 WHERE name='Art'`);
      return (await tx.query<any>(`SELECT updated_at > '2021-01-01' AS moved FROM subjects WHERE name='Art'`)).rows[0].moved;
    });
    expect(r).toBe(true);
  });
});
