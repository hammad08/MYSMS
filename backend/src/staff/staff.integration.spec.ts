import { Controller, Post } from '@nestjs/common';
import request from 'supertest';
import { Roles } from '../auth/decorators';
import { SUPABASE_ADMIN_CLIENT, SupabaseError } from '../auth/supabase/auth-client';
import { RequireCanSend } from './can-send.guard';
import { bearer, Env, startEnv } from './testing/helpers';

@Controller('probe-send')
class SendProbe {
  @Roles('admin', 'teacher') @RequireCanSend('diary') @Post('diary') diary() { return { sent: true }; }
  @Roles('admin', 'teacher') @RequireCanSend('notices') @Post('notices') notices() { return { sent: true }; }
  @Roles('admin', 'teacher') @RequireCanSend('results') @Post('results') results() { return { sent: true }; }
}

describe('staff, assignments and can_send_diary (PGlite)', () => {
  let env: Env;
  beforeAll(async () => { env = await startEnv(54651, [SendProbe]); });
  afterAll(async () => { await env.close(); });
  const api = (m: 'get' | 'post' | 'patch' | 'delete' | 'put', path: string) => request(env.t.http)[m](`/api/v1${path}`);
  const as = async (who: any, school: any, m: 'get' | 'post' | 'patch' | 'delete' | 'put', path: string, body?: object) => { const r = api(m, path).set('Authorization', await bearer(who, school)); return body ? r.send(body) : r; };

  describe('teacher accounts', () => {
    let id: string;
    it('admin creates a teacher with a temporary password; the teacher can sign in; nothing secret is returned', async () => {
      const r = await as('admin', env.A, 'post', '/teachers', { name: 'Sana Iqbal', email: 'Sana@Alpha.test', phone: '+92 321 1234567', preferred_language: 'ur', temporary_password: 'Temp-pass-12345' });
      expect(r.status).toBe(201);
      id = r.body.id;
      expect(r.body).toMatchObject({ name: 'Sana Iqbal', email: 'sana@alpha.test', role: 'teacher', preferred_language: 'ur', is_active: true, can_send_diary: false, phone_masked: '********4567' });
      expect(JSON.stringify(r.body)).not.toMatch(/3211234567|Temp-pass/);
      expect(env.t.supabase.byEmail('sana@alpha.test')!.appMetadata).toEqual({ role: 'teacher', school_id: env.A.schoolId });
      const login = await api('post', '/auth/login').send({ email: 'sana@alpha.test', password: 'Temp-pass-12345' });
      expect(login.status).toBe(200); expect(login.body.user).toMatchObject({ role: 'teacher', school_id: env.A.schoolId });
      const row = (await env.t.db.admin.query<any>(`SELECT phone FROM staff_profiles WHERE auth_user_id = $1`, [id])).rows[0];
      expect(row.phone).toBe('+923211234567');
      const a = (await env.t.db.admin.query<any>(`SELECT * FROM audit_logs WHERE school_id = $1 AND action = 'staff.create'`, [env.A.schoolId])).rows[0];
      expect(JSON.stringify(a)).not.toMatch(/3211234567|Temp-pass/); expect(a.after.phone).toBe('********4567');
    });

    it('admin can choose the invite path (no password) and set can_send_diary at creation', async () => {
      const r = await as('admin', env.A, 'post', '/teachers', { name: 'Invitee', email: 'invitee@alpha.test', can_send_diary: true });
      expect(r.status).toBe(201); expect(r.body.can_send_diary).toBe(true);
      expect((await api('post', '/auth/login').send({ email: 'invitee@alpha.test', password: 'anything-at-all' })).status).toBe(401);
    });

    it('duplicate email is a 409 and leaves no profile', async () => {
      const before = (await env.t.db.admin.query<any>(`SELECT count(*)::int n FROM staff_profiles`)).rows[0].n;
      const r = await as('admin', env.B, 'post', '/teachers', { name: 'Clone', email: 'sana@alpha.test' });
      expect(r.status).toBe(409);
      expect((await env.t.db.admin.query<any>(`SELECT count(*)::int n FROM staff_profiles`)).rows[0].n).toBe(before);
    });

    it('validation: bad email, short password, non Pakistani phone, unknown or privileged fields are refused', async () => {
      for (const body of [{ name: 'x', email: 'bad' }, { name: 'x', email: 'v@v.test', temporary_password: 'short' }, { name: 'x', email: 'v@v.test', phone: '+14155550123' },
        { name: 'x', email: 'v@v.test', role: 'admin' }, { name: 'x', email: 'v@v.test', school_id: env.B.schoolId }, { email: 'v@v.test' }]) {
        expect((await as('admin', env.A, 'post', '/teachers', body)).status).toBe(422);
      }
    });

    it('list, search and get are scoped to the school; other schools\' teachers are invisible', async () => {
      const list = await as('admin', env.A, 'get', '/teachers?page_size=100');
      expect(list.body.data.map((t: any) => t.email).sort()).toEqual(['invitee@alpha.test', 'sana@alpha.test', 'teacher@alpha.test']);
      expect(list.body.pagination.total).toBe(3);
      expect((await as('admin', env.A, 'get', '/teachers?q=SANA')).body.data).toHaveLength(1);
      expect((await as('admin', env.B, 'get', '/teachers')).body.data.map((t: any) => t.email)).toEqual(['teacher@beta.test']);
      expect((await as('admin', env.B, 'get', `/teachers/${id}`)).status).toBe(404);
      expect((await as('admin', env.B, 'patch', `/teachers/${id}`, { name: 'Hijack' })).status).toBe(404);
      expect((await as('admin', env.B, 'delete', `/teachers/${id}`)).status).toBe(404);
      expect((await as('admin', env.A, 'get', `/teachers/${id}`)).body.name).toBe('Sana Iqbal');
    });

    it('teachers, gate and unauthenticated callers cannot use the staff routes', async () => {
      for (const [m, p] of [['get', '/teachers'], ['post', '/teachers'], ['get', `/teachers/${id}`], ['patch', `/teachers/${id}`], ['delete', `/teachers/${id}`], ['get', '/teacher-assignments'], ['post', '/teacher-assignments']] as const) {
        expect((await as('teacher', env.A, m, p, {})).status).toBe(403);
        expect((await as('gate', env.A, m, p, {})).status).toBe(403);
        expect((await as('super_admin', undefined, m, p, {})).status).toBe(403);
        expect((await api(m, p)).status).toBe(401);
      }
    });

    it('admin gives a new password: the old one stops working, and it is audited without the password', async () => {
      const t = (await as('admin', env.A, 'post', '/teachers', { name: 'Forgetful', email: 'forgetful@alpha.test', temporary_password: 'First-pass-345' })).body.id;
      const login = async (password: string) => (await api('post', '/auth/login').send({ email: 'forgetful@alpha.test', password })).status;
      const r = await as('admin', env.A, 'patch', `/teachers/${t}`, { temporary_password: 'Second-pass-678' });
      expect(r.status).toBe(200); expect(JSON.stringify(r.body)).not.toMatch(/Second-pass/);
      expect((await as('admin', env.A, 'patch', `/teachers/${t}`, { temporary_password: 'short' })).status).toBe(422);
      expect((await as('admin', env.A, 'patch', `/teachers/${t}`, { temporary_password: null })).status).toBe(422);
      expect((await as('admin', env.B, 'patch', `/teachers/${t}`, { temporary_password: 'Hijack-pass-678' })).status).toBe(404);
      expect([await login('First-pass-345'), await login('Second-pass-678')]).toEqual([401, 200]);
      const logs = (await env.t.db.admin.query<any>(`SELECT * FROM audit_logs WHERE school_id = $1 AND action = 'staff.password_reset'`, [env.A.schoolId])).rows;
      expect(logs).toHaveLength(1); expect(JSON.stringify(logs)).not.toMatch(/Second-pass/); expect(logs[0].after).toEqual({ name: 'Forgetful' });
    });

    it('disable and enable go through the identity provider and block sign-in; edits are audited with before and after', async () => {
      const off = await as('admin', env.A, 'patch', `/teachers/${id}`, { is_active: false, name: 'Sana I.' });
      expect(off.status).toBe(200); expect(off.body).toMatchObject({ is_active: false, name: 'Sana I.' });
      expect(env.t.supabase.byEmail('sana@alpha.test')!.disabled).toBe(true);
      expect((await api('post', '/auth/login').send({ email: 'sana@alpha.test', password: 'Temp-pass-12345' })).status).toBe(401);
      expect((await as('admin', env.A, 'patch', `/teachers/${id}`, { is_active: true })).body.is_active).toBe(true);
      expect(env.t.supabase.byEmail('sana@alpha.test')!.disabled).toBe(false);
      expect((await api('post', '/auth/login').send({ email: 'sana@alpha.test', password: 'Temp-pass-12345' })).status).toBe(200);
      const a = (await env.t.db.admin.query<any>(`SELECT before, after FROM audit_logs WHERE school_id = $1 AND action = 'staff.update' ORDER BY created_at LIMIT 1`, [env.A.schoolId])).rows[0];
      expect(a.before).toMatchObject({ name: 'Sana Iqbal', is_active: true }); expect(a.after).toMatchObject({ name: 'Sana I.', is_active: false });
    });

    it('an identity provider failure while disabling rolls the database change back', async () => {
      const admin: any = env.t.app.get(SUPABASE_ADMIN_CLIENT); const orig = admin.disableUser;
      admin.disableUser = async () => { throw new SupabaseError('upstream', 'down'); };
      const r = await as('admin', env.A, 'patch', `/teachers/${id}`, { is_active: false });
      admin.disableUser = orig;
      expect(r.status).toBe(502);
      expect((await as('admin', env.A, 'get', `/teachers/${id}`)).body.is_active).toBe(true);
    });

    it('delete is a soft delete: access revoked, assignments removed, then 404', async () => {
      const t = await as('admin', env.A, 'post', '/teachers', { name: 'Temp Teacher', email: 'temp@alpha.test', temporary_password: 'Temp-pass-12345' });
      await as('admin', env.A, 'post', '/teacher-assignments', { user_id: t.body.id, section_id: env.A.sectionA });
      const del = await as('admin', env.A, 'delete', `/teachers/${t.body.id}`);
      expect(del.status).toBe(204);
      expect(env.t.supabase.byEmail('temp@alpha.test')!.disabled).toBe(true);
      expect((await as('admin', env.A, 'get', `/teachers/${t.body.id}`)).status).toBe(404);
      const rows = (await env.t.db.admin.query<any>(`SELECT p.deleted_at, p.is_active, (SELECT count(*)::int FROM teacher_assignments a WHERE a.staff_id = p.id AND a.deleted_at IS NULL) AS live FROM staff_profiles p WHERE p.auth_user_id = $1`, [t.body.id])).rows[0];
      expect(rows.deleted_at).not.toBeNull(); expect(rows.is_active).toBe(false); expect(rows.live).toBe(0);
    });
  });

  describe('send flags and @RequireCanSend()', () => {
    const send = (who: any, school: any, path = '/probe-send/diary') => as(who, school, 'post', path);
    const teacherId = () => env.A.teacherUserId;

    it('a teacher without the flag is refused; an admin always passes', async () => {
      expect((await send('teacher', env.A)).status).toBe(403);
      expect((await send('admin', env.A)).status).toBe(201);
      expect((await send('gate', env.A)).status).toBe(403);
      expect((await send('super_admin', undefined)).status).toBe(403);
    });

    it('only an admin can change it, it takes effect immediately (no new token), and it is audited', async () => {
      expect((await as('teacher', env.A, 'patch', `/teachers/${teacherId()}`, { can_send_diary: true })).status).toBe(403);
      expect((await send('teacher', env.A)).status).toBe(403);
      const on = await as('admin', env.A, 'patch', `/teachers/${teacherId()}`, { can_send_diary: true });
      expect(on.status).toBe(200); expect(on.body.can_send_diary).toBe(true);
      expect((await send('teacher', env.A)).status).toBe(201);
      expect((await as('admin', env.A, 'patch', `/teachers/${teacherId()}`, { can_send_diary: false })).body.can_send_diary).toBe(false);
      expect((await send('teacher', env.A)).status).toBe(403);
      const acts = (await env.t.db.admin.query<any>(`SELECT action, before, after FROM audit_logs WHERE entity_id = $1 AND action = 'staff.can_send_change' ORDER BY created_at`, [teacherId()])).rows;
      expect(acts).toHaveLength(2); expect(acts[0].before.can_send_diary).toBe(false); expect(acts[0].after.can_send_diary).toBe(true);
    });

    it('results, diary and notices are allowed one by one, and /me says which', async () => {
      for (const what of ['results', 'diary', 'notices']) {
        const flags = Object.fromEntries(['results', 'diary', 'notices'].map((k) => [`can_send_${k}`, k === what]));
        expect((await as('admin', env.A, 'patch', `/teachers/${teacherId()}`, flags)).body).toMatchObject(flags);
        for (const k of ['results', 'diary', 'notices']) {
          expect((await send('teacher', env.A, `/probe-send/${k}`)).status).toBe(k === what ? 201 : 403);
          expect((await send('admin', env.A, `/probe-send/${k}`)).status).toBe(201);
        }
        expect((await as('teacher', env.A, 'get', '/me')).body.permissions.filter((p: string) => p.endsWith('.send_scoped'))).toEqual([`${what}.send_scoped`]);
      }
      await as('admin', env.A, 'patch', `/teachers/${teacherId()}`, { can_send_notices: false, can_send_diary: true });
    });

    it('a new teacher may send nothing unless the admin chose it', async () => {
      const a = await as('admin', env.A, 'post', '/teachers', { name: 'Plain', email: 'plain@alpha.test' });
      expect(a.body).toMatchObject({ can_send_results: false, can_send_diary: false, can_send_notices: false });
      const b = await as('admin', env.A, 'post', '/teachers', { name: 'Sender', email: 'sender@alpha.test', can_send_results: true });
      expect(b.body).toMatchObject({ can_send_results: true, can_send_diary: false, can_send_notices: false });
    });

    it('the flag of one school does not help a teacher of another, and a disabled teacher loses it', async () => {
      expect((await send('teacher', env.B)).status).toBe(403);
      await as('admin', env.A, 'patch', `/teachers/${teacherId()}`, { is_active: false });
      expect((await send('teacher', env.A)).status).toBe(401);
      await as('admin', env.A, 'patch', `/teachers/${teacherId()}`, { is_active: true, can_send_diary: false });
    });

    it('the database refuses the flag on an admin or gate profile', async () => {
      await expect(env.t.db.admin.query(`UPDATE staff_profiles SET can_send_diary = true WHERE auth_user_id = $1`, [env.A.adminUserId])).rejects.toThrow(/can_send_teacher_only/);
    });
  });

  describe('assignments', () => {
    let csId: string; let aId: string; let teacher: string;
    beforeAll(async () => {
      teacher = (await as('admin', env.A, 'post', '/teachers', { name: 'Assign Me', email: 'assign@alpha.test' })).body.id;
      csId = (await as('admin', env.A, 'post', '/class-subjects', { class_id: env.A.classId, subject_id: env.A.subjectId })).body.id;
    });

    it('creates a section assignment and a subject assignment, lists with filters, shows labels', async () => {
      const whole = await as('admin', env.A, 'post', '/teacher-assignments', { user_id: teacher, section_id: env.A.sectionB });
      expect(whole.status).toBe(201); expect(whole.body).toMatchObject({ user_id: teacher, teacher_name: 'Assign Me', section_id: env.A.sectionB, section_label: 'Class of Alpha B', subject_id: null, subject_name: null });
      const sub = await as('admin', env.A, 'post', '/teacher-assignments', { user_id: teacher, section_id: env.A.sectionA, subject_id: env.A.subjectId });
      expect(sub.status).toBe(201); expect(sub.body.subject_name).toBe('Maths'); aId = sub.body.id;
      expect((await as('admin', env.A, 'get', `/teacher-assignments?userId=${teacher}`)).body.pagination.total).toBe(2);
      expect((await as('admin', env.A, 'get', `/teacher-assignments?sectionId=${env.A.sectionA}`)).body.data.map((a: any) => a.teacher_name).sort()).toEqual(['Alpha Teacher', 'Assign Me']);
    });

    it('rejects duplicates, a subject the class does not teach, unknown sections and other schools\' ids', async () => {
      expect((await as('admin', env.A, 'post', '/teacher-assignments', { user_id: teacher, section_id: env.A.sectionB })).status).toBe(409);
      expect((await as('admin', env.A, 'post', '/teacher-assignments', { user_id: teacher, section_id: env.A.sectionA, subject_id: env.A.subjectId })).status).toBe(409);
      await as('admin', env.A, 'delete', `/class-subjects/${csId}`);
      expect((await as('admin', env.A, 'post', '/teacher-assignments', { user_id: teacher, section_id: env.A.sectionB, subject_id: env.A.subjectId })).status).toBe(422);
      await as('admin', env.A, 'post', '/class-subjects', { class_id: env.A.classId, subject_id: env.A.subjectId });
      expect((await as('admin', env.A, 'post', '/teacher-assignments', { user_id: teacher, section_id: env.B.sectionA })).status).toBe(422);
      expect((await as('admin', env.A, 'post', '/teacher-assignments', { user_id: env.B.teacherUserId, section_id: env.A.sectionA })).status).toBe(422);
      expect((await as('admin', env.A, 'post', '/teacher-assignments', { user_id: env.A.adminUserId, section_id: env.A.sectionA })).status).toBe(422);
      expect((await as('admin', env.B, 'patch', `/teacher-assignments/${aId}`, { subject_id: null })).status).toBe(404);
      expect((await as('admin', env.B, 'delete', `/teacher-assignments/${aId}`)).status).toBe(404);
    });

    it('patch changes the target; delete removes it and the teacher loses scope immediately', async () => {
      const p = await as('admin', env.A, 'patch', `/teacher-assignments/${aId}`, { subject_id: null, section_id: env.A.sectionB });
      expect(p.status).toBe(409); // sectionB whole-section already exists for this teacher
      const p2 = await as('admin', env.A, 'patch', `/teacher-assignments/${aId}`, { subject_id: null });
      expect(p2.status).toBe(200); expect(p2.body.subject_id).toBeNull();
      const sections = async () => (await as('teacher', env.A, 'get', '/sections')).body;
      expect((await sections()).data.map((s: any) => s.id)).toEqual([env.A.sectionA]);
      const mine = await env.t.db.admin.query<any>(`SELECT id FROM teacher_assignments WHERE staff_id = (SELECT id FROM staff_profiles WHERE auth_user_id = $1) AND deleted_at IS NULL`, [env.A.teacherUserId]);
      expect(await as('admin', env.A, 'delete', `/teacher-assignments/${mine.rows[0].id}`)).toMatchObject({ status: 204 });
      expect((await sections()).data).toEqual([]);
      expect((await as('admin', env.A, 'delete', `/teacher-assignments/${mine.rows[0].id}`)).status).toBe(404);
      const acts = (await env.t.db.admin.query<any>(`SELECT action, before, after FROM audit_logs WHERE school_id = $1 AND entity = 'teacher_assignment'`, [env.A.schoolId])).rows.map((r) => {
        expect(r.after ?? r.before).toMatchObject({ teacher_name: expect.any(String), section_label: expect.stringContaining('Class of Alpha') });
        return r.action;
      });
      expect(acts).toEqual(expect.arrayContaining(['assignment.create', 'assignment.update', 'assignment.delete']));
    });

    it('a teacher and their class, entered on a phone without internet and sent twice, are there once and can sign in', async () => {
      const id = '7b1f0000-0000-4000-8000-000000000010', given = '7b1f0000-0000-4000-8000-000000000011';
      const teacher = { id, name: 'From Phone', email: 'phone@alpha.test', temporary_password: 'Temp-pass-12345' };
      const [a, b] = [await as('admin', env.A, 'post', '/teachers', teacher), await as('admin', env.A, 'post', '/teachers', teacher)];
      expect([a.status, b.status, a.body.id]).toEqual([201, 201, id]);
      expect(b.body).toEqual(a.body);
      const give = () => as('admin', env.A, 'post', '/teacher-assignments', { id: given, user_id: id, section_id: env.A.sectionA });
      expect([(await give()).body.id, (await give()).body.id]).toEqual([given, given]);
      const signIn = await request(env.t.http).post('/api/v1/auth/login').send({ email: teacher.email, password: teacher.temporary_password });
      expect(signIn.status).toBeLessThan(300);
      const rename = (name: string, base: string) => as('admin', env.A, 'patch', `/teachers/${id}`, { name, base: { name: base } });
      expect((await rename('Sara', 'From Phone')).status).toBe(200);
      expect((await rename('Sana', 'From Phone')).body.error.details).toEqual([expect.objectContaining({ field: 'name', code: 'changed' })]);
      expect((await as('admin', env.A, 'patch', `/teachers/${id}`, { can_send_diary: true, base: { can_send_diary: false } })).status).toBe(200);
    });
  });
});
