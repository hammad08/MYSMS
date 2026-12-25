import request from 'supertest';
import { bearer, Env, startEnv } from '../staff/testing/helpers';
import { SettingsService } from './settings.service';

describe('settings (PGlite)', () => {
  let env: Env;
  beforeAll(async () => { env = await startEnv(54681); });
  afterAll(async () => { await env.close(); });
  const as = async (who: any, school: any, m: 'get' | 'put' | 'patch', path: string, body?: object) => {
    const r = (request(env.t.http) as any)[m](`/api/v1/settings${path}`).set('Authorization', await bearer(who, school));
    return body ? r.send(body) : r;
  };

  it('defaults for a school: late cut-off 08:30, Sunday off, preset 33, English, year in admission numbers', async () => {
    const r = await as('admin', env.A, 'get', '/school');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ id: env.A.schoolId, name: 'Alpha', default_language: 'en', is_active: true, admission_prefix: null, admission_include_year: true, admission_digits: 4, active_grading_scheme_id: null, late_cutoff: '08:30', student_count: null, created_at: expect.any(String) });
    expect((await as('admin', env.A, 'get', '/attendance')).body).toEqual({ late_cutoff: '08:30', weekly_off: [0] });
    expect((await as('admin', env.A, 'get', '/admission-numbering')).body).toEqual({ prefix: null, include_year: true, digits: 4 });
  });

  it('a teacher can read school, attendance and numbering settings but not change any', async () => {
    for (const p of ['/school', '/attendance', '/admission-numbering']) expect((await as('teacher', env.A, 'get', p)).status).toBe(200);
    expect((await as('teacher', env.A, 'patch', '/school', { name: 'Mine now' })).status).toBe(403);
    expect((await as('teacher', env.A, 'put', '/attendance', { late_cutoff: '09:00', weekly_off: [0] })).status).toBe(403);
    expect((await as('teacher', env.A, 'put', '/admission-numbering', { prefix: 'X', include_year: false, digits: 3 })).status).toBe(403);
    expect((await as('gate', env.A, 'get', '/school')).status).toBe(403);
    expect((await as('super_admin', undefined, 'get', '/school')).status).toBe(403);
    expect((await env.t.db.admin.query<any>(`SELECT name FROM schools WHERE id = $1`, [env.A.schoolId])).rows[0].name).toBe('Alpha');
  });

  it('admin updates name and language (audited); unknown fields such as is_active are refused', async () => {
    const r = await as('admin', env.A, 'patch', '/school', { name: 'Alpha Grammar', default_language: 'ur' });
    expect(r.status).toBe(200); expect(r.body).toMatchObject({ name: 'Alpha Grammar', default_language: 'ur', is_active: true });
    expect((await as('admin', env.A, 'patch', '/school', { is_active: false })).status).toBe(422);
    expect((await as('admin', env.A, 'patch', '/school', { name: '   ' })).status).toBe(422);
    expect((await as('admin', env.A, 'patch', '/school', { default_language: 'fr' })).status).toBe(422);
    expect((await as('admin', env.B, 'get', '/school')).body).toMatchObject({ name: 'Beta', default_language: 'en' });
    const a = (await env.t.db.admin.query<any>(`SELECT before, after FROM audit_logs WHERE school_id = $1 AND action = 'settings.school_update'`, [env.A.schoolId])).rows;
    expect(a).toHaveLength(1); expect(a[0].before).toMatchObject({ name: 'Alpha' }); expect(a[0].after).toMatchObject({ name: 'Alpha Grammar', default_language: 'ur' });
  });

  it('attendance settings: late cut-off and weekly off days, validated, per school, audited', async () => {
    const r = await as('admin', env.A, 'put', '/attendance', { late_cutoff: '08:45', weekly_off: [6, 5] });
    expect(r.body).toEqual({ late_cutoff: '08:45', weekly_off: [5, 6] });
    expect((await as('teacher', env.A, 'get', '/attendance')).body).toEqual({ late_cutoff: '08:45', weekly_off: [5, 6] });
    expect((await as('admin', env.B, 'get', '/attendance')).body).toEqual({ late_cutoff: '08:30', weekly_off: [0] });
    expect((await as('admin', env.A, 'get', '/school')).body.late_cutoff).toBe('08:45');
    const row = (await env.t.db.admin.query<any>(`SELECT weekly_off, weekly_off_days FROM school_settings WHERE school_id = $1`, [env.A.schoolId])).rows[0];
    expect(row).toEqual({ weekly_off: 5, weekly_off_days: [5, 6] });
    expect((await as('admin', env.A, 'put', '/attendance', { late_cutoff: '08:30', weekly_off: [] })).body.weekly_off).toEqual([]);
    for (const bad of [{ late_cutoff: '8:30', weekly_off: [0] }, { late_cutoff: '24:00', weekly_off: [0] }, { late_cutoff: '08:30', weekly_off: [7] }, { late_cutoff: '08:30', weekly_off: [0, 0] }, { late_cutoff: '08:30', weekly_off: [-1] }, { late_cutoff: '08:30', weekly_off: 'sun' }, { late_cutoff: '08:30' }, { weekly_off: [0] }]) {
      expect([JSON.stringify(bad), (await as('admin', env.A, 'put', '/attendance', bad)).status]).toEqual([JSON.stringify(bad), 422]);
    }
    const acts = (await env.t.db.admin.query<any>(`SELECT before, after FROM audit_logs WHERE school_id = $1 AND action = 'settings.attendance' ORDER BY created_at`, [env.A.schoolId])).rows;
    expect(acts[0].before).toEqual({ late_cutoff: '08:30', weekly_off: [0] }); expect(acts[0].after).toEqual({ late_cutoff: '08:45', weekly_off: [5, 6] });
  });

  it('admission numbering: set, read back, per school, validation', async () => {
    const put = await as('admin', env.A, 'put', '/admission-numbering', { prefix: ' gps ', include_year: true, digits: 5 });
    expect(put.body).toEqual({ prefix: 'gps', include_year: true, digits: 5 });
    expect((await as('admin', env.A, 'get', '/school')).body).toMatchObject({ admission_prefix: 'gps', admission_digits: 5 });
    expect((await as('teacher', env.A, 'get', '/admission-numbering')).body).toEqual({ prefix: 'gps', include_year: true, digits: 5 });
    expect((await as('admin', env.A, 'put', '/admission-numbering', { prefix: null, include_year: false, digits: 10 })).body).toEqual({ prefix: null, include_year: false, digits: 10 });
    expect((await as('admin', env.A, 'put', '/admission-numbering', { prefix: '', include_year: true, digits: 1 })).body.prefix).toBeNull();
    for (const bad of [{ prefix: 'A B', include_year: true, digits: 4 }, { prefix: 'x'.repeat(11), include_year: true, digits: 4 }, { prefix: 'A', include_year: true, digits: 0 }, { prefix: 'A', include_year: true, digits: 11 }, { prefix: 'A', include_year: 'yes', digits: 4 }, { prefix: 'A', digits: 4 }]) {
      expect([JSON.stringify(bad), (await as('admin', env.A, 'put', '/admission-numbering', bad)).status]).toEqual([JSON.stringify(bad), 422]);
    }
    expect((await as('admin', env.B, 'get', '/admission-numbering')).body).toEqual({ prefix: null, include_year: true, digits: 4 });
    const a = (await env.t.db.admin.query<any>(`SELECT before, after FROM audit_logs WHERE school_id = $1 AND action = 'settings.admission_numbering' ORDER BY created_at LIMIT 1`, [env.A.schoolId])).rows[0];
    expect(a.before).toEqual({ prefix: null, include_year: true, digits: 4 }); expect(a.after).toEqual({ prefix: 'gps', include_year: true, digits: 5 });
  });

  it('pass mark preset is stored per school through the service (the grading task owns the routes), audited, only 33, 40 or 50', async () => {
    // The service is request-scoped through TenantTx, so drive it through a real request context via a tiny probe: use the DB directly after calling the service inside a request-like store.
    const svc = env.t.app.get(SettingsService);
    const ctx = (svc as any).ctx; const tenantTx = (svc as any).tx;
    const { signTestToken } = await import('../auth/testing/tokens');
    const auth = await env.t.app.get((await import('../auth/jwt-verifier.service')).JwtVerifier).verify(await signTestToken({ sub: env.A.adminUserId, role: 'admin', schoolId: env.A.schoolId }));
    await ctx.run('test', async () => {
      ctx.setAuth(auth);
      expect(await svc.getPassMarkPreset()).toBe(33);
      expect(await svc.setPassMarkPreset(40)).toBe(40);
      expect(await svc.getPassMarkPreset()).toBe(40);
      await expect(svc.setPassMarkPreset(35)).rejects.toMatchObject({ code: 'validation_failed' });
    });
    void tenantTx;
    expect((await env.t.db.admin.query<any>(`SELECT pass_mark_preset FROM school_settings WHERE school_id = $1`, [env.A.schoolId])).rows[0].pass_mark_preset).toBe(40);
    expect((await env.t.db.admin.query<any>(`SELECT pass_mark_preset FROM school_settings WHERE school_id = $1`, [env.B.schoolId])).rows[0].pass_mark_preset).toBe(33);
    await expect(env.t.db.admin.query(`UPDATE school_settings SET pass_mark_preset = 35`)).rejects.toThrow();
    const a = (await env.t.db.admin.query<any>(`SELECT before, after FROM audit_logs WHERE school_id = $1 AND action = 'settings.pass_mark_preset'`, [env.A.schoolId])).rows;
    expect(a).toEqual([{ before: { pass_mark_preset: 33 }, after: { pass_mark_preset: 40 } }]);
  });

  it('changed by somebody else meanwhile: the person is asked first', async () => {
    const now = (await as('admin', env.A, 'get', '/attendance')).body;
    const put = (late_cutoff: string, base: object) => as('admin', env.A, 'put', '/attendance', { ...now, late_cutoff, base });
    expect((await put('07:45', now)).body).toEqual({ ...now, late_cutoff: '07:45' });
    expect((await put('09:15', now)).body.error.details).toEqual([expect.objectContaining({ field: 'late_cutoff', code: 'changed' })]);
    expect((await put('07:45', now)).status).toBe(200); // sent twice
    await as('admin', env.A, 'put', '/attendance', now);
  });
});

describe('school row protection (database)', () => {
  let env: Env;
  beforeAll(async () => { env = await startEnv(54682); });
  afterAll(async () => { await env.close(); });
  it('the schools table stays a platform table: an admin or teacher cannot write it directly, a super admin can', async () => {
    const A = env.A.schoolId;
    expect((await env.t.db.withSchool(A, 'admin', (tx) => tx.query(`UPDATE schools SET name = 'Renamed' WHERE id = $1`, [A]))).affectedRows).toBe(0);
    expect((await env.t.db.withSchool(A, 'teacher', (tx) => tx.query(`UPDATE schools SET is_active = false WHERE id = $1`, [A]))).affectedRows).toBe(0);
    expect((await env.t.db.withSchool(null, 'super_admin', (tx) => tx.query(`UPDATE schools SET is_active = false WHERE id = $1`, [A]))).affectedRows).toBe(1);
  });
  it('PATCH /settings/school renames only the caller\'s school, from the token, and cannot touch is_active', async () => {
    const r = await request(env.t.http).patch('/api/v1/settings/school').set('Authorization', await bearer('admin', env.B)).send({ name: 'Beta Renamed', is_active: false, school_id: env.A.schoolId });
    expect(r.status).toBe(422);
    const ok = await request(env.t.http).patch('/api/v1/settings/school').set('Authorization', await bearer('admin', env.B)).send({ name: 'Beta Renamed' });
    expect(ok.status).toBe(200);
    expect((await env.t.db.admin.query<any>(`SELECT id, name, is_active FROM schools WHERE id IN ($1,$2) ORDER BY name`, [env.A.schoolId, env.B.schoolId])).rows.map((x) => [x.name, x.is_active]))
      .toEqual([['Alpha', false], ['Beta Renamed', true]]); // Alpha was deactivated by the super admin in the previous test; Beta's is_active did not change
  });
});
