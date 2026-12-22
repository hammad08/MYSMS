import request from 'supertest';
import { createApiTestApp, TestApp } from '../common/testing/test-app';
import { seedSchool, SeededSchool } from '../common/testing/fixtures';
import { FakeSupabaseAdminClient } from './testing/fake-supabase';
import { SUPABASE_ADMIN_CLIENT } from './supabase/auth-client';

describe('auth endpoints (fake Supabase, real app and database)', () => {
  let t: TestApp; let A: SeededSchool;
  const post = (path: string, body: unknown, token?: string) => { const r = request(t.http).post(`/api/v1${path}`); return (token ? r.set('Authorization', `Bearer ${token}`) : r).send(body as object); };

  beforeAll(async () => {
    t = await createApiTestApp(54512, { env: { THROTTLE_DEFAULT_LIMIT: '1000', THROTTLE_LOGIN_IP_LIMIT: '1000', THROTTLE_LOGIN_ACCOUNT_LIMIT: '1000', THROTTLE_REFRESH_IP_LIMIT: '1000', THROTTLE_REFRESH_ACCOUNT_LIMIT: '1000' } });
    A = await seedSchool(t.db, 'Alpha');
    t.supabase.addUser({ id: A.adminUserId, email: 'admin@alpha.test', password: 'correct horse', role: 'admin', schoolId: A.schoolId });
    t.supabase.addUser({ id: A.teacherUserId, email: 'teacher@alpha.test', password: 'teacher pw 1', role: 'teacher', schoolId: A.schoolId });
    t.supabase.addUser({ email: 'root@platform.test', password: 'root pw 12345', role: 'super_admin', name: 'Platform Owner' });
    t.supabase.addUser({ email: 'norole@alpha.test', password: 'norole pw 123' });
  });
  afterAll(async () => { await t.close(); });

  it('login returns a token pair with the user (admin)', async () => {
    const r = await post('/auth/login', { email: 'Admin@Alpha.test', password: 'correct horse' });
    expect(r.status).toBe(200);
    expect(Object.keys(r.body).sort()).toEqual(['access_token', 'expires_in', 'refresh_token', 'token_type', 'user']);
    expect(r.body.token_type).toBe('Bearer'); expect(r.body.expires_in).toBe(3600);
    expect(r.body.user).toMatchObject({ id: A.adminUserId, name: 'Alpha Admin', role: 'admin', school_id: A.schoolId, school_name: 'Alpha', preferred_language: 'en', assignments: [], late_cutoff: '08:30' });
    expect(r.body.user.permissions).toContain('students.cnic');
  });

  it('login works for a teacher and lists assignments; the token works on /me and /auth/me', async () => {
    const r = await post('/auth/login', { email: 'teacher@alpha.test', password: 'teacher pw 1' });
    expect(r.status).toBe(200);
    expect(r.body.user.role).toBe('teacher');
    expect(r.body.user.assignments).toEqual([{ id: expect.any(String), user_id: A.teacherUserId, teacher_name: 'Alpha Teacher', section_id: A.sectionA, section_label: 'Class of Alpha A', subject_id: null, subject_name: null }]);
    for (const p of ['/api/v1/me', '/api/v1/auth/me']) {
      const me = await request(t.http).get(p).set('Authorization', `Bearer ${r.body.access_token}`);
      expect(me.status).toBe(200); expect(me.body).toEqual(r.body.user);
    }
  });

  it('super_admin has no school', async () => {
    const r = await post('/auth/login', { email: 'root@platform.test', password: 'root pw 12345' });
    expect(r.status).toBe(200);
    expect(r.body.user).toMatchObject({ role: 'super_admin', school_id: null, school_name: null, name: 'Platform Owner', assignments: [] });
    expect(r.body.user).not.toHaveProperty('late_cutoff');
  });

  it('wrong password and unknown email give the same 401, with no hint which was wrong', async () => {
    const a = await post('/auth/login', { email: 'admin@alpha.test', password: 'nope' });
    const b = await post('/auth/login', { email: 'ghost@alpha.test', password: 'nope' });
    expect(a.status).toBe(401); expect(b.status).toBe(401);
    expect(a.body.error.code).toBe('invalid_credentials');
    expect({ ...a.body.error, request_id: '' }).toEqual({ ...b.body.error, request_id: '' });
  });

  it('refuses an account whose token carries no role (403, no tokens returned)', async () => {
    const r = await post('/auth/login', { email: 'norole@alpha.test', password: 'norole pw 123' });
    expect(r.status).toBe(403); expect(r.body.access_token).toBeUndefined(); expect(r.body.error.code).toBe('forbidden');
  });

  it('refuses a user whose staff profile is inactive or whose school is deactivated', async () => {
    await t.db.admin.query(`UPDATE staff_profiles SET is_active = false WHERE auth_user_id = $1`, [A.teacherUserId]);
    expect((await post('/auth/login', { email: 'teacher@alpha.test', password: 'teacher pw 1' })).status).toBe(403);
    await t.db.admin.query(`UPDATE staff_profiles SET is_active = true WHERE auth_user_id = $1`, [A.teacherUserId]);
    await t.db.admin.query(`UPDATE schools SET is_active = false WHERE id = $1`, [A.schoolId]);
    expect((await post('/auth/login', { email: 'admin@alpha.test', password: 'correct horse' })).status).toBe(403);
    await t.db.admin.query(`UPDATE schools SET is_active = true WHERE id = $1`, [A.schoolId]);
  });

  it('validates the body: unknown fields, bad email, missing password', async () => {
    expect((await post('/auth/login', { email: 'admin@alpha.test', password: 'x', role: 'admin' })).status).toBe(422);
    expect((await post('/auth/login', { email: 'not-an-email', password: 'x' })).body.error.details[0].field).toBe('email');
    expect((await post('/auth/login', { email: 'a@b.test' })).status).toBe(422);
  });

  it('refresh rotates the pair; the old refresh token stops working; a bad one is 401', async () => {
    const login = await post('/auth/login', { email: 'admin@alpha.test', password: 'correct horse' });
    const r1 = await post('/auth/refresh', { refresh_token: login.body.refresh_token });
    expect(r1.status).toBe(200); expect(r1.body.refresh_token).not.toBe(login.body.refresh_token); expect(r1.body.user.role).toBe('admin');
    const reuse = await post('/auth/refresh', { refresh_token: login.body.refresh_token });
    expect(reuse.status).toBe(401); expect(reuse.body.error.code).toBe('unauthenticated');
    expect((await post('/auth/refresh', { refresh_token: 'x'.repeat(40) })).status).toBe(401);
  });

  it('logout needs a token, revokes the refresh token, and answers 204', async () => {
    expect((await post('/auth/logout', {})).status).toBe(401);
    const login = await post('/auth/login', { email: 'admin@alpha.test', password: 'correct horse' });
    const out = await post('/auth/logout', { refresh_token: login.body.refresh_token }, login.body.access_token);
    expect(out.status).toBe(204);
    expect((await post('/auth/refresh', { refresh_token: login.body.refresh_token })).status).toBe(401);
  });

  it('a disabled user (admin client) can no longer sign in or refresh', async () => {
    const admin = t.app.get<FakeSupabaseAdminClient>(SUPABASE_ADMIN_CLIENT);
    const login = await post('/auth/login', { email: 'teacher@alpha.test', password: 'teacher pw 1' });
    await admin.disableUser(A.teacherUserId);
    expect((await post('/auth/login', { email: 'teacher@alpha.test', password: 'teacher pw 1' })).status).toBe(401);
    expect((await post('/auth/refresh', { refresh_token: login.body.refresh_token })).status).toBe(401);
    await admin.enableUser(A.teacherUserId);
    expect((await post('/auth/login', { email: 'teacher@alpha.test', password: 'teacher pw 1' })).status).toBe(200);
  });

  it('the admin client can create a user and set app_metadata, with no network involved', async () => {
    const admin = t.app.get<FakeSupabaseAdminClient>(SUPABASE_ADMIN_CLIENT);
    const { id } = await admin.createUser({ email: 'new@alpha.test', password: 'brand new pw 1', appMetadata: { role: 'teacher', school_id: A.schoolId }, userMetadata: { name: 'New' } });
    await admin.setAppMetadata(id, { role: 'admin' });
    expect(t.supabase.users.get(id)?.appMetadata).toEqual({ role: 'admin', school_id: A.schoolId });
    await expect(admin.createUser({ email: 'new@alpha.test', appMetadata: { role: 'teacher', school_id: A.schoolId } })).rejects.toMatchObject({ kind: 'conflict' });
  });

  it('/me needs a token', async () => { expect((await request(t.http).get('/api/v1/me')).status).toBe(401); });
});
