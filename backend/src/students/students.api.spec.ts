import { randomUUID } from 'crypto';
import request from 'supertest';
import { signTestToken } from '../auth/testing/tokens';
import { seedSchool, SeededSchool } from '../common/testing/fixtures';
import { createApiTestApp, TestApp } from '../common/testing/test-app';
import { SystemTx } from '../tenancy/system-tx';
import { GuardiansService } from './guardians.service';
import { createStudentsTestDb } from './testing/test-db';

const CNIC = '35202-1234567-1';
const CNIC_DIGITS = '3520212345671';
const PHONE_LOCAL = '0300-1234567';
const PHONE = '+923001234567';

let t: TestApp; let A: SeededSchool; let B: SeededSchool;
const out: string[] = [];
const spies: jest.SpyInstance[] = [];

const tok = (s: SeededSchool, role: 'admin' | 'teacher') => signTestToken({ sub: role === 'admin' ? s.adminUserId : s.teacherUserId, role, schoolId: s.schoolId });
const as = async (s: SeededSchool, role: 'admin' | 'teacher') => `Bearer ${await tok(s, role)}`;
const api = {
  get: async (s: SeededSchool, role: 'admin' | 'teacher', url: string) => request(t.http).get(`/api/v1${url}`).set('Authorization', await as(s, role)),
  post: async (s: SeededSchool, role: 'admin' | 'teacher', url: string, body?: object) => request(t.http).post(`/api/v1${url}`).set('Authorization', await as(s, role)).send(body),
  patch: async (s: SeededSchool, role: 'admin' | 'teacher', url: string, body: object) => request(t.http).patch(`/api/v1${url}`).set('Authorization', await as(s, role)).send(body),
  put: async (s: SeededSchool, role: 'admin' | 'teacher', url: string, body: object) => request(t.http).put(`/api/v1${url}`).set('Authorization', await as(s, role)).send(body),
  del: async (s: SeededSchool, role: 'admin' | 'teacher', url: string) => request(t.http).delete(`/api/v1${url}`).set('Authorization', await as(s, role)),
};

let seq = 0;
const body = (s: SeededSchool, over: Record<string, unknown> = {}) => {
  seq += 1;
  return {
    name: `Student ${seq}`, gender: 'F', date_of_birth: '2015-03-04', section_id: s.sectionA, father_name: `Father ${seq}`,
    father_cnic: `35202-${String(1000000 + seq)}-1`, whatsapp_number: `0300${String(2000000 + seq)}`, address: 'House 1, Lahore', ...over,
  };
};
const create = async (s: SeededSchool, over: Record<string, unknown> = {}) => {
  const r = await api.post(s, 'admin', '/students', body(s, over));
  if (r.status !== 201) throw new Error(`create failed ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
};

beforeAll(async () => {
  for (const [obj, fn] of [[process.stdout, 'write'], [process.stderr, 'write'], [console, 'log'], [console, 'error'], [console, 'warn']] as const) {
    spies.push(jest.spyOn(obj as any, fn as any).mockImplementation(((...a: unknown[]) => { out.push(a.map(String).join(' ')); return true; }) as any));
  }
  const db = await createStudentsTestDb();
  t = await createApiTestApp(54531, { db, env: { THROTTLE_DEFAULT_LIMIT: '100000' } });
  A = await seedSchool(t.db, 'Alpha'); B = await seedSchool(t.db, 'Beta');
});
afterAll(async () => { spies.forEach((s) => s.mockRestore()); await t.close(); });

const stop = (number: string) => t.app.get(SystemTx).run((db) => t.app.get(GuardiansService).recordOptOutByNumber(db, number));

describe('create, read, update', () => {
  it('creates a student with a generated admission number, normalised phone, consent off and masked CNIC', async () => {
    const r = await api.post(A, 'admin', '/students', { name: 'Ayesha Khan', gender: 'F', date_of_birth: '2015-03-04', section_id: A.sectionA, roll_no: 1,
      father_name: 'Imran Khan', father_cnic: CNIC, whatsapp_number: PHONE_LOCAL, address: 'Lahore' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({
      admission_no: '2026-0001', whatsapp_number: PHONE, whatsapp_number_masked: '********4567', whatsapp_opt_in: false, opted_out_by_stop: false,
      father_cnic_masked: '*****-*******-1', preferred_language: null, qr_version: 1,
      enrollment: { section_id: A.sectionA, section_name: 'A', roll_no: 1 },
    });
    expect(JSON.stringify(r.body)).not.toContain(CNIC_DIGITS);
    expect(JSON.stringify(r.body)).not.toContain('enc:v1');
    expect(r.body.family_id).toMatch(/^[0-9a-f]{32}$/);
  });

  it('never pre-ticks consent: opt-in only when explicitly sent, with a timestamp', async () => {
    const off = await create(A);
    expect(off.whatsapp_opt_in).toBe(false); expect(off.opted_in_at).toBeNull();
    const on = await create(A, { whatsapp_opt_in: true, preferred_language: 'ur' });
    expect(on.whatsapp_opt_in).toBe(true); expect(on.opted_in_at).toEqual(expect.any(String)); expect(on.preferred_language).toBe('ur');
    const row = (await t.db.db.query<any>(`SELECT opt_in_source FROM students WHERE id=$1`, [on.id])).rows[0];
    expect(row.opt_in_source).toBe('admin');
  });

  it('stores the CNIC encrypted with a keyed hash, and a primary guardian mirroring the contact', async () => {
    const s = await create(A, { father_cnic: '35202-7654321-9', whatsapp_number: '03005550000' });
    const row = (await t.db.db.query<any>(`SELECT father_cnic_enc, father_cnic_hash, whatsapp_number FROM students WHERE id=$1`, [s.id])).rows[0];
    expect(row.father_cnic_enc).toMatch(/^enc:v1:k1:/);
    expect(row.father_cnic_enc).not.toContain('7654321');
    expect(row.father_cnic_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.father_cnic_hash).not.toContain('7654321');
    const g = await api.get(A, 'admin', `/students/${s.id}/guardians`);
    expect(g.body.data).toHaveLength(1);
    expect(g.body.data[0]).toMatchObject({ is_primary: true, whatsapp_number: '+923005550000', whatsapp_opt_in: false, relation: 'father' });
  });

  it('validates input with field errors and does not echo the CNIC', async () => {
    const bad = await api.post(A, 'admin', '/students', body(A, { father_cnic: '12-34', whatsapp_number: '12345', date_of_birth: '2015-02-30', gender: 'X' }));
    expect(bad.status).toBe(422);
    const fields = bad.body.error.details.map((d: any) => d.field).sort();
    expect(fields).toEqual(['date_of_birth', 'father_cnic', 'gender', 'whatsapp_number']);
    expect(JSON.stringify(bad.body)).not.toContain('12-34');
    const future = await api.post(A, 'admin', '/students', body(A, { date_of_birth: '2999-01-01' }));
    expect(future.status).toBe(422);
    const unknown = await api.post(A, 'admin', '/students', body(A, { school_id: B.schoolId }));
    expect(unknown.status).toBe(422);
    const nosection = await api.post(A, 'admin', '/students', body(A, { section_id: randomUUID() }));
    expect(nosection.status).toBe(422); expect(nosection.body.error.details[0].field).toBe('section_id');
    const otherSchool = await api.post(A, 'admin', '/students', body(A, { section_id: B.sectionA }));
    expect(otherSchool.status).toBe(422);
  });

  it('patches fields; a changed number needs consent again; a CNIC change re-links siblings; only admin may patch', async () => {
    const s = await create(A, { whatsapp_opt_in: true });
    const num = await api.patch(A, 'admin', `/students/${s.id}`, { whatsapp_number: '0301 9998888', name: 'Renamed' });
    expect(num.status).toBe(200);
    expect(num.body).toMatchObject({ name: 'Renamed', whatsapp_number: '+923019998888', whatsapp_opt_in: false });
    const back = await api.patch(A, 'admin', `/students/${s.id}`, { whatsapp_number: '03015554444', whatsapp_opt_in: true });
    expect(back.body).toMatchObject({ whatsapp_number: '+923015554444', whatsapp_opt_in: true });
    const g = await api.get(A, 'admin', `/students/${s.id}/guardians`);
    expect(g.body.data[0]).toMatchObject({ whatsapp_number: '+923015554444', whatsapp_opt_in: true });
    const off = await api.patch(A, 'admin', `/students/${s.id}`, { whatsapp_opt_in: false });
    expect(off.body.whatsapp_opt_in).toBe(false);
    const audits = (await t.db.db.query<any>(`SELECT action, actor_name FROM audit_logs WHERE entity_id=$1 ORDER BY created_at`, [s.id])).rows.map((r) => { expect(r.actor_name).toBeTruthy(); return r.action; });
    expect(audits).toContain('student.whatsapp_opt_in_changed');
    expect((await api.patch(A, 'teacher', `/students/${s.id}`, { name: 'x' })).status).toBe(403);
    expect((await api.patch(A, 'admin', `/students/${s.id}`, { name: null })).status).toBe(422);
  });

  it('keeps a monthly fee and a discount (0 unless given), never more than the fee, for admins only', async () => {
    const plain = await create(A);
    expect(plain).toMatchObject({ monthly_fee: null, fee_discount: 0 });
    const s = await create(A, { monthly_fee: 3500, fee_discount: 500 });
    expect(s).toMatchObject({ monthly_fee: 3500, fee_discount: 500 });
    const seen = await api.get(A, 'teacher', `/students/${s.id}`);
    expect(seen.status).toBe(200);
    expect(JSON.stringify(seen.body)).not.toMatch(/fee/);

    const url = `/students/${s.id}`;
    for (const bad of [{ fee_discount: 3501 }, { monthly_fee: 499 }, { monthly_fee: null }]) {
      const r = await api.patch(A, 'admin', url, bad);
      expect(r.status).toBe(422); expect(r.body.error.details[0]).toMatchObject({ field: 'fee_discount', code: 'discount_over_fee' });
    }
    for (const bad of [{ monthly_fee: -1 }, { monthly_fee: 10.5 }, { fee_discount: null }]) expect((await api.patch(A, 'admin', url, bad)).status).toBe(422);
    expect((await api.post(A, 'admin', '/students', body(A, { fee_discount: 1 }))).status).toBe(422);
    expect((await api.patch(A, 'admin', url, { monthly_fee: 4000 })).body).toMatchObject({ monthly_fee: 4000, fee_discount: 500 });
    expect((await api.patch(A, 'admin', url, { monthly_fee: null, fee_discount: 0 })).body).toMatchObject({ monthly_fee: null, fee_discount: 0 });
  });

  it('opted-out-by-STOP numbers cannot be switched on by staff', async () => {
    const s = await create(A, { whatsapp_number: '03007770001', whatsapp_opt_in: true });
    await stop('+923007770001');
    expect((await api.get(A, 'admin', `/students/${s.id}`)).body.opted_out_by_stop).toBe(true);
    const r = await api.patch(A, 'admin', `/students/${s.id}`, { whatsapp_opt_in: true });
    expect(r.status).toBe(409);
    // the same number on a sibling inherits the STOP and cannot be ticked either
    const sib = await api.post(A, 'admin', '/students', body(A, { whatsapp_number: '03007770001', whatsapp_opt_in: true }));
    expect(sib.status).toBe(409);
    const sib2 = await create(A, { whatsapp_number: '03007770001' });
    expect(sib2).toMatchObject({ whatsapp_opt_in: false, opted_out_by_stop: true });
  });

  it('a STOP stays with the number when the parent gets another one and the old one comes back', async () => {
    const s = await create(A, { whatsapp_number: '03007770003', whatsapp_opt_in: true });
    await stop('+923007770003');
    const patch = (b: object) => api.patch(A, 'admin', `/students/${s.id}`, b);
    expect((await patch({ whatsapp_number: '03007770004', whatsapp_opt_in: true })).body).toMatchObject({ whatsapp_opt_in: true, opted_out_by_stop: false });
    expect((await patch({ whatsapp_number: '03007770003', whatsapp_opt_in: true })).status).toBe(409);
    expect((await patch({ whatsapp_number: '03007770003' })).body).toMatchObject({ whatsapp_opt_in: false, opted_out_by_stop: true });

    // The same through the list of guardians: left out once, then entered again.
    const put = (number: string, agreed: boolean) => api.put(A, 'admin', `/students/${s.id}/guardians`, { guardians: [{ relation: 'father', name: 'F', whatsapp_number: number, is_primary: true, whatsapp_opt_in: agreed }] });
    expect((await put('03007770005', true)).status).toBe(200);
    expect((await put('03007770003', true)).status).toBe(409);
  });

  it('a STOP after the admin already switched messages off cannot be taken back by the admin', async () => {
    const s = await create(A, { whatsapp_number: '03007770006', whatsapp_opt_in: true });
    await api.patch(A, 'admin', `/students/${s.id}`, { whatsapp_opt_in: false });
    await stop('+923007770006');
    expect((await api.patch(A, 'admin', `/students/${s.id}`, { whatsapp_opt_in: true })).status).toBe(409);
  });

  it('recordOptOutByNumber (hook for the webhook task) opts the number out on guardians and students', async () => {
    const s = await create(A, { whatsapp_number: '03007770002', whatsapp_opt_in: true });
    const guardians = t.app.get(GuardiansService);
    const changed = await t.app.get(SystemTx).run((db) => guardians.recordOptOutByNumber(db, '+923007770002'));
    expect(changed).toBe(1);
    const after = (await api.get(A, 'admin', `/students/${s.id}`)).body;
    expect(after).toMatchObject({ whatsapp_opt_in: false, opted_out_by_stop: true });
  });
});

describe('duplicate and conflict handling', () => {
  it('a typed duplicate admission number is a 409 and a typed number in the format moves the counter', async () => {
    const first = await create(A, { admission_no: 'LEGACY-1' });
    expect(first.admission_no).toBe('LEGACY-1');
    const dup = await api.post(A, 'admin', '/students', body(A, { admission_no: 'LEGACY-1' }));
    expect(dup.status).toBe(409); expect(dup.body.error.code).toBe('duplicate');
    const typed = await create(A, { admission_no: '2026-0500' });
    expect(typed.admission_no).toBe('2026-0500');
    const next = await create(A);
    expect(next.admission_no).toBe('2026-0501');
  });

  it('the same child is added only once, also when the request is sent twice at the same moment', async () => {
    const child = body(A, { name: 'Zoya Malik' });
    const both = await Promise.all([api.post(A, 'admin', '/students', child), api.post(A, 'admin', '/students', child)]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
    const again = await api.post(A, 'admin', '/students', { ...child, name: 'zoya malik', roll_no: 88 });
    expect(again.body.error).toMatchObject({ code: 'duplicate', details: [{ field: 'name', code: 'student_exists' }] });
    expect((await api.post(A, 'admin', '/students', { ...child, name: 'Zara Malik' })).status).toBe(201); // a twin
    const id = both.find((r) => r.status === 201)!.body.id;
    await api.del(A, 'admin', `/students/${id}`);
    expect((await api.post(A, 'admin', '/students', child)).status).toBe(201); // the first one was removed
  });

  it('a duplicate roll number in a section is a 409; PATCH may move a student to another section', async () => {
    const a = await create(A, { roll_no: 77 });
    expect((await api.post(A, 'admin', '/students', body(A, { roll_no: 77 }))).status).toBe(409);
    const moved = await api.patch(A, 'admin', `/students/${a.id}`, { section_id: A.sectionB });
    expect(moved.status).toBe(200); expect(moved.body.enrollment).toMatchObject({ section_id: A.sectionB, section_name: 'B', roll_no: null }); // roll numbers belong to a section, so a move clears it
  });
});

describe('admission numbers', () => {
  it('20 concurrent creates never produce a duplicate number, and the counter agrees', async () => {
    const before = await api.get(A, 'admin', '/settings/admission-numbering/preview');
    const start = before.body.counter as number;
    const res = await Promise.all(Array.from({ length: 20 }, () => api.post(A, 'admin', '/students', body(A))));
    expect(res.map((r) => r.status)).toEqual(Array(20).fill(201));
    const nos = res.map((r) => r.body.admission_no as string);
    expect(new Set(nos).size).toBe(20);
    const seqs = nos.map((n) => Number(n.split('-')[1])).sort((x, y) => x - y);
    expect(seqs[0]).toBe(start + 1); expect(seqs[19]).toBe(start + 20); // no gaps, no repeats
    expect((await api.get(A, 'admin', '/settings/admission-numbering/preview')).body.counter).toBe(start + 20);
  });

  it('the counter is not reused after a delete, and a deleted number stays reserved', async () => {
    const x = await create(A); const y = await create(A);
    const n = Number(y.admission_no.split('-')[1]);
    expect((await api.del(A, 'admin', `/students/${y.id}`)).status).toBe(204);
    const z = await create(A);
    expect(Number(z.admission_no.split('-')[1])).toBe(n + 1);
    const typed = await api.post(A, 'admin', '/students', body(A, { admission_no: y.admission_no }));
    expect(typed.status).toBe(409);
    expect(x.admission_no).not.toBe(z.admission_no);
  });

  it('numbers are per school: school B starts at its own 0001', async () => {
    const s = await create(B);
    expect(s.admission_no).toBe('2026-0001');
  });

  it('uses the format from school settings (prefix, year, digits) and previews without consuming', async () => {
    const C = await seedSchool(t.db, 'Gamma');
    await t.db.withSchool(C.schoolId, 'admin', (tx) => tx.query(`INSERT INTO school_settings(school_id, admission_prefix, admission_include_year, admission_digits) VALUES ($1,'GHS',true,3)`, [C.schoolId]));
    const p1 = await api.get(C, 'admin', '/settings/admission-numbering/preview');
    expect(p1.status).toBe(200);
    expect(p1.body).toEqual({ next: 'GHS-2026-001', year: 2026, example_after: ['GHS-2026-002', 'GHS-2026-003'], counter: 0 });
    const p2 = await api.get(C, 'admin', '/settings/admission-numbering/preview');
    expect(p2.body.next).toBe('GHS-2026-001'); // not consumed
    const s = await create(C);
    expect(s.admission_no).toBe('GHS-2026-001');
    expect((await api.get(C, 'admin', '/settings/admission-numbering/preview')).body).toMatchObject({ next: 'GHS-2026-002', counter: 1 });
    expect((await api.get(C, 'teacher', '/settings/admission-numbering/preview')).status).toBe(403);
    expect((await api.get(C, 'admin', `/settings/admission-numbering/preview?sessionId=${randomUUID()}`)).status).toBe(404);
  });
});

describe('guardians', () => {
  it('replaces contacts: exactly one primary, numbers normalised, consent kept for an unchanged number', async () => {
    const s = await create(A, { whatsapp_number: '03001110001', whatsapp_opt_in: true });
    const put = await api.put(A, 'admin', `/students/${s.id}/guardians`, { guardians: [
      { relation: 'mother', name: 'Mum', whatsapp_number: '0300 1110002', is_primary: true, whatsapp_opt_in: true },
      { relation: 'father', name: 'Dad', whatsapp_number: '+923001110001', is_primary: false, whatsapp_opt_in: true },
    ] });
    expect(put.status).toBe(200);
    expect(put.body.data.map((g: any) => [g.relation, g.whatsapp_number, g.is_primary])).toEqual([['mother', '+923001110002', true], ['father', '+923001110001', false]]);
    const student = (await api.get(A, 'admin', `/students/${s.id}`)).body;
    expect(student).toMatchObject({ whatsapp_number: '+923001110002', whatsapp_opt_in: true }); // mirror follows the primary
    const kept = (await t.db.db.query<any>(`SELECT opted_in_at, whatsapp_opt_in FROM guardians WHERE student_id=$1 AND whatsapp_number='+923001110001' AND deleted_at IS NULL`, [s.id])).rows[0];
    expect(kept.whatsapp_opt_in).toBe(true);
    const before = (await t.db.db.query<any>(`SELECT count(*)::int n FROM guardians WHERE student_id=$1 AND is_primary AND deleted_at IS NULL`, [s.id])).rows[0].n;
    expect(before).toBe(1);
  });

  it('rejects zero or two primaries, duplicate numbers, bad numbers and empty lists', async () => {
    const s = await create(A);
    const g = (n: string, primary: boolean) => ({ relation: 'guardian', name: 'G', whatsapp_number: n, is_primary: primary, whatsapp_opt_in: false });
    for (const guardians of [[g('03001110010', false)], [g('03001110011', true), g('03001110012', true)], [g('03001110013', true), g('+923001110013', false)], [g('123', true)], []]) {
      const r = await api.put(A, 'admin', `/students/${s.id}/guardians`, { guardians });
      expect(r.status).toBe(422);
    }
    expect((await api.get(A, 'admin', `/students/${s.id}/guardians`)).body.data).toHaveLength(1); // nothing changed
  });

  it('teachers see masked numbers only and cannot replace', async () => {
    const s = await create(A, { whatsapp_number: '03001110020' });
    const r = await api.get(A, 'teacher', `/students/${s.id}/guardians`);
    expect(r.status).toBe(200);
    expect(r.body.data[0]).toMatchObject({ whatsapp_number: null, whatsapp_number_masked: '********0020' });
    expect(JSON.stringify(r.body)).not.toContain('3001110020');
    expect((await api.put(A, 'teacher', `/students/${s.id}/guardians`, { guardians: [] })).status).toBe(403);
  });
});

describe('teacher scope and what a teacher can see', () => {
  it('sees only students of assigned sections, never CNIC fields, family id or the full number', async () => {
    const inA = await create(A, { section_id: A.sectionA, father_cnic: '35202-1112223-4', whatsapp_opt_in: true });
    const inB = await create(A, { section_id: A.sectionB, name: 'Hidden Student' });
    const list = await api.get(A, 'teacher', '/students?page_size=200');
    expect(list.status).toBe(200);
    const ids = list.body.data.map((s: any) => s.id);
    expect(ids).toContain(inA.id); expect(ids).not.toContain(inB.id);
    for (const s of list.body.data) expect(s.section_id).toBe(A.sectionA);

    const one = await api.get(A, 'teacher', `/students/${inA.id}`);
    expect(one.status).toBe(200);
    const text = JSON.stringify(one.body);
    expect(text).not.toMatch(/cnic/i); expect(text).not.toContain('family_id'); expect(text).not.toContain('1112223');
    expect(one.body.whatsapp_number).toBeNull();
    expect(one.body.whatsapp_number_masked).toMatch(/^\*+\d{4}$/);
    expect(text).not.toContain('enc:v1');
    expect(Object.keys(one.body)).not.toContain('father_cnic_masked');

    expect((await api.get(A, 'teacher', `/students/${inB.id}`)).status).toBe(403);
    expect((await api.get(A, 'teacher', `/students/${inB.id}/guardians`)).status).toBe(403);
    expect((await api.get(A, 'teacher', `/students/${inA.id}/family`)).status).toBe(403); // admin only
    expect((await api.get(A, 'teacher', `/students?sectionId=${A.sectionB}`)).body.data).toEqual([]);
    expect((await api.get(A, 'teacher', `/students?deleted=true`)).status).toBe(403);
    for (const call of [api.post(A, 'teacher', '/students', body(A)), api.del(A, 'teacher', `/students/${inA.id}`), api.post(A, 'teacher', `/students/${inA.id}/restore`)]) {
      expect((await call).status).toBe(403);
    }
  });

  it('a teacher with no assignment sees an empty list', async () => {
    const C = await seedSchool(t.db, 'Delta');
    await t.db.withSchool(C.schoolId, 'admin', (tx) => tx.query(`DELETE FROM teacher_assignments WHERE school_id=$1`, [C.schoolId]));
    await create(C);
    const r = await api.get(C, 'teacher', '/students');
    expect(r.status).toBe(200); expect(r.body.data).toEqual([]); expect(r.body.pagination.total).toBe(0);
  });
});

describe('search and filters', () => {
  let C: SeededSchool;
  beforeAll(async () => {
    C = await seedSchool(t.db, 'Search');
    await create(C, { name: 'Zainab Malik', roll_no: 5 });
    await create(C, { name: 'Zara Ahmed', roll_no: 6, section_id: C.sectionB });
    await create(C, { name: 'Bilal Raza', admission_no: 'OLD-77', roll_no: 7 });
  });
  const names = (r: any) => r.body.data.map((s: any) => s.name);

  it('by name (case-insensitive, partial), admission number, roll number, class and section', async () => {
    expect(names(await api.get(C, 'admin', '/students?q=zain'))).toEqual(['Zainab Malik']);
    expect(names(await api.get(C, 'admin', '/students?q=ZAR'))).toEqual(['Zara Ahmed']);
    expect(names(await api.get(C, 'admin', '/students?q=ZA'))).toEqual(['Bilal Raza', 'Zainab Malik', 'Zara Ahmed']);
    expect(names(await api.get(C, 'admin', '/students?q=old-7'))).toEqual(['Bilal Raza']);
    expect(names(await api.get(C, 'admin', '/students?admissionNo=OLD-77'))).toEqual(['Bilal Raza']);
    expect(names(await api.get(C, 'admin', '/students?q=6'))).toContain('Zara Ahmed');
    expect(names(await api.get(C, 'admin', `/students?sectionId=${C.sectionB}`))).toEqual(['Zara Ahmed']);
    expect(names(await api.get(C, 'admin', `/students?classId=${C.classId}`)).sort()).toEqual(['Bilal Raza', 'Zainab Malik', 'Zara Ahmed']);
    expect(names(await api.get(C, 'admin', `/students?classId=${C.classId}&sectionId=${C.sectionB}&q=zara`))).toEqual(['Zara Ahmed']);
    expect(names(await api.get(C, 'admin', `/students?classId=${randomUUID()}`))).toEqual([]);
    expect(names(await api.get(C, 'admin', '/students?q=nobody'))).toEqual([]);
  });

  it('returns the summary shape with masked numbers and pages the result', async () => {
    const r = await api.get(C, 'admin', '/students?page=1&page_size=2');
    expect(r.body.pagination).toEqual({ page: 1, page_size: 2, total: 3, total_pages: 2 });
    expect(r.body.data[0]).toEqual({ id: expect.any(String), admission_no: expect.any(String), name: 'Bilal Raza', father_name: expect.any(String), class_name: `Class of Search`, section_name: 'A', section_id: C.sectionA, roll_no: 7, whatsapp_opt_in: false, whatsapp_number_masked: expect.stringMatching(/^\*+\d{4}$/) });
    expect(JSON.stringify(r.body)).not.toMatch(/\+92|cnic/i);
    expect((await api.get(C, 'admin', '/students?page_size=500')).status).toBe(422);
  });
});

describe('family (siblings by father CNIC hash)', () => {
  it('links siblings with the same CNIC however it is typed, and re-links when the CNIC changes', async () => {
    const F = await seedSchool(t.db, 'Family');
    const one = await create(F, { father_cnic: '35202-5550001-1', name: 'Sib One', whatsapp_number: '03001230001' });
    const two = await create(F, { father_cnic: '3520255500011', name: 'Sib Two', whatsapp_number: '03001230002' });
    const other = await create(F, { father_cnic: '35202-5550002-1', name: 'Not A Sibling', whatsapp_number: '03001230003' });
    expect(one.family_id).toBe(two.family_id); expect(one.family_id).not.toBe(other.family_id);
    const fam = await api.get(F, 'admin', `/students/${one.id}/family`);
    expect(fam.body.family_id).toBe(one.family_id);
    expect(fam.body.members.map((m: any) => m.name)).toEqual(['Sib One', 'Sib Two']);
    expect(JSON.stringify(fam.body)).not.toMatch(/5550001/);
    await api.patch(F, 'admin', `/students/${two.id}`, { father_cnic: '35202-5550002-1' });
    const fam2 = await api.get(F, 'admin', `/students/${other.id}/family`);
    expect(fam2.body.members.map((m: any) => m.name)).toEqual(['Not A Sibling', 'Sib Two']);
    expect((await api.get(F, 'admin', `/students/${one.id}/family`)).body.members.map((m: any) => m.name)).toEqual(['Sib One']);
  });

  it('is isolated per school: the same CNIC in another school is not a sibling', async () => {
    const G1 = await seedSchool(t.db, 'FamG1'); const G2 = await seedSchool(t.db, 'FamG2');
    const a = await create(G1, { father_cnic: '35202-9990001-1' }); await create(G2, { father_cnic: '35202-9990001-1' });
    expect((await api.get(G1, 'admin', `/students/${a.id}/family`)).body.members).toHaveLength(1);
  });
});

describe('soft delete and restore', () => {
  it('deleting hides the student everywhere; restore brings it back with the same number', async () => {
    const s = await create(A);
    expect((await api.del(A, 'admin', `/students/${s.id}`)).status).toBe(204);
    expect((await api.get(A, 'admin', `/students/${s.id}`)).status).toBe(404);
    expect((await api.get(A, 'admin', `/students?q=${encodeURIComponent(s.name)}`)).body.data).toEqual([]);
    expect((await api.del(A, 'admin', `/students/${s.id}`)).status).toBe(404);
    const trash = await api.get(A, 'admin', `/students?deleted=true&q=${encodeURIComponent(s.name)}`);
    expect(trash.body.data.map((x: any) => x.id)).toEqual([s.id]);
    const back = await api.post(A, 'admin', `/students/${s.id}/restore`);
    expect(back.status).toBe(201);
    expect(back.body).toMatchObject({ id: s.id, admission_no: s.admission_no });
    expect(back.body.deleted_at).toBeUndefined();
    expect((await api.get(A, 'admin', `/students/${s.id}`)).status).toBe(200);
    expect((await api.post(A, 'admin', `/students/${s.id}/restore`)).status).toBe(404); // not deleted any more
    const row = (await t.db.db.query<any>(`SELECT deleted_at FROM students WHERE id=$1`, [s.id])).rows[0];
    expect(row.deleted_at).toBeNull();
  });
});

describe('tenant isolation through the API', () => {
  it('school B cannot see, change, delete or guard-edit school A students', async () => {
    const s = await create(A);
    expect((await api.get(B, 'admin', `/students/${s.id}`)).status).toBe(404);
    expect((await api.patch(B, 'admin', `/students/${s.id}`, { name: 'x' })).status).toBe(404);
    expect((await api.del(B, 'admin', `/students/${s.id}`)).status).toBe(404);
    expect((await api.get(B, 'admin', `/students/${s.id}/guardians`)).status).toBe(404);
    expect((await api.get(B, 'admin', `/students/${s.id}/family`)).status).toBe(404);
    const list = await api.get(B, 'admin', `/students?q=${encodeURIComponent(s.name)}`);
    expect(list.body.data).toEqual([]);
  });

  it('unauthenticated and wrong-role callers are refused', async () => {
    expect((await request(t.http).get('/api/v1/students')).status).toBe(401);
    const super_ = await signTestToken({ role: 'super_admin' });
    expect((await request(t.http).get('/api/v1/students').set('Authorization', `Bearer ${super_}`)).status).toBe(403);
  });
});

describe('secrets never leak', () => {
  it('no audit row holds a CNIC, its hash or ciphertext, or a full phone number', async () => {
    const rows = (await t.db.db.query<any>(`SELECT before, after FROM audit_logs WHERE entity='student'`)).rows;
    expect(rows.length).toBeGreaterThan(10);
    // Random ids are left out: their digits can look like a phone number by chance.
    const text = JSON.stringify(rows).replace(/\b[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/g, '<id>');
    expect(text).not.toMatch(/\d{5}-?\d{7}-?\d/);
    expect(text).not.toMatch(/enc:v1/);
    expect(text).not.toMatch(/[0-9a-f]{64}/);
    expect(text).not.toMatch(/\+92\d{10}|03\d{9}/);
  });

  it('nothing written to stdout, stderr or the console during this run contains a CNIC, its hash or a full phone number', () => {
    const text = out.join('\n');
    expect(text).not.toContain(CNIC); expect(text).not.toContain(CNIC_DIGITS);
    expect(text).not.toMatch(/35202-?\d{7}-?\d/);
    expect(text).not.toMatch(/enc:v1/);
    expect(text).not.toMatch(/\+923\d{9}/);
    expect(text).not.toContain(PHONE_LOCAL);
  });
});

describe('listing recipients for other tasks', () => {
  it('listSectionRecipients returns primary guardian consent and a masked number, skipping deleted students', async () => {
    const R = await seedSchool(t.db, 'Recipients');
    const on = await create(R, { name: 'Consented', roll_no: 1, whatsapp_number: '03001119991', whatsapp_opt_in: true, preferred_language: 'ur' });
    await create(R, { name: 'NoConsent', roll_no: 2, whatsapp_number: '03001119992' });
    const gone = await create(R, { name: 'Gone', roll_no: 3 }); await api.del(R, 'admin', `/students/${gone.id}`);
    const guardians = t.app.get(GuardiansService);
    const rows = await t.app.get(SystemTx).run((db) => guardians.listSectionRecipients(db, R.sectionA, { schoolId: R.schoolId }));
    expect(rows.map((r: any) => [r.name, r.optedIn, r.eligible, r.preferredLanguage])).toEqual([['Consented', true, true, 'ur'], ['NoConsent', false, false, null]]);
    expect(rows[0].whatsappE164).toBe('+923001119991'); expect(rows[0].whatsappMasked).toBe('********9991'); expect(rows[0].studentId).toBe(on.id);
  });
});

describe('sent later by a phone', () => {
  it('adds a student once, however often it is sent, also at the same moment', async () => {
    const b: any = body(A, { id: randomUUID() });
    const both = await Promise.all([api.post(A, 'admin', '/students', b), api.post(A, 'admin', '/students', b)]);
    const again = await api.post(A, 'admin', '/students', b);
    expect([...both, again].map((r) => [r.status, r.body.id, r.body.admission_no])).toEqual(Array(3).fill([201, b.id, again.body.admission_no]));
    await api.del(A, 'admin', `/students/${b.id}`);
    expect((await api.post(A, 'admin', '/students', b)).status).toBe(409);
    expect((await api.post(B, 'admin', '/students', body(B, { id: b.id }))).status).toBeGreaterThanOrEqual(400); // another school learns nothing and gets nothing
  });

  it('combines changes to different fields, and refuses one to a field that changed meanwhile', async () => {
    const s = await create(A, { monthly_fee: 3000 });
    const url = `/students/${s.id}`;
    expect((await api.patch(A, 'admin', url, { address: 'New street' })).status).toBe(200);
    const name = await api.patch(A, 'admin', url, { name: 'Right Name', base: { name: s.name } });
    expect(name.body).toMatchObject({ name: 'Right Name', address: 'New street' });
    expect((await api.patch(A, 'admin', url, { name: 'Right Name', base: { name: s.name } })).status).toBe(200); // the answer to the first got lost
    const clash = await api.patch(A, 'admin', url, { address: 'Other street', name: 'Right Name', base: { address: s.address, name: s.name } });
    expect(clash.status).toBe(409);
    expect(clash.body.error.details.map((d: any) => [d.field, d.code])).toEqual([['address', 'changed']]);
    expect((await api.get(A, 'admin', url)).body.address).toBe('New street');
  });

  it('takes a fee and its discount as one, and tells a changed CNIC by the family', async () => {
    const s = await create(A, { monthly_fee: 3000 });
    const url = `/students/${s.id}`;
    await api.patch(A, 'admin', url, { monthly_fee: 2000 });
    const r = await api.patch(A, 'admin', url, { fee_discount: 500, base: { monthly_fee: 3000, fee_discount: 0 } });
    expect(r.body.error.details.map((d: any) => d.field)).toEqual(['monthly_fee']);
    await api.patch(A, 'admin', url, { father_cnic: '35202-7777777-1' });
    const base = { family_id: s.family_id };
    expect((await api.patch(A, 'admin', url, { father_cnic: '35202-7777777-1', base })).status).toBe(200);
    const other = await api.patch(A, 'admin', url, { father_cnic: '35202-8888888-1', base });
    expect([other.status, other.body.error.details[0].field]).toEqual([409, 'father_cnic']);
  });

  it('hands out numbers and cards that work once their student is added', async () => {
    const [x, y] = await Promise.all([1, 2].map(() => api.post(A, 'admin', '/students/reserve', { numbers: 20, cards: 2 })));
    expect(x.status).toBe(200);
    expect(new Set([...x.body.numbers, ...y.body.numbers]).size).toBe(40);
    const card = x.body.cards[0];
    const check = async () => (await api.post(A, 'admin', '/qr/verify', { token: card.token })).body;
    expect(await check()).toMatchObject({ valid: false, reason: 'unknown_student' });
    const s = await create(A, { id: card.student_id, admission_no: x.body.numbers[3] });
    expect(s.enrollment.id).toBe(s.id); // so a phone can enter marks before the student has arrived
    expect(s.admission_no).toBe(x.body.numbers[3]);
    expect(await check()).toMatchObject({ valid: true, student: { id: s.id } });
    expect((await create(A)).admission_no > y.body.numbers[19]).toBe(true); // nobody else gets a reserved number
    for (const url of ['/students/reserve']) expect((await api.post(A, 'teacher', url, { numbers: 1, cards: 1 })).status).toBe(403);
  });

  it('replaces a card once, with the one the phone has printed', async () => {
    const s = await create(A);
    const mine = async (role: 'admin' | 'teacher' = 'admin') => (await api.get(A, role, `/sections/${A.sectionA}/students`)).body.data.find((c: any) => c.student.id === s.id);
    const before = await mine();
    for (let i = 0; i < 2; i++) expect((await api.post(A, 'admin', `/students/${s.id}/qr/regenerate`, { version: 2 })).body).toMatchObject({ qr_version: 2, token: before.next_token });
    expect((await api.post(A, 'admin', '/qr/verify', { token: before.token })).body.reason).toBe('old_version');
    expect((await api.post(A, 'admin', `/students/${s.id}/qr/regenerate`, { version: 4 })).status).toBe(409);
    expect((await api.post(A, 'admin', `/students/${s.id}/qr/regenerate`)).body.qr_version).toBe(3); // as older apps ask
    expect((await mine()).student).toEqual((await api.get(A, 'admin', `/students/${s.id}`)).body);
    expect(await mine('teacher')).toEqual({ student: (await api.get(A, 'teacher', `/students/${s.id}`)).body, token: null, next_token: null });
    expect((await api.get(B, 'admin', `/sections/${A.sectionA}/students`)).status).toBe(404);
    expect((await api.get(B, 'teacher', `/sections/${A.sectionA}/students`)).status).toBeGreaterThanOrEqual(403);
  });
});
