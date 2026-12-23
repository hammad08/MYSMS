import { Body, Controller, Post } from '@nestjs/common';
import request from 'supertest';
import { Roles } from '../auth/decorators';
import { TenantTx } from '../tenancy/tenant-tx';
import { bearer, Env, startEnv } from '../staff/testing/helpers';
import { AuditService } from './audit.service';

@Controller('probe-audit')
class ProbeAuditController {
  constructor(private readonly tx: TenantTx, private readonly audit: AuditService) {}

  @Roles('admin', 'teacher') @Post('log')
  async log(@Body() b: any) {
    await this.tx.run(async () => { await this.audit.log(b.action ?? 'probe.log', 'probe', b.entityId ?? 'p1', b.details ?? {}); });
    return { ok: true };
  }
  /** The change and its audit row share one transaction: failing after logging must leave no audit row. */
  @Roles('admin') @Post('rollback')
  async rollback() {
    await this.tx.run(async (db) => {
      await db.subject.create({ data: { schoolId: (await db.school.findFirstOrThrow()).id, name: 'ghost subject' } });
      await this.audit.log('probe.rolled_back', 'probe', 'x', { after: { a: 1 } });
      throw new Error('boom');
    });
  }
}

describe('audit trail (PGlite)', () => {
  let env: Env;
  beforeAll(async () => { env = await startEnv(54631, [ProbeAuditController]); });
  afterAll(async () => { await env.close(); });
  const get = async (who: any, school: any, qs = '') => request(env.t.http).get(`/api/v1/audit-logs${qs}`).set('Authorization', await bearer(who, school));
  const rows = (schoolId: string, where = '') => env.t.db.admin.query<any>(`SELECT * FROM audit_logs WHERE school_id = $1 ${where} ORDER BY created_at`, [schoolId]);

  it('answers a list as an object, as the contract says', async () => {
    const id = (await env.t.db.admin.query<any>(`INSERT INTO audit_logs(school_id, action, entity, entity_id, before, after) VALUES ($1, 'student.guardians_replaced', 'student', 's-list', '[{"name":"Dad"}]', '[]') RETURNING id`, [env.A.schoolId])).rows[0].id;
    const r = await get('admin', env.A, '?entity=student');
    expect(r.status).toBe(200); expect(r.body.data.find((x: any) => x.id === id)).toMatchObject({ before: { items: [{ name: 'Dad' }] }, after: { items: [] } });
  });

  it('stores details masked: phones last 4, no CNIC, no secrets, in the row itself', async () => {
    const r = await request(env.t.http).post('/api/v1/probe-audit/log').set('Authorization', await bearer('admin', env.A))
      .send({ action: 'student.update', entityId: 's-1', details: {
        before: { name: 'Ali', whatsapp_number: '+923001234567', father_cnic: '35202-1234567-1' },
        after: { name: 'Ali K', whatsapp_number: '+923009998888', password: 'hunter2', note: 'father CNIC 3520212345671, call 03001112222' },
        reason: 'fixed typo', count: 3 } });
    expect(r.status).toBe(201);
    const row = (await rows(env.A.schoolId, `AND action = 'student.update'`)).rows[0];
    const raw = JSON.stringify(row);
    expect(raw).not.toMatch(/3001234567|3009998888|1234567|hunter2|3520212345671|03001112222|3001112222/);
    expect(row.before).toEqual({ name: 'Ali', whatsapp_number: '********4567', father_cnic: '[REDACTED]' });
    expect(row.after.whatsapp_number).toBe('********8888'); expect(row.after.password).toBe('[REDACTED]'); expect(row.after.count).toBe(3);
    expect(row.reason).toBe('fixed typo'); expect(row.actor_id).toBe(env.A.adminUserId); expect(row.actor_role).toBe('admin'); expect(row.school_id).toBe(env.A.schoolId);
    expect(row.entity).toBe('probe'); expect(row.entity_id).toBe('s-1'); expect(row.request_id).toBeTruthy();
  });

  it('joins the caller transaction: a failed action leaves neither its change nor its audit row', async () => {
    const r = await request(env.t.http).post('/api/v1/probe-audit/rollback').set('Authorization', await bearer('admin', env.A));
    expect(r.status).toBe(500);
    expect((await rows(env.A.schoolId, `AND action = 'probe.rolled_back'`)).rows).toHaveLength(0);
    expect((await env.t.db.admin.query(`SELECT 1 FROM subjects WHERE name = 'ghost subject'`)).rows).toHaveLength(0);
  });

  it('is append-only in the database (update, delete, truncate refused even for the superuser)', async () => {
    await expect(env.t.db.admin.query(`UPDATE audit_logs SET action = 'x'`)).rejects.toThrow(/append-only/);
    await expect(env.t.db.admin.query(`DELETE FROM audit_logs`)).rejects.toThrow(/append-only/);
    await expect(env.t.db.admin.query(`TRUNCATE audit_logs`)).rejects.toThrow(/append-only/);
    expect(Object.getOwnPropertyNames(AuditService.prototype).sort()).toEqual(['constructor', 'log']);
  });

  describe('viewer', () => {
    beforeAll(async () => {
      for (let i = 0; i < 5; i++) await request(env.t.http).post('/api/v1/probe-audit/log').set('Authorization', await bearer('admin', env.B)).send({ action: `b.act${i}`, entityId: `e${i}`, details: { after: { i } } });
      await request(env.t.http).post('/api/v1/probe-audit/log').set('Authorization', await bearer('teacher', env.A)).send({ action: 'a.teacher', details: {} });
    });

    it('filters by one kind of thing or by several', async () => {
      const total = async (entity: string) => (await get('admin', env.B, `?entity=${entity}`)).body.pagination.total;
      expect(await total('probe')).toBe(5); expect(await total('staff,probe')).toBe(5); expect(await total('staff,student')).toBe(0);
    });

    it('an admin sees only their own school, newest first, with the contract fields', async () => {
      const r = await get('admin', env.A);
      expect(r.status).toBe(200);
      expect(r.body.data.every((x: any) => x.school_id === env.A.schoolId)).toBe(true);
      expect(r.body.data.map((x: any) => x.action)).not.toContain('b.act0');
      expect(Object.keys(r.body.data[0]).sort()).toEqual(['action', 'actor_id', 'actor_name', 'after', 'before', 'created_at', 'entity', 'entity_id', 'id', 'reason', 'request_id', 'school_id']);
      const times = r.body.data.map((x: any) => Date.parse(x.created_at)); expect([...times].sort((a, b) => b - a)).toEqual(times);
    });

    it('filters by entity, actor and date range, and paginates', async () => {
      const bAll = await get('admin', env.B, '?page_size=2&page=1');
      expect(bAll.body.pagination).toEqual({ page: 1, page_size: 2, total: 5, total_pages: 3 });
      const p3 = await get('admin', env.B, '?page_size=2&page=3');
      expect(p3.body.data).toHaveLength(1);
      expect((await get('admin', env.A, `?actor=${env.A.teacherUserId}`)).body.data.map((x: any) => x.action)).toEqual(['a.teacher']);
      expect((await get('admin', env.A, '?entity=nothing')).body.pagination.total).toBe(0);
      const future = new Date(Date.now() + 3600_000).toISOString();
      expect((await get('admin', env.A, `?from=${encodeURIComponent(future)}`)).body.pagination.total).toBe(0);
      expect((await get('admin', env.A, `?to=${encodeURIComponent(future)}`)).body.pagination.total).toBeGreaterThan(0);
      expect((await get('admin', env.A, '?from=not-a-date')).status).toBe(422);
      expect((await get('admin', env.A, `?from=${encodeURIComponent(future)}&to=2020-01-01T00:00:00Z`)).status).toBe(422);
      expect((await get('admin', env.A, '?page_size=500')).status).toBe(422);
    });

    it('an admin cannot look at another school (schoolId is refused, own id is fine)', async () => {
      expect((await get('admin', env.A, `?schoolId=${env.B.schoolId}`)).status).toBe(403);
      expect((await get('admin', env.A, `?schoolId=${env.A.schoolId}`)).status).toBe(200);
    });

    it('a teacher cannot read the audit trail', async () => { expect((await get('teacher', env.A)).status).toBe(403); });

    it('a super admin sees every school and can narrow to one', async () => {
      const all = await get('super_admin', undefined, '?page_size=200');
      const schools = new Set(all.body.data.map((x: any) => x.school_id));
      expect(schools.has(env.A.schoolId) && schools.has(env.B.schoolId)).toBe(true);
      const only = await get('super_admin', undefined, `?schoolId=${env.B.schoolId}`);
      expect(only.body.pagination.total).toBe(5);
      expect(only.body.data.every((x: any) => x.school_id === env.B.schoolId)).toBe(true);
    });
  });
});
