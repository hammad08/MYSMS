import request from 'supertest';
import { bearer, Env, startEnv } from '../staff/testing/helpers';

describe('academic structure (PGlite)', () => {
  let env: Env;
  beforeAll(async () => { env = await startEnv(54671); });
  afterAll(async () => { await env.close(); });
  const as = async (who: any, school: any, m: 'get' | 'post' | 'patch' | 'delete', path: string, body?: object) => {
    const r = (request(env.t.http) as any)[m](`/api/v1${path}`).set('Authorization', await bearer(who, school));
    return body ? r.send(body) : r;
  };
  const admin = (m: 'get' | 'post' | 'patch' | 'delete', path: string, body?: object) => as('admin', env.A, m, path, body);

  describe('sessions', () => {
    let s1: string; let s2: string;
    it('the first session becomes current; creating another as current switches it; only one is ever current', async () => {
      const c1 = await admin('post', '/sessions', { name: '2027-28', start_date: '2027-04-01', end_date: '2028-03-31' });
      expect(c1.status).toBe(201); expect(c1.body).toMatchObject({ name: '2027-28', start_date: '2027-04-01', end_date: '2028-03-31', is_current: false });
      // seed already has a current session (2026), so this one is not current
      const c2 = await admin('post', '/sessions', { name: '2028-29', start_date: '2028-04-01', end_date: '2029-03-31', is_current: true });
      expect(c2.body.is_current).toBe(true); s2 = c2.body.id; s1 = c1.body.id;
      const list = await admin('get', '/sessions');
      expect(list.body.data.filter((s: any) => s.is_current)).toHaveLength(1);
      expect(list.body.data[0].name).toBe('2028-29'); // newest start first
    });
    it('PATCH is_current switches; cannot unset the current one; dates and names validated', async () => {
      expect((await admin('patch', `/sessions/${s1}`, { is_current: true })).body.is_current).toBe(true);
      expect((await admin('get', `/sessions/${s2}`)).body.is_current).toBe(false);
      expect((await admin('patch', `/sessions/${s1}`, { is_current: false })).status).toBe(409);
      expect((await admin('patch', `/sessions/${s1}`, { end_date: '2027-03-01' })).status).toBe(422);
      expect((await admin('post', '/sessions', { name: 'x', start_date: '2027-13-01', end_date: '2028-01-01' })).status).toBe(422);
      expect((await admin('post', '/sessions', { name: 'x', start_date: '2027-05-01', end_date: '2027-05-01' })).status).toBe(422);
      expect((await admin('post', '/sessions', { name: '2027-28', start_date: '2030-04-01', end_date: '2031-03-31' })).status).toBe(409);
      expect((await admin('post', '/sessions', { name: '  ', start_date: '2030-04-01', end_date: '2031-03-31' })).status).toBe(422);
    });
    it('cannot delete the current session or one with classes; can delete an empty one (soft)', async () => {
      expect((await admin('delete', `/sessions/${s1}`)).status).toBe(409);
      await admin('post', '/classes', { session_id: s2, name: 'Nursery' });
      expect((await admin('delete', `/sessions/${s2}`)).status).toBe(409);
      const e = await admin('post', '/sessions', { name: 'Empty', start_date: '2040-04-01', end_date: '2041-03-31' });
      expect((await admin('delete', `/sessions/${e.body.id}`)).status).toBe(204);
      expect((await admin('get', `/sessions/${e.body.id}`)).status).toBe(404);
      expect((await env.t.db.admin.query<any>(`SELECT deleted_at FROM academic_years WHERE id = $1`, [e.body.id])).rows[0].deleted_at).not.toBeNull();
      // a deleted name can be reused
      expect((await admin('post', '/sessions', { name: 'Empty', start_date: '2040-04-01', end_date: '2041-03-31' })).status).toBe(201);
    });
  });

  describe('classes, sections, subjects, class subjects', () => {
    let cls: string; let sec: string; let subj: string; let cs: string; let session: string;
    beforeAll(async () => { session = (await admin('get', '/sessions')).body.data.find((s: any) => s.is_current).id; });

    it('classes: create, list by session, patch, duplicate name in a session, unknown session', async () => {
      const c = await admin('post', '/classes', { session_id: session, name: 'Class 6', display_order: 6 });
      expect(c.status).toBe(201); expect(c.body).toMatchObject({ session_id: session, name: 'Class 6', display_order: 6 }); cls = c.body.id;
      expect((await admin('post', '/classes', { session_id: session, name: 'Class 6' })).status).toBe(409);
      expect((await admin('post', '/classes', { session_id: '00000000-0000-4000-8000-000000000000', name: 'X' })).status).toBe(422);
      expect((await admin('post', '/classes', { session_id: session, name: 'X', school_id: env.B.schoolId })).status).toBe(422);
      expect((await admin('patch', `/classes/${cls}`, { name: 'Class Six', display_order: 3 })).body).toMatchObject({ name: 'Class Six', display_order: 3 });
      const l = await admin('get', `/classes?sessionId=${session}`);
      expect(l.body.data.map((c: any) => c.name)).toEqual(expect.arrayContaining(['Class Six']));
      expect(l.body.data.every((c: any) => c.session_id === session)).toBe(true);
    });
    it('sections: create under a class, filter, duplicate, patch, class_name in output', async () => {
      const s = await admin('post', '/sections', { class_id: cls, name: 'A' });
      expect(s.status).toBe(201); expect(s.body).toMatchObject({ class_id: cls, class_name: 'Class Six', name: 'A', student_count: null }); sec = s.body.id;
      expect((await admin('post', '/sections', { class_id: cls, name: 'A' })).status).toBe(409);
      expect((await admin('post', '/sections', { class_id: env.B.classId, name: 'A' })).status).toBe(422);
      expect((await admin('patch', `/sections/${sec}`, { name: 'Alpha' })).body.name).toBe('Alpha');
      expect((await admin('get', `/sections?classId=${cls}`)).body.data.map((x: any) => x.id)).toEqual([sec]);
    });
    it('subjects and class_subjects: create, duplicate, link, patch order, list by class', async () => {
      const s = await admin('post', '/subjects', { name: 'Urdu', display_order: 2 });
      expect(s.status).toBe(201); subj = s.body.id;
      expect((await admin('post', '/subjects', { name: 'Urdu' })).status).toBe(409);
      const link = await admin('post', '/class-subjects', { class_id: cls, subject_id: subj, display_order: 1 });
      expect(link.status).toBe(201); expect(link.body).toMatchObject({ class_id: cls, subject_id: subj, subject_name: 'Urdu', display_order: 1 }); cs = link.body.id;
      expect((await admin('post', '/class-subjects', { class_id: cls, subject_id: subj })).status).toBe(409);
      expect((await admin('post', '/class-subjects', { class_id: cls, subject_id: env.B.subjectId })).status).toBe(422);
      expect((await admin('patch', `/class-subjects/${cs}`, { display_order: 5 })).body.display_order).toBe(5);
      expect((await admin('get', `/class-subjects?classId=${cls}`)).body.data).toHaveLength(1);
    });
    it('deleting is refused while something still depends on the row, then soft deletes in order', async () => {
      expect((await admin('delete', `/subjects/${subj}`)).status).toBe(409);
      expect((await admin('delete', `/classes/${cls}`)).status).toBe(409);
      // an enrolled student blocks deleting the section
      const stu = (await env.t.db.admin.query<any>(`INSERT INTO students(school_id, admission_no, name, gender, date_of_birth, father_name) VALUES ($1,'T-1','Kid','M','2015-01-01','Dad') RETURNING id`, [env.A.schoolId])).rows[0].id;
      await env.t.db.admin.query(`INSERT INTO enrollments(school_id, student_id, academic_year_id, section_id) VALUES ($1,$2,$3,$4)`, [env.A.schoolId, stu, session, sec]);
      const enrolled = (await env.t.db.admin.query<any>(`SELECT count(*)::int n FROM enrollments WHERE section_id = $1`, [sec])).rows[0].n;
      expect(enrolled).toBe(1);
      expect((await admin('delete', `/sections/${sec}`)).status).toBe(409);
      await env.t.db.admin.query(`UPDATE enrollments SET deleted_at = now() WHERE section_id = $1`, [sec]);
      expect((await admin('delete', `/class-subjects/${cs}`)).status).toBe(204);
      expect((await admin('delete', `/subjects/${subj}`)).status).toBe(204);
      expect((await admin('delete', `/sections/${sec}`)).status).toBe(204);
      expect((await admin('delete', `/classes/${cls}`)).status).toBe(204);
      expect((await admin('get', `/classes/${cls}`)).status).toBe(404);
      expect((await admin('delete', `/classes/${cls}`)).status).toBe(404);
    });
    it('every write is audited with before and after', async () => {
      const acts = (await env.t.db.admin.query<any>(`SELECT action FROM audit_logs WHERE school_id = $1 AND entity IN ('class','section','subject','class_subject','session')`, [env.A.schoolId])).rows.map((r) => r.action);
      expect(acts).toEqual(expect.arrayContaining(['class.create', 'class.update', 'class.delete', 'section.create', 'section.update', 'section.delete', 'subject.create', 'subject.delete', 'class_subject.create', 'class_subject.update', 'class_subject.delete', 'session.create', 'session.set_current', 'session.delete']));
      const upd = (await env.t.db.admin.query<any>(`SELECT before, after FROM audit_logs WHERE action = 'class.update' AND school_id = $1`, [env.A.schoolId])).rows[0];
      expect(upd.before.name).toBe('Class 6'); expect(upd.after.name).toBe('Class Six');
    });
  });

  describe('school isolation', () => {
    it('school B sees none of school A\'s structure, by list or by id, and cannot write into it', async () => {
      const b = (m: 'get' | 'post' | 'patch' | 'delete', p: string, body?: object) => as('admin', env.B, m, p, body);
      for (const p of ['sessions', 'classes', 'sections', 'subjects', 'class-subjects']) {
        const r = await b('get', `/${p}?page_size=200`);
        expect(JSON.stringify(r.body)).not.toContain(env.A.schoolId);
        expect(JSON.stringify(r.body.data.map((x: any) => x.class_name ?? x.name))).not.toMatch(/Class of Alpha|Maths A/);
      }
      expect((await b('get', `/classes/${env.A.classId}`)).status).toBe(404);
      expect((await b('get', `/sections/${env.A.sectionA}`)).status).toBe(404);
      expect((await b('patch', `/sections/${env.A.sectionA}`, { name: 'Z' })).status).toBe(404);
      expect((await b('delete', `/subjects/${env.A.subjectId}`)).status).toBe(404);
      expect((await b('post', '/sections', { class_id: env.A.classId, name: 'Evil' })).status).toBe(422);
      expect((await env.t.db.admin.query(`SELECT 1 FROM sections WHERE name = 'Evil'`)).rows).toHaveLength(0);
    });
    it('each school can use the same names independently', async () => {
      const a = await as('admin', env.A, 'post', '/subjects', { name: 'Science' });
      const b = await as('admin', env.B, 'post', '/subjects', { name: 'Science' });
      expect([a.status, b.status]).toEqual([201, 201]);
    });
    it('a super admin has no school and so no academic data through these routes', async () => {
      const r = await as('super_admin', undefined, 'get', '/classes');
      expect(r.status).toBe(403);
    });
  });

  describe('teacher scope matrix (teacher of Alpha is assigned to section A only)', () => {
    const t = (m: 'get' | 'post' | 'patch' | 'delete', p: string, body?: object, school = env?.A) => as('teacher', school, m, p, body);
    let otherClass: string; let otherSection: string;
    beforeAll(async () => {
      const sess = (await admin('get', '/sessions')).body.data.find((s: any) => s.is_current).id;
      otherClass = (await admin('post', '/classes', { session_id: sess, name: 'Other class' })).body.id;
      otherSection = (await admin('post', '/sections', { class_id: otherClass, name: 'Z' })).body.id;
      await admin('post', '/class-subjects', { class_id: otherClass, subject_id: env.A.subjectId });
    });

    it('reads: sessions and subjects are visible; sections, classes and class subjects only for assigned sections', async () => {
      expect((await t('get', '/sessions')).status).toBe(200);
      expect((await t('get', '/subjects')).body.data.map((s: any) => s.name)).toContain('Maths');
      expect((await t('get', '/sections')).body.data.map((s: any) => s.id)).toEqual([env.A.sectionA]);
      expect((await t('get', '/classes')).body.data.map((c: any) => c.id)).toEqual([env.A.classId]);
      expect((await t('get', '/class-subjects')).body.data.every((c: any) => c.class_id === env.A.classId)).toBe(true);
      expect((await t('get', `/class-subjects?classId=${otherClass}`)).body.data).toEqual([]);
      expect((await t('get', `/sections?classId=${otherClass}`)).body.data).toEqual([]);
    });
    it('by id: the assigned section and its class are readable, others are 403', async () => {
      expect((await t('get', `/sections/${env.A.sectionA}`)).status).toBe(200);
      expect((await t('get', `/classes/${env.A.classId}`)).status).toBe(200);
      expect((await t('get', `/sections/${env.A.sectionB}`)).status).toBe(403);
      expect((await t('get', `/sections/${otherSection}`)).status).toBe(403);
      expect((await t('get', `/classes/${otherClass}`)).status).toBe(403);
      const csOther = (await admin('get', `/class-subjects?classId=${otherClass}`)).body.data[0].id;
      expect((await t('get', `/class-subjects/${csOther}`)).status).toBe(403);
    });
    it('writes: a teacher cannot create, change or delete any structure', async () => {
      const id = '00000000-0000-4000-8000-000000000001';
      const writes: [any, string, object][] = [
        ['post', '/sessions', { name: 'n', start_date: '2050-01-01', end_date: '2051-01-01' }], ['patch', `/sessions/${id}`, {}], ['delete', `/sessions/${id}`, {}],
        ['post', '/classes', { session_id: id, name: 'n' }], ['patch', `/classes/${env.A.classId}`, { name: 'x' }], ['delete', `/classes/${env.A.classId}`, {}],
        ['post', '/sections', { class_id: env.A.classId, name: 'n' }], ['patch', `/sections/${env.A.sectionA}`, { name: 'x' }], ['delete', `/sections/${env.A.sectionA}`, {}],
        ['post', '/subjects', { name: 'n' }], ['patch', `/subjects/${env.A.subjectId}`, { name: 'x' }], ['delete', `/subjects/${env.A.subjectId}`, {}],
        ['post', '/class-subjects', { class_id: env.A.classId, subject_id: env.A.subjectId }], ['patch', `/class-subjects/${id}`, {}], ['delete', `/class-subjects/${id}`, {}],
      ];
      for (const [m, p, b] of writes) expect([m, p, (await t(m, p, b)).status]).toEqual([m, p, 403]);
      expect((await env.t.db.admin.query<any>(`SELECT name FROM sections WHERE id = $1`, [env.A.sectionA])).rows[0].name).toBe('A');
    });
    it('a teacher with no assignment sees no sections or classes; a teacher of another school never sees Alpha rows', async () => {
      await env.t.db.admin.query(`UPDATE teacher_assignments SET deleted_at = now() WHERE section_id = $1`, [env.B.sectionA]);
      expect((await t('get', '/sections', undefined, env.B)).body.data).toEqual([]);
      expect((await t('get', '/classes', undefined, env.B)).body.data).toEqual([]);
      expect((await t('get', `/sections/${env.A.sectionA}`, undefined, env.B)).status).toBe(403);
      await env.t.db.admin.query(`UPDATE teacher_assignments SET deleted_at = NULL WHERE section_id = $1`, [env.B.sectionA]);
      expect((await t('get', '/sections', undefined, env.B)).body.data.map((s: any) => s.id)).toEqual([env.B.sectionA]);
    });
    it('admin is unrestricted', async () => {
      const ids = (await admin('get', '/sections?page_size=200')).body.data.map((s: any) => s.id);
      expect(ids).toEqual(expect.arrayContaining([env.A.sectionA, env.A.sectionB, otherSection]));
    });
  });

  describe('sent by a phone that worked without internet', () => {
    const id = (n: number) => `7b1f0000-0000-4000-8000-00000000000${n}`;
    it('a class with its section and subject, chosen ids: twice sent is once saved, and removed ones do not come back', async () => {
      const session = (await admin('get', '/sessions')).body.data.find((s: any) => s.is_current).id;
      const steps: [string, any][] = [
        ['/classes', { id: id(1), session_id: session, name: 'Phone class' }], ['/sections', { id: id(2), class_id: id(1), name: 'A' }],
        ['/subjects', { id: id(3), name: 'Phone subject' }], ['/class-subjects', { id: id(4), class_id: id(1), subject_id: id(3) }],
      ];
      for (const [path, body] of steps) {
        const [a, b] = [await admin('post', path, body), await admin('post', path, body)];
        expect([a.status, b.status, a.body.id]).toEqual([201, 201, body.id]);
        expect(b.body).toEqual(a.body);
      }
      expect((await admin('get', `/sections?classId=${id(1)}`)).body.data).toHaveLength(1);
      expect((await as('admin', env.B, 'post', '/subjects', { id: id(3), name: 'Other school' })).status).toBe(409);
      await admin('delete', `/class-subjects/${id(4)}`);
      expect((await admin('post', ...steps[3])).status).toBe(409);
    });
    it('two admins change the same name: the second is asked; another field, or the same value, is fine', async () => {
      const p = (body: object) => admin('patch', `/classes/${id(1)}`, body);
      expect((await p({ name: 'First', base: { name: 'Phone class' } })).status).toBe(200);
      const second = await p({ name: 'Second', base: { name: 'Phone class' } });
      expect(second.status).toBe(409);
      expect(second.body.error.details).toEqual([expect.objectContaining({ field: 'name', code: 'changed' })]);
      expect((await p({ name: 'First', base: { name: 'Phone class' } })).status).toBe(200);
      expect((await p({ display_order: 7, base: { display_order: 0 } })).body).toMatchObject({ name: 'First', display_order: 7 });
    });
  });
});
