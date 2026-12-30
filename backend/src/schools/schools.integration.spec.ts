import request from 'supertest';
import { SUPABASE_ADMIN_CLIENT } from '../auth/supabase/auth-client';
import { SupabaseError } from '../auth/supabase/auth-client';
import { bearer, Env, startEnv } from '../staff/testing/helpers';
import { normalizePhone } from '../staff/phone';
import { parseCreateSchoolArgs, runCreateSchool, UsageError } from './create-school.cli';
import { SchoolsService } from './schools.service';

describe('schools (PGlite)', () => {
  let env: Env;
  beforeAll(async () => { env = await startEnv(54641); });
  afterAll(async () => { await env.close(); });
  const sa = async () => bearer('super_admin');
  const post = async (path: string, body: object, who: any = 'super_admin', school?: any) => request(env.t.http).post(`/api/v1${path}`).set('Authorization', await bearer(who, school)).send(body);
  const calls = () => env.t.supabase.calls.filter((c) => c === 'createUser').length;

  it('super admin creates a school: row, default settings, first admin account with school_id and role in app_metadata', async () => {
    const r = await post('/schools', { name: 'Green Valley School', default_language: 'ur', first_admin: { name: 'Hina Shah', email: 'Hina@Green.test', phone: '0300 1234567', temporary_password: 'Temp-pass-12345' } });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ name: 'Green Valley School', default_language: 'ur', is_active: true, late_cutoff: '08:30', admission_include_year: true, admission_digits: 4, admission_prefix: null, student_count: null });
    const id = r.body.id;
    const s = (await env.t.db.admin.query<any>(`SELECT * FROM school_settings WHERE school_id = $1`, [id])).rows[0];
    expect(s).toMatchObject({ default_language: 'ur', pass_mark_preset: 33, weekly_off: 0, weekly_off_days: [0] });
    expect(String(s.late_cutoff)).toMatch(/^08:30/);
    const staff = (await env.t.db.admin.query<any>(`SELECT * FROM staff_profiles WHERE school_id = $1`, [id])).rows;
    expect(staff).toHaveLength(1);
    expect(staff[0]).toMatchObject({ role: 'admin', name: 'Hina Shah', email: 'hina@green.test', phone: '+923001234567', can_send_results: false, can_send_diary: false, can_send_notices: false, is_active: true });
    const u = env.t.supabase.byEmail('hina@green.test')!;
    expect(u.appMetadata).toEqual({ role: 'admin', school_id: id }); expect(u.id).toBe(staff[0].auth_user_id); expect(u.password).toBe('Temp-pass-12345');
    expect(JSON.stringify(r.body)).not.toMatch(/Temp-pass|hina@/i);
    const audit = (await env.t.db.admin.query<any>(`SELECT * FROM audit_logs WHERE school_id = $1`, [id])).rows;
    expect(audit.map((a) => a.action)).toEqual(['school.create']);
    expect(JSON.stringify(audit)).not.toMatch(/Temp-pass|1234567/);
    // The new admin can sign in through the fake provider and sees only their school.
    const login = await request(env.t.http).post('/api/v1/auth/login').send({ email: 'hina@green.test', password: 'Temp-pass-12345' });
    expect(login.status).toBe(200); expect(login.body.user).toMatchObject({ role: 'admin', school_id: id, school_name: 'Green Valley School' });
  });

  it('without a temporary password the account is created for the invite / reset email path', async () => {
    const r = await post('/schools', { name: 'Invite School', first_admin: { name: 'Omar', email: 'omar@invite.test' } });
    expect(r.status).toBe(201); expect(r.body.default_language).toBe('en');
    expect(env.t.supabase.byEmail('omar@invite.test')).toBeDefined();
    expect((await env.t.db.admin.query<any>(`SELECT count(*)::int AS n FROM audit_logs WHERE school_id = $1 AND after->>'invite' = 'true'`, [r.body.id])).rows[0].n).toBe(1);
  });

  it('only a super admin may create, list, read, update schools or add admins', async () => {
    for (const who of ['admin', 'teacher'] as const) {
      const s = who === 'admin' ? env.A : env.A;
      expect((await post('/schools', { name: 'X', first_admin: { name: 'n', email: 'x@x.test' } }, who, s)).status).toBe(403);
      expect((await request(env.t.http).get('/api/v1/schools').set('Authorization', await bearer(who, s))).status).toBe(403);
      expect((await request(env.t.http).get(`/api/v1/schools/${env.A.schoolId}`).set('Authorization', await bearer(who, s))).status).toBe(403);
      expect((await request(env.t.http).patch(`/api/v1/schools/${env.A.schoolId}`).set('Authorization', await bearer(who, s)).send({ name: 'Hacked' })).status).toBe(403);
      expect((await post(`/schools/${env.A.schoolId}/admins`, { name: 'n', email: 'y@y.test' }, who, s)).status).toBe(403);
    }
    expect((await env.t.db.admin.query(`SELECT name FROM schools WHERE id = $1`, [env.A.schoolId])).rows[0]).toEqual({ name: 'Alpha' });
  });

  it('super admin sees all schools; a school admin sees only their own through settings and the database', async () => {
    const list = await request(env.t.http).get('/api/v1/schools?page_size=100').set('Authorization', await sa());
    const names = list.body.data.map((s: any) => s.name);
    expect(names).toEqual(expect.arrayContaining(['Alpha', 'Beta', 'Green Valley School', 'Invite School']));
    expect(list.body.pagination.total).toBe(names.length);
    const own = await request(env.t.http).get('/api/v1/settings/school').set('Authorization', await bearer('admin', env.A));
    expect(own.body.name).toBe('Alpha'); expect(own.body.id).toBe(env.A.schoolId);
    const ownB = await request(env.t.http).get('/api/v1/settings/school').set('Authorization', await bearer('admin', env.B));
    expect(ownB.body.name).toBe('Beta');
    // RLS: as school A the schools table shows exactly one row.
    const rows = await env.t.db.withSchool(env.A.schoolId, 'admin', (tx) => tx.query<any>(`SELECT name FROM schools`));
    expect(rows.rows).toEqual([{ name: 'Alpha' }]);
    const get = await request(env.t.http).get(`/api/v1/schools/${env.B.schoolId}`).set('Authorization', await sa());
    expect(get.body.name).toBe('Beta');
    expect((await request(env.t.http).get('/api/v1/schools/not-a-uuid').set('Authorization', await sa())).status).toBe(422);
    expect((await request(env.t.http).get('/api/v1/schools/00000000-0000-4000-8000-000000000000').set('Authorization', await sa())).status).toBe(404);
  });

  it('rejects a duplicate school name, bad input and unknown fields without creating anything', async () => {
    const before = calls();
    expect((await post('/schools', { name: 'alpha', first_admin: { name: 'n', email: 'dup@dup.test' } })).status).toBe(409);
    expect((await post('/schools', { name: 'Zed', first_admin: { name: 'n', email: 'not-an-email' } })).status).toBe(422);
    expect((await post('/schools', { name: 'Zed', first_admin: { name: 'n', email: 'z@z.test', temporary_password: 'short' } })).status).toBe(422);
    expect((await post('/schools', { name: 'Zed', first_admin: { name: 'n', email: 'z@z.test', phone: '12345' } })).status).toBe(422);
    expect((await post('/schools', { name: 'Zed', id: 'x', first_admin: { name: 'n', email: 'z@z.test' } })).status).toBe(422);
    expect((await post('/schools', { name: 'Zed' })).status).toBe(422);
    expect(calls()).toBe(before);
    expect((await env.t.db.admin.query(`SELECT 1 FROM schools WHERE name = 'Zed'`)).rows).toHaveLength(0);
  });

  it('a taken admin email rolls the whole school back', async () => {
    const r = await post('/schools', { name: 'Clash School', first_admin: { name: 'n', email: 'hina@green.test' } });
    expect(r.status).toBe(409); expect(r.body.error.code).toBe('conflict');
    expect((await env.t.db.admin.query(`SELECT 1 FROM schools WHERE name = 'Clash School'`)).rows).toHaveLength(0);
  });

  it('if the database step fails after the account exists, the account is disabled again', async () => {
    // The account is created, then the audit write (the last step inside the transaction) fails.
    const svc: any = env.t.app.get(SchoolsService);
    const realAudit = svc.audit.log;
    svc.audit.log = async () => { throw new Error('audit down'); };
    const r = await post('/schools', { name: 'Orphan School', first_admin: { name: 'n', email: 'orphan@o.test' } });
    svc.audit.log = realAudit;
    expect(r.status).toBe(500);
    expect(env.t.supabase.byEmail('orphan@o.test')!.disabled).toBe(true);
    expect((await env.t.db.admin.query(`SELECT 1 FROM schools WHERE name = 'Orphan School'`)).rows).toHaveLength(0);
  });

  it('identity provider outage maps to 502 and leaves no school', async () => {
    const admin: any = env.t.app.get(SUPABASE_ADMIN_CLIENT); const orig = admin.createUser;
    admin.createUser = async () => { throw new SupabaseError('upstream', 'down'); };
    const r = await post('/schools', { name: 'Outage School', first_admin: { name: 'n', email: 'out@o.test' } });
    admin.createUser = orig;
    expect(r.status).toBe(502); expect((await env.t.db.admin.query(`SELECT 1 FROM schools WHERE name = 'Outage School'`)).rows).toHaveLength(0);
  });

  it('PATCH updates name, language and deactivates (audited); a deactivated school blocks /me', async () => {
    const created = await post('/schools', { name: 'Patch School', first_admin: { name: 'P', email: 'p@patch.test', temporary_password: 'Temp-pass-12345' } });
    const id = created.body.id;
    const r = await request(env.t.http).patch(`/api/v1/schools/${id}`).set('Authorization', await sa()).send({ name: 'Patch School 2', default_language: 'ur', is_active: false });
    expect(r.status).toBe(200); expect(r.body).toMatchObject({ name: 'Patch School 2', default_language: 'ur', is_active: false });
    const login = await request(env.t.http).post('/api/v1/auth/login').send({ email: 'p@patch.test', password: 'Temp-pass-12345' });
    expect(login.status).toBe(403);
    const actions = (await env.t.db.admin.query<any>(`SELECT action FROM audit_logs WHERE school_id = $1 ORDER BY created_at`, [id])).rows.map((a) => a.action);
    expect(actions).toEqual(['school.create', 'school.deactivate']);
    expect((await request(env.t.http).patch(`/api/v1/schools/${id}`).set('Authorization', await sa()).send({ name: 'Alpha' })).status).toBe(409);
  });

  it('POST /schools/:id/admins adds an admin to that school only', async () => {
    const r = await post(`/schools/${env.B.schoolId}/admins`, { name: 'Second Admin', email: 'second@beta.test', phone: '+923211234567', temporary_password: 'Temp-pass-12345' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ name: 'Second Admin', role: 'admin', is_active: true, phone_masked: '********4567' });
    expect(JSON.stringify(r.body)).not.toMatch(/3211234567/);
    expect(env.t.supabase.byEmail('second@beta.test')!.appMetadata).toEqual({ role: 'admin', school_id: env.B.schoolId });
    const tok = await request(env.t.http).post('/api/v1/auth/login').send({ email: 'second@beta.test', password: 'Temp-pass-12345' });
    expect(tok.body.user.school_id).toBe(env.B.schoolId);
    expect((await post(`/schools/00000000-0000-4000-8000-000000000000/admins`, { name: 'n', email: 'q@q.test' })).status).toBe(404);
  });

  it('lists the admins of one school and gives one a new password, which replaces the old one', async () => {
    const made = await post('/schools', { name: 'Forgetful School', first_admin: { name: 'Nida', email: 'nida@forget.test', temporary_password: 'First-pass-12345' } });
    const path = `/api/v1/schools/${made.body.id}/admins`;
    const list = await request(env.t.http).get(path).set('Authorization', await sa());
    expect(list.status).toBe(200); expect(list.body.pagination.total).toBe(1);
    expect(list.body.data[0]).toMatchObject({ name: 'Nida', email: 'nida@forget.test', role: 'admin', is_active: true });
    const patch = async (school: string, id: string, temporary_password: unknown) => request(env.t.http).patch(`/api/v1/schools/${school}/admins/${id}`).set('Authorization', await sa()).send({ temporary_password });
    const id = list.body.data[0].id, signIn = (password: string) => request(env.t.http).post('/api/v1/auth/login').send({ email: 'nida@forget.test', password });
    const r = await patch(made.body.id, id, 'Second-pass-12345');
    expect(r.status).toBe(200); expect(JSON.stringify(r.body)).not.toMatch(/Second-pass/);
    expect((await signIn('First-pass-12345')).status).toBe(401); expect((await signIn('Second-pass-12345')).body.user.school_id).toBe(made.body.id);
    const log = (await env.t.db.admin.query<any>(`SELECT * FROM audit_logs WHERE school_id = $1 AND action = 'staff.password_reset'`, [made.body.id])).rows;
    expect(log).toHaveLength(1); expect(JSON.stringify(log)).not.toMatch(/Second-pass/);
    // Not through another school, not for a teacher, and not with a short or missing password.
    expect((await patch(env.A.schoolId, id, 'Third-pass-12345')).status).toBe(404);
    expect((await patch(env.A.schoolId, env.A.teacherUserId, 'Third-pass-12345')).status).toBe(404);
    for (const bad of ['short', null, undefined]) expect((await patch(made.body.id, id, bad)).status).toBe(422);
    expect((await signIn('Second-pass-12345')).status).toBe(200);
  });

  it('says whether the name or the email is taken', async () => {
    expect((await post('/schools', { name: 'ALPHA', first_admin: { name: 'n', email: 'free@free.test' } })).body.error.details).toEqual([expect.objectContaining({ field: 'name', code: 'taken' })]);
    expect((await post('/schools', { name: 'Free name', first_admin: { name: 'n', email: 'hina@green.test' } })).body.error.details).toEqual([]);
  });

  describe('create-school script logic', () => {
    const env0 = { FIRST_ADMIN_PASSWORD: 'Temp-pass-12345' };
    const base = ['--name', 'Pilot School', '--admin-name', 'Head Teacher', '--admin-email', 'Head@Pilot.test'];

    it('parses arguments and reads passwords only from the environment', () => {
      expect(parseCreateSchoolArgs([...base, '--language', 'ur', '--admin-phone', '03001234567'], env0)).toEqual({
        name: 'Pilot School', language: 'ur', admin: { name: 'Head Teacher', email: 'head@pilot.test', phone: '03001234567', temporaryPassword: 'Temp-pass-12345' } });
      expect(parseCreateSchoolArgs([...base, '--invite'], {}).admin.temporaryPassword).toBeUndefined();
      expect(parseCreateSchoolArgs([...base, '--invite', '--gate-email', 'Gate@Pilot.test'], { GATE_PASSWORD: 'Gate-pass-12345' }).gate).toEqual({ name: 'Gate scanner', email: 'gate@pilot.test', password: 'Gate-pass-12345' });
    });

    it.each([
      [[...base, '--admin-password', 'x'], env0, /passwords come from the environment/],
      [base, {}, /--invite, or set FIRST_ADMIN_PASSWORD/],
      [[...base, '--invite'], env0, /either --invite or/],
      [base, { FIRST_ADMIN_PASSWORD: 'short' }, /at least 10/],
      [['--admin-name', 'a', '--admin-email', 'a@b.co', '--invite'], {}, /--name is required/],
      [[...base.slice(0, 4), '--admin-email', 'nope', '--invite'], {}, /valid email/],
      [[...base, '--invite', '--language', 'fr'], {}, /en or ur/],
      [[...base, '--invite', '--gate-email', 'g@g.co'], {}, /GATE_PASSWORD/],
      [[...base, '--invite', 'stray'], {}, /Unexpected argument/],
      [[...base, '--invite', '--name'], {}, /needs a value/],
    ])('refuses bad input %#', (argv, e, msg) => { expect(() => parseCreateSchoolArgs(argv as string[], e as any)).toThrow(msg as RegExp); expect(() => parseCreateSchoolArgs(argv as string[], e as any)).toThrow(UsageError); });

    it('runs against fakes: calls createSchool with the normalised phone and prints no password', async () => {
      const lines: string[] = []; const calls: any[] = [];
      const fake = { createSchool: async (dto: any, actor: any) => { calls.push(['school', dto, actor]); return { id: 'sid', name: dto.name, default_language: dto.default_language, late_cutoff: '08:30' } as any; }, addGate: async (id: string, g: any) => { calls.push(['gate', id, g]); return {} as any; } };
      const out = await runCreateSchool(parseCreateSchoolArgs([...base, '--admin-phone', '0300 1234567', '--gate-email', 'g@p.test'], { ...env0, GATE_PASSWORD: 'Gate-pass-12345' }), { schools: fake, normalizePhone, log: (l) => lines.push(l) });
      expect(out).toEqual({ schoolId: 'sid', gateCreated: true });
      expect(calls[0][1].first_admin).toMatchObject({ phone: '+923001234567', email: 'head@pilot.test', temporary_password: 'Temp-pass-12345' });
      expect(calls[0][2]).toMatchObject({ role: 'system' }); expect(calls[1]).toEqual(['gate', 'sid', { name: 'Gate scanner', email: 'g@p.test', password: 'Gate-pass-12345' }]);
      expect(lines.join('\n')).not.toMatch(/Temp-pass|Gate-pass|1234567/);
      await expect(runCreateSchool(parseCreateSchoolArgs([...base, '--invite', '--admin-phone', '123'], {}), { schools: fake, normalizePhone, log: () => undefined })).rejects.toThrow(/valid Pakistani mobile/);
    });

    it('runs for real on PGlite with the fake identity provider (no request context), gate account included', async () => {
      const lines: string[] = [];
      const args = parseCreateSchoolArgs([...base, '--admin-email', 'cli-admin@pilot.test', '--gate-email', 'gate@pilot.test', '--admin-phone', '03001234567'], { ...env0, GATE_PASSWORD: 'Gate-pass-12345' });
      const out = await runCreateSchool(args, { schools: env.t.app.get(SchoolsService), normalizePhone, log: (l) => lines.push(l) });
      expect(out.gateCreated).toBe(true);
      const staff = (await env.t.db.admin.query<any>(`SELECT role, email, can_send_results OR can_send_diary OR can_send_notices AS can_send FROM staff_profiles WHERE school_id = $1 ORDER BY role`, [out.schoolId])).rows;
      expect(staff).toEqual([{ role: 'admin', email: 'cli-admin@pilot.test', can_send: false }, { role: 'gate', email: 'gate@pilot.test', can_send: false }]);
      expect(env.t.supabase.byEmail('gate@pilot.test')!.appMetadata).toEqual({ role: 'gate', school_id: out.schoolId });
      const audit = (await env.t.db.admin.query<any>(`SELECT action, actor_id, actor_role, actor_name FROM audit_logs WHERE school_id = $1 ORDER BY created_at`, [out.schoolId])).rows;
      expect(audit).toEqual([{ action: 'school.create', actor_id: null, actor_role: 'system', actor_name: 'create-school script' }, { action: 'staff.create', actor_id: null, actor_role: 'system', actor_name: 'create-school script' }]);
      expect(lines.join('\n')).not.toMatch(/Temp-pass|Gate-pass/);
      // A second run with the same name is refused cleanly.
      await expect(runCreateSchool(args, { schools: env.t.app.get(SchoolsService), normalizePhone, log: () => undefined })).rejects.toThrow(/already exists/);
    });
  });
});
