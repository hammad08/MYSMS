import { randomUUID } from 'crypto';
import request from 'supertest';
import { seedExam, ExamFixture } from '../exams/testing/fixtures';
import { newKeyPair, privateKeyOf, signToken } from '../qr/qr-token';
import { bearer, Env, startEnv, Who } from '../staff/testing/helpers';
import type { SeededSchool } from '../common/testing/fixtures';
import { AttendanceService } from './attendance.service';

jest.setTimeout(120_000);
let env: Env, A: SeededSchool, fx: ExamFixture, fxB: ExamFixture;
const PORT = 54704, NOW = '2026-12-22T06:00:00Z'; // Tuesday, 11:00 in Pakistan

const as = async (who: Who, method: 'get' | 'post' | 'put' | 'patch', url: string, body?: object, s = A) => request(env.t.http)[method](`/api/v1${url}`).set('Authorization', await bearer(who, s)).send(body);
const sql = async (q: string, p: unknown[] = []) => (await env.t.db.admin.query<any>(q, p)).rows;
const cardOf = async (id: string, s = A) => (await as('admin', 'get', `/students/${id}/qr`, undefined, s)).body.token as string;
const kid = (i: number) => fx.students[i];
const scan = (token: string, at: string, over: object = {}, who: Who = 'teacher') => as(who, 'post', '/attendance/scan', { token, section_id: A.sectionA, date: at.slice(0, 10), client_uuid: randomUUID(), scanned_at: at, ...over });
const item = (i: number, over: object = {}) => ({ client_uuid: randomUUID(), student_id: kid(i).studentId, section_id: A.sectionA, date: '2026-12-22', status: 'present', source: 'manual', recorded_at: '2026-12-22T03:00:00Z', ...over });
const sync = (entries: object[], who: Who = 'teacher') => as(who, 'post', '/attendance/sync', { device_id: 'phone-1', entries });
const daily = async (date = '2026-12-22', section = A.sectionA) => (await as('admin', 'get', `/attendance/daily?sectionId=${section}&date=${date}`)).body;

beforeAll(async () => {
  env = await startEnv(PORT); A = env.A;
  fx = await seedExam(env.t.db, A, 5); fxB = await seedExam(env.t.db, env.B, 1);
  await sql(`UPDATE enrollments SET created_at = '2026-11-01T05:00:00Z'`);
  env.t.app.get(AttendanceService).now = () => new Date(NOW);
});
afterAll(() => env?.close());
beforeEach(async () => { for (const t of ['attendance_conflicts', 'attendance_corrections', 'attendance_days', 'attendance']) await sql(`DELETE FROM ${t}`); });

describe('QR cards', () => {
  it('gives the admin a card and staff the public key; the private key is stored encrypted', async () => {
    const c = await as('admin', 'get', `/students/${kid(0).studentId}/qr`);
    expect(c.body).toMatchObject({ student_id: kid(0).studentId, student_name: 'Student 1', section_name: 'A', qr_version: 1 });
    expect(Buffer.from(c.body.png_base64, 'base64').subarray(1, 4).toString()).toBe('PNG');
    expect((await as('teacher', 'get', `/students/${kid(0).studentId}/qr`)).status).toBe(403);
    const k = await as('teacher', 'get', '/qr/public-key');
    expect(k.body).toMatchObject({ school_id: A.schoolId, algorithm: 'Ed25519', key_id: expect.any(String) });
    expect((await as('gate', 'get', '/qr/public-key')).status).toBe(403);
    const [row] = await sql(`SELECT * FROM school_qr_keys WHERE school_id=$1`, [A.schoolId]);
    expect(row.public_key).toBe(k.body.public_key); expect(row.private_key_enc).toMatch(/^enc:v1:/);
  });

  it('refuses forged cards, cards of another school and lost cards that were replaced', async () => {
    const good = await cardOf(kid(0).studentId);
    expect((await as('teacher', 'post', '/qr/verify', { token: good })).body).toMatchObject({ valid: true, reason: null, student: { id: kid(0).studentId } });
    const forged = signToken({ schoolId: A.schoolId, studentId: kid(0).studentId, version: 1 }, privateKeyOf(newKeyPair()));
    const foreign = await cardOf(fxB.students[0].studentId, env.B);
    const again = await as('admin', 'post', `/students/${kid(0).studentId}/qr/regenerate`);
    expect(again.body.qr_version).toBe(2);
    for (const [token, reason] of [['nonsense', 'bad_signature'], [forged, 'bad_signature'], [foreign, 'wrong_school'], [good, 'old_version']]) {
      expect((await as('teacher', 'post', '/qr/verify', { token })).body).toEqual({ valid: false, reason, student: null });
      expect((await scan(token, '2026-12-22T03:00:00Z')).body).toEqual({ result: 'invalid', student: null, entry: null, first_marked_at: null, reason });
    }
    expect((await scan(again.body.token, '2026-12-22T03:00:00Z')).body.result).toBe('marked');
    expect(await sql(`SELECT count(*)::int AS n FROM attendance`)).toEqual([{ n: 1 }]);
    expect((await sql(`SELECT before, after FROM audit_logs WHERE action='student.qr_regenerate'`))[0]).toMatchObject({ before: { qr_version: 1 }, after: { qr_version: 2 } });
  });

  it('prints the section sheet for the admin', async () => {
    const r = await as('admin', 'get', `/sections/${A.sectionA}/qr-cards.pdf`).then((x) => x);
    expect(r.status).toBe(200); expect(r.headers['content-type']).toBe('application/pdf');
    expect((await as('teacher', 'get', `/sections/${A.sectionA}/qr-cards.pdf`)).status).toBe(403);
    expect((await as('admin', 'get', `/sections/${env.B.sectionA}/qr-cards.pdf`)).status).toBe(404);
    const one = await as('admin', 'get', `/sections/${A.sectionA}/qr-cards.pdf?studentId=${kid(1).studentId}`);
    expect(one.status).toBe(200); expect(one.body.length).toBeLessThan(r.body.length);
    expect((await as('admin', 'get', `/sections/${A.sectionB}/qr-cards.pdf?studentId=${kid(1).studentId}`)).status).toBe(404);
  });
});

describe('scanning', () => {
  it('marks present or late by the cut-off, and the first entry stays', async () => {
    const t1 = await cardOf(kid(1).studentId), t2 = await cardOf(kid(2).studentId);
    const first = await scan(t1, '2026-12-22T03:00:00Z');
    expect(first.body).toMatchObject({ result: 'marked', student: { name: 'Student 2' }, entry: { status: 'present', source: 'qr', corrected: false } });
    expect((await scan(t2, '2026-12-22T03:31:00Z')).body.entry.status).toBe('late');
    const again = await scan(t1, '2026-12-22T04:10:00Z');
    expect(again.body).toMatchObject({ result: 'already_marked', first_marked_at: '2026-12-22T03:00:00.000Z', reason: null, entry: { id: first.body.entry.id, status: 'present' } });
    expect(await sql(`SELECT 1 FROM attendance_conflicts`)).toHaveLength(0);
  });

  it('two phones scanning one child at once make one entry', async () => {
    const t = await cardOf(kid(1).studentId);
    const rs = await Promise.all([1, 2, 3, 4].map(() => scan(t, '2026-12-22T03:00:00Z')));
    expect(rs.map((r) => r.body.result).sort()).toEqual(['already_marked', 'already_marked', 'already_marked', 'marked']);
  });

  it('serves the gate phone without a section and without contact details', async () => {
    const r = await scan(await cardOf(kid(1).studentId), '2026-12-22T03:00:00Z', { section_id: undefined }, 'gate');
    expect(r.body).toMatchObject({ result: 'marked', student: { name: 'Student 2', whatsapp_number_masked: '' } });
  });

  it('refuses wrong sections, days and clocks', async () => {
    const t = await cardOf(kid(1).studentId);
    expect((await scan(t, '2026-12-22T03:00:00Z', { section_id: A.sectionB })).status).toBe(403);
    expect((await scan(t, '2026-12-22T03:00:00Z', { section_id: A.sectionB }, 'admin')).body).toMatchObject({ result: 'invalid', reason: 'other_section' });
    expect((await scan(t, '2026-12-22T07:00:00Z')).status).toBe(422); // an hour ahead of the server
    expect((await scan(t, '2026-12-20T03:00:00Z')).body.error.details[0].code).toBe('weekly_off');
    expect((await scan(t, '2026-12-22T03:00:00Z', { date: '2026-12-21' })).status).toBe(422);
    expect((await scan(t, '2026-12-22T03:00:00')).status).toBe(422); // no zone
    expect((await scan(await cardOf(fx.students[1].studentId), '2026-12-22T03:00:00Z', {}, 'super_admin')).status).toBe(403);
  });
});

describe('Save attendance', () => {
  it('scans count only after the review is saved; unscanned children become absent unless chosen', async () => {
    await scan(await cardOf(kid(1).studentId), '2026-12-22T03:00:00Z');
    expect(await daily()).toMatchObject({ taken: false, counts: { present: 0, absent: 0, late: 0, leave: 0, unmarked: 5 }, entries: [] });
    const rev = (await as('teacher', 'get', `/attendance/review?sectionId=${A.sectionA}&date=2026-12-22`)).body;
    expect(rev.saved).toBe(false); expect(rev.scanned).toHaveLength(1);
    expect(rev.unscanned.map((u: any) => [u.student.name, u.proposed_status])).toEqual([['Student 1', 'absent'], ['Student 3', 'absent'], ['Student 4', 'absent'], ['Student 5', 'absent']]);
    const body = { section_id: A.sectionA, date: '2026-12-22', decisions: [{ student_id: kid(2).studentId, status: 'leave' }] };
    expect((await as('teacher', 'post', '/attendance/review/confirm', body)).body).toEqual({ saved: 4, duplicates: [], unmarked: 0 });
    expect(await daily()).toMatchObject({ taken: true, counts: { present: 1, absent: 3, late: 0, leave: 1, unmarked: 0 } });
    const twice = await as('teacher', 'post', '/attendance/review/confirm', body);
    expect(twice.body.saved).toBe(0); expect(twice.body.duplicates).toHaveLength(1);
  });

  it('shows which sections are saved today, and a teacher only their own', async () => {
    const status = async (who: Who, q = '') => (await as(who, 'get', `/attendance/status${q}`)).body;
    await sync([item(0, { source: 'qr', token: await cardOf(kid(0).studentId) })]); // a scan alone does not save the day
    const none = await status('teacher');
    expect(none).toEqual({ date: '2026-12-22', day_off: false, sections: [{ section_id: A.sectionA, class_name: expect.any(String), section_name: 'A', saved: false, counts: null }] });
    await as('teacher', 'post', '/attendance/review/confirm', { section_id: A.sectionA, date: '2026-12-22', decisions: [] });
    expect((await status('teacher')).sections).toEqual([{ ...none.sections[0], saved: true, counts: { present: 1, absent: 4, late: 0, leave: 0 } }]);
    expect((await status('admin')).sections.map((s: any) => s.section_id)).toEqual([A.sectionA]); // section B has no children
    expect((await status('admin', '?date=2026-12-20')).day_off).toBe(true);
    expect((await status('admin', '?date=2031-01-01')).sections).toEqual([]);
    // Nobody was missing on a day before the first child joined.
    await sql(`UPDATE enrollments SET created_at = '2026-12-22T05:00:00Z'`);
    expect((await status('admin', '?date=2026-12-21')).sections).toEqual([]);
    expect((await status('admin')).sections).toHaveLength(1);
    expect((await as('admin', 'get', '/attendance/status?date=today')).status).toBe(422);
    expect((await as('gate', 'get', '/attendance/status')).status).toBe(403);
  });

  it('a day saved with one child still proposes absent for the rest, but not for a child who joined later', async () => {
    await sync([item(0)]);
    await sql(`UPDATE enrollments SET created_at = '2026-12-01T05:00:00Z'`);
    await sql(`UPDATE enrollments SET created_at = '2026-12-23T05:00:00Z' WHERE id = $1`, [kid(4).enrollmentId]);
    const rev = (await as('teacher', 'get', `/attendance/review?sectionId=${A.sectionA}&date=2026-12-22`)).body;
    expect(rev.saved).toBe(true); expect(rev.unscanned.map((u: any) => u.proposed_status)).toEqual(['absent', 'absent', 'absent', null]);
    expect((await as('teacher', 'post', '/attendance/review/confirm', { section_id: A.sectionA, date: '2026-12-22', decisions: [] })).body).toEqual({ saved: 3, duplicates: [], unmarked: 1 });
    // The child who joined on the 23rd is not missing on the 22nd.
    expect((await daily()).counts).toEqual({ present: 1, absent: 3, late: 0, leave: 0, unmarked: 0 });
    await sql(`UPDATE enrollments SET created_at = '2026-11-01T05:00:00Z'`);
    expect((await daily()).counts.unmarked).toBe(1);
    const log = (await as('admin', 'get', '/audit-logs?entity=attendance,attendance_day')).body.data;
    expect(log.map((l: any) => l.action)).toContain('attendance.save');
  });

  it('manual save keeps earlier entries and reports a different status as a conflict', async () => {
    const save = (entries: object[], who: Who = 'teacher', section = A.sectionA) => as(who, 'post', '/attendance/manual', { section_id: section, date: '2026-12-21', entries });
    expect((await save([{ student_id: kid(0).studentId, status: 'present' }, { student_id: kid(1).studentId, status: 'late' }])).body).toEqual({ saved: 2, duplicates: [], unmarked: 3 });
    const r = await save([{ student_id: kid(0).studentId, status: 'absent' }, { student_id: kid(1).studentId, status: 'late' }]);
    expect(r.body.saved).toBe(0); expect(r.body.duplicates.map((d: any) => d.status)).toEqual(['present', 'late']);
    await save([{ student_id: kid(0).studentId, status: 'absent' }]); // saved again: still one conflict to look at
    const c = (await as('teacher', 'get', '/attendance/conflicts?resolved=false')).body;
    expect(c.pagination.total).toBe(1);
    expect(c.data[0]).toMatchObject({ student_name: 'Student 1', rejected_status: 'absent', rejected_source: 'manual', resolved: false, kept: { status: 'present' } });
    expect((await save([])).status).toBe(422); // would mark the day as taken with nobody on it
    expect((await save([{ student_id: kid(0).studentId, status: 'present' }], 'teacher', A.sectionB)).status).toBe(403);
    expect((await save([{ student_id: kid(0).studentId, status: 'present' }], 'admin', A.sectionB)).status).toBe(422);
    expect((await save([{ student_id: kid(0).studentId, status: 'present' }, { student_id: kid(0).studentId, status: 'late' }])).status).toBe(422);
    expect((await save([], 'gate')).status).toBe(403);
  });
});

describe('offline sync', () => {
  it('may be repeated without harm and answers every item', async () => {
    const entries = [item(0), item(1, { status: 'leave' }), item(2, { date: '2026-12-23' }), item(3, { section_id: A.sectionB }), item(4, { student_id: randomUUID() })];
    const a = await sync(entries), b = await sync(entries);
    expect(a.body.accepted.map((x: any) => x.client_uuid)).toEqual([entries[0].client_uuid, entries[1].client_uuid]);
    expect(a.body.conflict.map((x: any) => [x.reason, x.existing])).toEqual([['future_date', null], ['other_section', null], ['not_enrolled', null]]);
    expect(b.body.accepted).toEqual([]); expect(b.body.duplicate.map((x: any) => x.reason)).toEqual(['same_client_uuid', 'same_client_uuid']);
    expect((await daily()).counts).toMatchObject({ present: 1, leave: 1, unmarked: 3 });
  });

  it('keeps the first entry, records the other once, and an admin decides', async () => {
    await sync([item(0)]);
    const other = item(0, { status: 'absent' });
    for (let i = 0; i < 2; i++) expect((await sync([other])).body.conflict).toEqual([expect.objectContaining({ client_uuid: other.client_uuid, submitted_status: 'absent', reason: 'different_status', existing: expect.objectContaining({ status: 'present' }) })]);
    expect(await sql(`SELECT 1 FROM attendance_conflicts`)).toHaveLength(1);
    const [{ id }] = await sql(`SELECT id FROM attendance`);
    expect((await as('admin', 'patch', `/attendance/${id}`, { status: 'absent', reason: 'Parent called' })).body).toMatchObject({ status: 'absent', corrected: true, corrected_at: expect.stringMatching(/^\d{4}-.*Z$/), correction_reason: 'Parent called' });
    expect((await as('admin', 'get', '/attendance/conflicts?resolved=false')).body.pagination.total).toBe(0);
    expect((await sync([item(0)])).body.conflict[0].existing.status).toBe('absent'); // the admin's edit wins over a late upload
  });

  it('works out scan status itself, uses the earliest scan, and catches a card replaced while the phone was offline', async () => {
    const old = await cardOf(kid(3).studentId), t4 = await cardOf(kid(4).studentId);
    await as('admin', 'post', `/students/${kid(3).studentId}/qr/regenerate`);
    const r = await sync([
      item(4, { source: 'qr', token: t4, recorded_at: '2026-12-22T04:00:00Z' }), item(4, { source: 'qr', token: t4, status: 'late', recorded_at: '2026-12-22T03:10:00Z' }),
      item(3, { source: 'qr', token: old }), item(2, { source: 'qr', token: t4 }),
    ], 'gate');
    expect(r.body.accepted).toHaveLength(1); expect(r.body.duplicate).toHaveLength(1);
    expect(r.body.conflict.map((c: any) => c.reason)).toEqual(['old_version', 'bad_signature']);
    expect(await sql(`SELECT status FROM attendance`)).toEqual([{ status: 'present' }]);
    expect((await sync([item(1)], 'gate')).body.conflict[0].reason).toBe('gate_scans_only');
    expect((await daily()).taken).toBe(false); // scans alone never save a day
  });

  it('answers a repeated upload as stored even when the card was replaced in between', async () => {
    const scanned = item(2, { source: 'qr', token: await cardOf(kid(2).studentId) });
    const first = await sync([scanned], 'gate');
    await as('admin', 'post', `/students/${kid(2).studentId}/qr/regenerate`);
    expect((await sync([scanned], 'gate')).body).toEqual({ accepted: [], duplicate: [{ client_uuid: scanned.client_uuid, id: first.body.accepted[0].id, reason: 'same_client_uuid' }], conflict: [] });
  });

  it('refuses a teacher\'s entries for other sections, and one id used for two children', async () => {
    await sql(`UPDATE enrollments SET section_id=$1 WHERE id=$2`, [A.sectionB, kid(4).enrollmentId]);
    try { expect((await sync([item(4, { section_id: A.sectionB })])).body.conflict[0].reason).toBe('not_assigned'); }
    finally { await sql(`UPDATE enrollments SET section_id=$1 WHERE id=$2`, [A.sectionA, kid(4).enrollmentId]); }
    const one = item(0);
    const r = await sync([one, item(1, { client_uuid: one.client_uuid })]);
    expect(r.body.accepted).toHaveLength(1); expect(r.body.conflict[0].reason).toBe('client_uuid_reused');
  });
});

describe('corrections', () => {
  const mark = async (i: number, status = 'present') => { await sync([item(i, { status })]); return (await sql(`SELECT id FROM attendance WHERE enrollment_id=$1`, [kid(i).enrollmentId]))[0].id as string; };
  it('a teacher corrects their own section with a reason; an admin\'s correction is final for teachers; all of it is logged', async () => {
    const id = await mark(0), fix = (who: Who, status: string, reason?: string) => as(who, 'patch', `/attendance/${id}`, { status, reason });
    expect((await fix('teacher', 'leave')).status).toBe(422);
    expect((await fix('teacher', 'leave', '   ')).status).toBe(422);
    expect((await fix('teacher', 'present', 'No change')).status).toBe(422);
    expect((await fix('teacher', 'leave', 'Letter received')).body).toMatchObject({ status: 'leave', correction_reason: 'Letter received' });
    expect((await fix('admin', 'absent', 'Letter was for another day')).status).toBe(200);
    expect((await fix('teacher', 'leave', 'Letter received')).status).toBe(403);
    expect(await sql(`SELECT old_status, new_status FROM attendance_corrections ORDER BY created_at`)).toEqual([{ old_status: 'present', new_status: 'leave' }, { old_status: 'leave', new_status: 'absent' }]);
    const log = await sql(`SELECT actor_role, before->>'status' AS was, after->>'status' AS now, reason FROM audit_logs WHERE action='attendance.correct' AND entity_id=$1 ORDER BY created_at`, [id]);
    expect(log).toEqual([{ actor_role: 'teacher', was: 'present', now: 'leave', reason: 'Letter received' }, { actor_role: 'admin', was: 'leave', now: 'absent', reason: 'Letter was for another day' }]);
  });
  it('a correction made offline may arrive twice, and does not undo one that somebody else made meanwhile', async () => {
    const id = await mark(1), late = (who: Who, status: string, base_status: string) => as(who, 'patch', `/attendance/${id}`, { status, reason: 'Seen at the gate', base_status });
    expect((await late('teacher', 'late', 'present')).body).toMatchObject({ status: 'late' });
    expect((await late('teacher', 'late', 'present')).body).toMatchObject({ status: 'late', corrected: true });
    expect((await late('admin', 'absent', 'present')).status).toBe(409);
    expect(await sql(`SELECT new_status FROM attendance_corrections`)).toEqual([{ new_status: 'late' }]);
  });
  it('stays inside the section and the school', async () => {
    const id = await mark(0), body = { status: 'late', reason: 'Came at nine' };
    expect((await as('admin', 'patch', `/attendance/${id}`, body, env.B)).status).toBe(404);
    await sql(`UPDATE attendance SET section_id=$1`, [A.sectionB]);
    expect((await as('teacher', 'patch', `/attendance/${id}`, body)).status).toBe(403);
    expect((await as('gate', 'patch', `/attendance/${id}`, body)).status).toBe(403);
  });
});

describe('reports', () => {
  it('monthly and student reports leave out leave and unsaved days, in JSON and CSV', async () => {
    await sql(`UPDATE enrollments SET created_at = '2026-11-01T05:00:00Z'`);
    const day = (date: string, status: string) => item(0, { date, status, recorded_at: `${date}T03:00:00Z` });
    await sync([day('2026-12-01', 'present'), day('2026-12-02', 'late'), day('2026-12-03', 'absent'), day('2026-12-04', 'leave'), day('2026-11-30', 'absent')]);
    await scan(await cardOf(kid(0).studentId).then((t) => t), '2026-12-22T03:00:00Z'); // scanned, day not saved
    const m = (await as('teacher', 'get', `/attendance/monthly?sectionId=${A.sectionA}&month=2026-12`)).body;
    expect(m.days_taken).toBe(4); expect(m.rows[1].unmarked).toBe(4); // saved days without an entry are shown, not hidden
    expect(m.rows[0]).toEqual({ student_id: kid(0).studentId, name: 'Student 1', roll_no: 1, present: 1, absent: 1, late: 1, leave: 1, unmarked: 0, marks: ['present', 'late', 'absent', 'leave'], percentage: '66.67' });
    expect(m.dates).toEqual(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04']); expect(m.rows[1].marks).toEqual([null, null, null, null]);
    expect(m.rows[1].percentage).toBeNull();
    await sql(`INSERT INTO attendance(school_id, enrollment_id, section_id, date, status, source, marked_at, marked_by) VALUES ($1,$2,$3,'2026-12-01','present','manual',now(),$4)`, [A.schoolId, kid(1).enrollmentId, A.sectionB, A.adminUserId]);
    expect((await as('teacher', 'get', `/attendance/monthly?sectionId=${A.sectionA}&month=2026-12`)).body.rows[1].unmarked).toBe(3); // marked in section B that day, before moving here
    const s = await as('teacher', 'get', `/attendance/student/${kid(0).studentId}?from=2026-11-01&to=2026-12-31`);
    expect(s.body).toMatchObject({ days_taken: 5, present: 1, absent: 2, late: 1, leave: 1, percentage: '50.00' });
    const csv = await as('teacher', 'get', `/attendance/student/${kid(0).studentId}.csv?from=2026-12-01&to=2026-12-31`);
    expect(csv.headers['content-type']).toContain('text/csv'); expect(csv.text.trim().split('\r\n')).toHaveLength(5);
    expect((await as('admin', 'get', `/attendance/monthly.csv?sectionId=${A.sectionA}&month=2026-12`)).text).toContain('1,Alpha-1,Student 1,2026-12,4,1,1,1,1,0,66.67,Present,Late,Absent,Leave');
    expect((await as('admin', 'get', `/attendance/daily.csv?sectionId=${A.sectionA}&date=2026-12-02`)).text).toContain('1,Alpha-1,Student 1,2026-12-02,Late,Manual,');
  });
  it('an entry from before the child joined does not make up for a day missed since', async () => {
    await sql(`UPDATE enrollments SET created_at = '2026-11-01T05:00:00Z'`);
    const entry = (child: number, date: string) => item(child, { date, status: 'present', recorded_at: `${date}T03:00:00Z` });
    await sync([entry(0, '2026-12-01'), entry(0, '2026-12-15'), entry(1, '2026-12-01')]);
    await sql(`UPDATE enrollments SET created_at = '2026-12-10T05:00:00Z' WHERE id = $1`, [kid(1).enrollmentId]);
    expect((await as('teacher', 'get', `/attendance/monthly?sectionId=${A.sectionA}&month=2026-12`)).body.rows[1].unmarked).toBe(1);
    await sql(`UPDATE enrollments SET created_at = '2026-11-01T05:00:00Z'`);
  });
  it('a teacher sees only their sections and a school only its own', async () => {
    expect((await as('teacher', 'get', `/attendance/daily?sectionId=${A.sectionB}&date=2026-12-22`)).status).toBe(403);
    expect((await as('teacher', 'get', `/attendance/monthly.csv?sectionId=${A.sectionB}&month=2026-12`)).status).toBe(403);
    expect((await as('admin', 'get', `/attendance/student/${fxB.students[0].studentId}`)).status).toBe(404);
    expect((await as('admin', 'get', `/attendance/daily?sectionId=${env.B.sectionA}&date=2026-12-22`)).status).toBe(404);
    expect((await as('gate', 'get', `/attendance/daily?sectionId=${A.sectionA}&date=2026-12-22`)).status).toBe(403);
    expect((await as('teacher', 'get', `/attendance/monthly?sectionId=${A.sectionA}&month=2026-13`)).status).toBe(422);
  });
});
