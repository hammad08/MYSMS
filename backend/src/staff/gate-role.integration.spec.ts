import 'reflect-metadata';
import { Controller, Post } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { readFileSync } from 'fs';
import { join } from 'path';
import request from 'supertest';
import { Roles } from '../auth/decorators';
import { ApiError } from '../common/errors/api-error';
import { GATE_ROUTES, isGateRoute } from '../auth/gate-routes';
import { JwtVerifier, TokenRejected } from '../auth/jwt-verifier.service';
import { PERMISSIONS } from '../auth/permissions';
import { RolesGuard } from '../auth/roles.guard';
import { signTestToken } from '../auth/testing/tokens';
import { Role, ROLES } from '../tenancy/auth-context';
import { bearer, Env, startEnv } from './testing/helpers';

interface Row { method: string; path: string; roles: Role[]; public: boolean }

/** Reads the endpoint table of openapi/ENDPOINTS.md: | METHOD | `path` | roles | summary |. */
function endpointRows(): Row[] {
  const md = readFileSync(join(__dirname, '..', '..', '..', 'openapi', 'ENDPOINTS.md'), 'utf8');
  const rows: Row[] = [];
  for (const line of md.split('\n')) {
    const m = /^\|\s*(GET|POST|PUT|PATCH|DELETE)\s*\|\s*`([^`]+)`\s*\|\s*([^|]+?)\s*\|/.exec(line);
    if (!m) continue;
    const roleText = m[3];
    const map: Record<string, Role> = { SA: 'super_admin', A: 'admin', T: 'teacher' };
    rows.push({ method: m[1], path: m[2], roles: roleText.split(',').map((x) => map[x.trim()]).filter(Boolean), public: /public/i.test(roleText) });
  }
  return rows;
}
const concrete = (p: string) => p.replace(/\{[^}]+\}/g, '00000000-0000-4000-8000-000000000001');

const guardFor = (roles: Role[], req: { method: string; originalUrl: string }, role: Role) => {
  class H {} Roles(...roles)(H);
  const ctx: any = { getHandler: () => function handler() { /* noop */ }, getClass: () => H, switchToHttp: () => ({ getRequest: () => ({ ...req, auth: { userId: 'u', role, schoolId: 's' } }) }) };
  return new RolesGuard(new Reflector()).canActivate(ctx);
};

@Controller('probe-gate')
class GateProbe { @Roles('admin', 'teacher', 'gate', 'super_admin') @Post('anything') any() { return { ok: true }; } }

describe('gate (scanner device) role', () => {
  const rows = endpointRows();

  it('the endpoint list was parsed (guards against an empty test)', () => {
    expect(rows.length).toBeGreaterThan(120);
    expect(rows.some((r) => r.method === 'POST' && r.path === '/attendance/scan')).toBe(true);
    expect(rows.some((r) => r.method === 'POST' && r.path === '/attendance/sync')).toBe(true);
  });

  it('is part of the roles model, with a minimal permission set', () => {
    expect(ROLES).toContain('gate'); expect(PERMISSIONS.gate).toEqual(['attendance.scan']);
    expect(GATE_ROUTES.map((r) => `${r.method} ${r.path}`)).toEqual(['POST /api/v1/attendance/scan', 'POST /api/v1/attendance/sync']);
  });

  it('JwtVerifier accepts a gate token with a school, and refuses one without a school or with an unknown role', async () => {
    const env = await startEnv(54661);
    try {
      const v = env.t.app.get(JwtVerifier);
      const ok = await v.verify(await signTestToken({ role: 'gate', schoolId: env.A.schoolId }));
      expect(ok).toMatchObject({ role: 'gate', schoolId: env.A.schoolId });
      await expect(v.verify(await signTestToken({ role: 'gate' }))).rejects.toBeInstanceOf(TokenRejected);
      await expect(v.verify(await signTestToken({ role: 'scanner', schoolId: env.A.schoolId }))).rejects.toBeInstanceOf(TokenRejected);
    } finally { await env.close(); }
  });

  it.each(rows.map((r) => [`${r.method} ${r.path}`, r] as const))('allow-list: %s is refused for gate unless it is attendance scan or sync (even if @Roles wrongly lists gate)', async (_n, r) => {
    const url = `/api/v1${concrete(r.path)}`;
    const allowed = r.method === 'POST' && (r.path === '/attendance/scan' || r.path === '/attendance/sync');
    // Worst case: every route also lists 'gate' in @Roles.
    const call = () => guardFor([...r.roles, 'gate' as Role], { method: r.method, originalUrl: url }, 'gate');
    if (r.public) return; // public routes take no token at all
    if (allowed) expect(call()).toBe(true);
    else expect(call).toThrow(ApiError);
    // And without 'gate' in @Roles it is refused everywhere, scan and sync included.
    expect(() => guardFor(r.roles, { method: r.method, originalUrl: url }, 'gate')).toThrow(ApiError);
  });

  it('isGateRoute is exact: method, path, query string and trailing slash handled, look-alikes refused', () => {
    expect(isGateRoute('POST', '/api/v1/attendance/scan?x=1')).toBe(true);
    expect(isGateRoute('post', '/api/v1/attendance/sync/')).toBe(true);
    for (const [m, u] of [['GET', '/api/v1/attendance/scan'], ['POST', '/api/v1/attendance/scan/extra'], ['POST', '/api/v1/attendance/manual'], ['POST', '/api/v1/attendance/review/confirm'],
      ['POST', '/api/v1/attendance/scan/../students'], ['POST', '/attendance/scan'], ['POST', '/api/v1/attendance/scanx'], ['POST', '/api/v1//attendance/scan'], ['PUT', '/api/v1/attendance/sync'], [undefined, undefined]] as const) {
      expect(isGateRoute(m, u)).toBe(false);
    }
  });

  describe('through the real app', () => {
    let env: Env;
    beforeAll(async () => { env = await startEnv(54662, [GateProbe]); });
    afterAll(async () => { await env.close(); });

    it('a gate token gets 403 on every route this task owns, /me and logout included, and on a route that lists gate by mistake', async () => {
      const mine = rows.filter((r) => !r.path.includes('qr-cards') && /^\/(schools|settings|sessions|classes|sections|subjects|class-subjects|teachers|teacher-assignments|audit-logs|me|auth\/logout)(\/|$)/.test(r.path));
      expect(mine.length).toBeGreaterThan(40);
      const auth = await bearer('gate', env.A);
      for (const r of mine) {
        const res = await (request(env.t.http) as any)[r.method.toLowerCase()](`/api/v1${concrete(r.path)}`).set('Authorization', auth).send(r.method === 'GET' ? undefined : {});
        expect([r.method, r.path, res.status]).toEqual([r.method, r.path, 403]);
      }
      const probe = await request(env.t.http).post('/api/v1/probe-gate/anything').set('Authorization', auth);
      expect(probe.status).toBe(403);
      expect((await request(env.t.http).post('/api/v1/probe-gate/anything').set('Authorization', await bearer('admin', env.A))).status).toBe(201);
    });

    it('the database accepts a gate staff profile but never lets it carry a send flag', async () => {
      await env.t.db.admin.query(`INSERT INTO staff_profiles(school_id, auth_user_id, role, name) VALUES ($1, gen_random_uuid(), 'gate', 'Gate')`, [env.A.schoolId]);
      await expect(env.t.db.admin.query(`INSERT INTO staff_profiles(school_id, auth_user_id, role, name, can_send_diary) VALUES ($1, gen_random_uuid(), 'gate', 'Gate2', true)`, [env.A.schoolId])).rejects.toThrow();
      await expect(env.t.db.admin.query(`INSERT INTO staff_profiles(school_id, auth_user_id, role, name) VALUES ($1, gen_random_uuid(), 'janitor', 'X')`, [env.A.schoolId])).rejects.toThrow();
    });
  });
});
