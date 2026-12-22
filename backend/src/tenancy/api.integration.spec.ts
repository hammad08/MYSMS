import { Body, Controller, Get, Post } from '@nestjs/common';
import { IsString } from 'class-validator';
import request from 'supertest';
import { createApiTestApp, TestApp } from '../common/testing/test-app';
import { seedSchool, SeededSchool } from '../common/testing/fixtures';
import { signTestToken, TEST_ISSUER } from '../auth/testing/tokens';
import { Public, Roles } from '../auth/decorators';
import { SystemTx } from './system-tx';
import { TeacherScopeService } from './teacher-scope.service';
import { TenantTx } from './tenant-tx';
import { SignJWT } from 'jose';

class EchoDto { @IsString() name!: string }

@Controller('probe')
class ProbeController {
  constructor(private readonly tx: TenantTx, private readonly sys: SystemTx, private readonly scope: TeacherScopeService) {}

  @Roles('super_admin', 'admin', 'teacher') @Get('classes')
  classes() { return this.tx.run((db) => db.class.findMany({ select: { name: true }, orderBy: { name: 'asc' } })); }
  @Roles('super_admin', 'admin', 'teacher') @Get('whoami-db')
  whoami() { return this.tx.run((db) => db.$queryRaw`SELECT app_school_id()::text AS school, app_role() AS role`); }
  @Roles('admin') @Get('admin-only')
  adminOnly() { return { ok: true }; }
  @Get('no-roles')
  noRoles() { return { ok: true }; }
  @Public() @Get('public-tx')
  publicTx() { return this.tx.run((db) => db.class.count()); }
  @Roles('admin', 'teacher') @Get('sections')
  async sections() { return { section_ids: await this.scope.sectionIds() }; }
  @Roles('admin') @Post('echo')
  echo(@Body() dto: EchoDto) { return dto; }
  @Roles('admin') @Post('insert-other-school')
  insertOther(@Body() body: EchoDto) {
    // A handler bug: tries to write a class for a school other than the caller's. RLS must stop it.
    return this.tx.run(async (db) => {
      return db.academicYear.create({ data: { schoolId: body.name, name: 'hijack', startDate: new Date('2026-04-01'), endDate: new Date('2027-03-31') } });
    });
  }
  @Roles('super_admin') @Get('system-schools')
  systemSchools() { return this.sys.run((db) => db.school.count()); }
  @Roles('admin') @Get('system-inside-tenant')
  systemInside() { return this.tx.run(() => this.sys.run((db) => db.school.count())); }
  @Roles('admin') @Get('boom')
  boom(): never { throw new Error('secret internal detail +923001234567'); }
}

describe('tenancy and authentication through the real app (PGlite)', () => {
  let t: TestApp; let A: SeededSchool; let B: SeededSchool;
  beforeAll(async () => {
    t = await createApiTestApp(54511, { controllers: [ProbeController] });
    A = await seedSchool(t.db, 'Alpha'); B = await seedSchool(t.db, 'Beta');
  });
  afterAll(async () => { await t.close(); });

  const tok = (s: SeededSchool, role: 'admin' | 'teacher') => signTestToken({ sub: role === 'admin' ? s.adminUserId : s.teacherUserId, role, schoolId: s.schoolId });
  const bearer = async (p: Promise<string>) => `Bearer ${await p}`;

  describe('TenantTx and row level security', () => {
    it('school A sees only school A rows, school B only its own', async () => {
      const a = await request(t.http).get('/api/v1/probe/classes').set('Authorization', await bearer(tok(A, 'admin')));
      const b = await request(t.http).get('/api/v1/probe/classes').set('Authorization', await bearer(tok(B, 'admin')));
      expect(a.status).toBe(200); expect(a.body).toEqual([{ name: 'Class of Alpha' }]);
      expect(b.body).toEqual([{ name: 'Class of Beta' }]);
    });

    it('a super_admin has no school, so tenant tables come back empty (fail closed)', async () => {
      const r = await request(t.http).get('/api/v1/probe/classes').set('Authorization', await bearer(signTestToken({ role: 'super_admin' })));
      expect(r.status).toBe(200); expect(r.body).toEqual([]);
      const w = await request(t.http).get('/api/v1/probe/whoami-db').set('Authorization', await bearer(signTestToken({ role: 'super_admin' })));
      expect(w.body).toEqual([{ school: null, role: 'super_admin' }]);
    });

    it('a super_admin token that carries a school_id still gets no school', async () => {
      const r = await request(t.http).get('/api/v1/probe/whoami-db').set('Authorization', await bearer(signTestToken({ appMetadata: { role: 'super_admin', school_id: A.schoolId } })));
      expect(r.body).toEqual([{ school: null, role: 'super_admin' }]);
    });

    it('TenantTx.run without a verified identity throws instead of running unscoped', async () => {
      const r = await request(t.http).get('/api/v1/probe/public-tx');
      expect(r.status).toBe(401);
      expect(r.body.error.code).toBe('unauthenticated');
    });

    it('a handler that tries to write another school is stopped by the database', async () => {
      const r = await request(t.http).post('/api/v1/probe/insert-other-school').set('Authorization', await bearer(tok(A, 'admin'))).send({ name: B.schoolId });
      expect(r.status).toBeGreaterThanOrEqual(400); expect(r.status).toBeLessThan(500);
      const count = await t.db.admin.query<{ n: string }>(`SELECT count(*) AS n FROM academic_years WHERE school_id = $1`, [B.schoolId]);
      expect(Number(count.rows[0].n)).toBe(1);
      expect(r.body.error.code).toBe('forbidden');
    });

    it('SystemTx sees every school, and cannot be opened inside a tenant transaction', async () => {
      const sa = await request(t.http).get('/api/v1/probe/system-schools').set('Authorization', await bearer(signTestToken({ role: 'super_admin' })));
      expect(sa.status).toBe(200); expect(Number(sa.text)).toBeGreaterThanOrEqual(2);
      const nested = await request(t.http).get('/api/v1/probe/system-inside-tenant').set('Authorization', await bearer(tok(A, 'admin')));
      expect(nested.status).toBe(500);
      expect(nested.body.error.code).toBe('internal_error');
      expect(JSON.stringify(nested.body)).not.toMatch(/system|transaction/i);
    });

    it('the tenant settings do not leak to the next request on the same pooled connection', async () => {
      await request(t.http).get('/api/v1/probe/classes').set('Authorization', await bearer(tok(A, 'admin')));
      const r = await t.db.admin.query<{ s: string | null; r: string | null }>(`SELECT current_setting('app.school_id', true) AS s, current_setting('app.role', true) AS r`);
      expect(r.rows[0].s ?? '').toBe(''); expect(r.rows[0].r ?? '').toBe('');
    });
  });

  describe('a client cannot choose its school or role', () => {
    it('ignores X-School-Id, X-Role, query and cookies', async () => {
      const r = await request(t.http).get(`/api/v1/probe/whoami-db?school_id=${B.schoolId}&role=system&schoolId=${B.schoolId}`)
        .set('Authorization', await bearer(tok(A, 'admin')))
        .set('X-School-Id', B.schoolId).set('X-App-School-Id', B.schoolId).set('X-Role', 'system').set('X-App-Role', 'system').set('X-Tenant', B.schoolId)
        .set('Cookie', `school_id=${B.schoolId}; role=system`);
      expect(r.status).toBe(200);
      expect(r.body).toEqual([{ school: A.schoolId, role: 'admin' }]);
      const classes = await request(t.http).get(`/api/v1/probe/classes?school_id=${B.schoolId}`).set('Authorization', await bearer(tok(A, 'admin'))).set('X-School-Id', B.schoolId);
      expect(classes.body).toEqual([{ name: 'Class of Alpha' }]);
    });

    it('rejects a body that tries to carry school_id or role (unknown properties are forbidden)', async () => {
      const r = await request(t.http).post('/api/v1/probe/echo').set('Authorization', await bearer(tok(A, 'admin'))).send({ name: 'x', school_id: B.schoolId, role: 'system' });
      expect(r.status).toBe(422);
      expect(r.body.error.code).toBe('validation_failed');
      const fields = r.body.error.details.map((d: any) => d.field).sort();
      expect(fields).toEqual(['role', 'school_id']);
    });

    it('role "system" in a token is rejected', async () => {
      const r = await request(t.http).get('/api/v1/probe/classes').set('Authorization', await bearer(signTestToken({ role: 'system', schoolId: A.schoolId })));
      expect(r.status).toBe(401);
    });
  });

  describe('token verification', () => {
    const get = (auth?: string) => { const r = request(t.http).get('/api/v1/probe/classes'); return auth ? r.set('Authorization', auth) : r; };
    it('accepts a good token', async () => { expect((await get(await bearer(tok(A, 'admin')))).status).toBe(200); });
    it('rejects a missing header', async () => { const r = await get(); expect(r.status).toBe(401); expect(r.headers['www-authenticate']).toBe('Bearer'); });
    it('rejects garbage and other schemes', async () => {
      expect((await get('Bearer not.a.jwt')).status).toBe(401);
      expect((await get('Basic dXNlcjpwYXNz')).status).toBe(401);
      expect((await get('Bearer ')).status).toBe(401);
    });
    it('rejects a forged token (signed with the wrong secret)', async () => {
      const forged = await signTestToken({ role: 'admin', schoolId: A.schoolId, secret: 'another-secret-another-secret-another-1' });
      expect((await get(`Bearer ${forged}`)).status).toBe(401);
    });
    it('rejects a payload tampered after signing', async () => {
      const good = await tok(A, 'teacher'); const [h, p, s] = good.split('.');
      const claims = JSON.parse(Buffer.from(p, 'base64url').toString()); claims.app_metadata.role = 'admin';
      const tampered = [h, Buffer.from(JSON.stringify(claims)).toString('base64url'), s].join('.');
      expect((await get(`Bearer ${tampered}`)).status).toBe(401);
    });
    it('rejects alg none', async () => {
      const h = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
      const p = Buffer.from(JSON.stringify({ sub: A.adminUserId, aud: 'authenticated', iss: TEST_ISSUER, exp: Math.floor(Date.now() / 1000) + 600, app_metadata: { role: 'admin', school_id: A.schoolId } })).toString('base64url');
      expect((await get(`Bearer ${h}.${p}.`)).status).toBe(401);
    });
    it('rejects an expired token', async () => { expect((await get(`Bearer ${await signTestToken({ role: 'admin', schoolId: A.schoolId, expiresInS: -3600 })}`)).status).toBe(401); });
    it('rejects the wrong audience and the wrong issuer', async () => {
      expect((await get(`Bearer ${await signTestToken({ role: 'admin', schoolId: A.schoolId, audience: 'someone-else' })}`)).status).toBe(401);
      expect((await get(`Bearer ${await signTestToken({ role: 'admin', schoolId: A.schoolId, issuer: 'https://evil.example/auth/v1' })}`)).status).toBe(401);
    });
    it('rejects a token with no role, an unknown role, or a school role without school_id', async () => {
      expect((await get(`Bearer ${await signTestToken({ role: null, schoolId: A.schoolId })}`)).status).toBe(401);
      expect((await get(`Bearer ${await signTestToken({ role: 'owner', schoolId: A.schoolId })}`)).status).toBe(401);
      expect((await get(`Bearer ${await signTestToken({ role: 'admin' })}`)).status).toBe(401);
      expect((await get(`Bearer ${await signTestToken({ role: 'teacher', schoolId: 'not-a-uuid' })}`)).status).toBe(401);
    });
    it('rejects role set in user_metadata (editable by the user) instead of app_metadata', async () => {
      const r = await get(`Bearer ${await signTestToken({ appMetadata: {}, userMetadata: { role: 'admin', school_id: A.schoolId } })}`);
      expect(r.status).toBe(401);
    });
    it('rejects Supabase anon / service_role keys (valid signature, no subject)', async () => {
      const key = await new SignJWT({ role: 'service_role' }).setProtectedHeader({ alg: 'HS256' }).setIssuer(TEST_ISSUER).setIssuedAt().setExpirationTime('1h').sign(new TextEncoder().encode('test-secret-test-secret-test-secret-1234'));
      expect((await get(`Bearer ${key}`)).status).toBe(401);
    });
    it('401 bodies reveal nothing about why', async () => {
      const r = await get(`Bearer ${await signTestToken({ role: 'admin', schoolId: A.schoolId, expiresInS: -3600 })}`);
      expect(r.body.error.message).toBe('Authentication required');
    });
  });

  describe('roles', () => {
    it('blocks a teacher from admin routes and lets the admin in', async () => {
      const teacher = await request(t.http).get('/api/v1/probe/admin-only').set('Authorization', await bearer(tok(A, 'teacher')));
      expect(teacher.status).toBe(403); expect(teacher.body.error.code).toBe('forbidden');
      const sa = await request(t.http).get('/api/v1/probe/admin-only').set('Authorization', await bearer(signTestToken({ role: 'super_admin' })));
      expect(sa.status).toBe(403);
      expect((await request(t.http).get('/api/v1/probe/admin-only').set('Authorization', await bearer(tok(A, 'admin')))).status).toBe(200);
    });
    it('refuses a route that declares neither @Roles nor @Public', async () => {
      expect((await request(t.http).get('/api/v1/probe/no-roles').set('Authorization', await bearer(tok(A, 'admin')))).status).toBe(403);
    });
  });

  describe('teacher scope', () => {
    it('a teacher resolves only their assigned section; an admin is unrestricted', async () => {
      const tr = await request(t.http).get('/api/v1/probe/sections').set('Authorization', await bearer(tok(A, 'teacher')));
      expect(tr.body).toEqual({ section_ids: [A.sectionA] });
      const ad = await request(t.http).get('/api/v1/probe/sections').set('Authorization', await bearer(tok(A, 'admin')));
      expect(ad.body).toEqual({ section_ids: null });
    });
    it('a teacher token for school A cannot be pointed at school B assignments', async () => {
      // Same teacher user id, but a token claiming school B: no staff profile there, so nothing is in scope.
      const r = await request(t.http).get('/api/v1/probe/sections').set('Authorization', await bearer(signTestToken({ sub: A.teacherUserId, role: 'teacher', schoolId: B.schoolId })));
      expect(r.body).toEqual({ section_ids: [] });
    });
  });

  describe('health', () => {
    it('is public at /health and /api/v1/health and checks the database', async () => {
      for (const path of ['/health', '/api/v1/health']) {
        const r = await request(t.http).get(path);
        expect(r.status).toBe(200);
        expect(r.body.status).toBe('ok'); expect(typeof r.body.version).toBe('string'); expect(typeof r.body.time).toBe('string');
        expect(Object.keys(r.body).sort()).toEqual(['status', 'time', 'version']);
      }
    });
  });

  describe('error envelope', () => {
    const shape = (b: any) => { expect(Object.keys(b)).toEqual(['error']); expect(Object.keys(b.error).sort()).toEqual(['code', 'details', 'message', 'request_id']); expect(Array.isArray(b.error.details)).toBe(true); };
    it('is used for 404, 401, 403, 422 and 500 and echoes the request id', async () => {
      const admin = await bearer(tok(A, 'admin'));
      const nf = await request(t.http).get('/api/v1/nope').set('Authorization', admin).set('X-Request-Id', 'req-abc-12345678');
      expect(nf.status).toBe(404); shape(nf.body); expect(nf.body.error.code).toBe('not_found');
      expect(nf.body.error.request_id).toBe('req-abc-12345678'); expect(nf.headers['x-request-id']).toBe('req-abc-12345678');
      shape((await request(t.http).get('/api/v1/probe/classes')).body);
      shape((await request(t.http).get('/api/v1/probe/admin-only').set('Authorization', await bearer(tok(A, 'teacher')))).body);
      const v = await request(t.http).post('/api/v1/probe/echo').set('Authorization', admin).send({});
      shape(v.body); expect(v.body.error.details[0]).toEqual({ field: 'name', code: 'isString', message: expect.any(String) });
      const boom = await request(t.http).get('/api/v1/probe/boom').set('Authorization', admin);
      expect(boom.status).toBe(500); shape(boom.body); expect(boom.body.error.code).toBe('internal_error');
      expect(JSON.stringify(boom.body)).not.toMatch(/secret internal|923001234567/);
    });
    it('generates a request id when none is sent, and ignores an unsafe one', async () => {
      const r = await request(t.http).get('/api/v1/probe/classes').set('X-Request-Id', 'bad id\twith spaces');
      expect(r.body.error.request_id).toMatch(/^[0-9a-f-]{36}$/);
    });
    it('answers malformed JSON with the envelope', async () => {
      const r = await request(t.http).post('/api/v1/probe/echo').set('Authorization', await bearer(tok(A, 'admin'))).set('Content-Type', 'application/json').send('{"name":');
      expect(r.status).toBe(400); shape(r.body);
    });
    it('sends security headers and no-store', async () => {
      const r = await request(t.http).get('/health');
      expect(r.headers['x-content-type-options']).toBe('nosniff');
      expect(r.headers['strict-transport-security']).toMatch(/max-age=/);
      expect(r.headers['x-powered-by']).toBeUndefined();
      expect(r.headers['cache-control']).toBe('no-store');
      expect(r.headers['content-security-policy']).toMatch(/default-src 'none'/);
    });
  });
});
