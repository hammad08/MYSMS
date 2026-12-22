import 'reflect-metadata';
import { HttpException } from '@nestjs/common';
import { DiaryService } from './diary.service';
import { TeacherScopeService } from '../auth/teacher-scope.service';
import { dateToDb } from '../attendance/date.util';

const admin: any = { id: 'u-admin', role: 'admin', name: 'A' };
const t1: any = { id: 'u-t1', role: 'teacher', name: 'T1' };
const t2: any = { id: 'u-t2', role: 'teacher', name: 'T2' };
const SES = 'ses1', CL = 'cl1', SEC = 'secA', SEC_B = 'secB', MATH = 'math', URDU = 'urdu', SCI = 'sci';
const NOW = new Date('2026-12-22T06:00:00Z'); // 11:00 in Karachi, local date 2026-12-22
const DAY = '2026-12-22';

type Assign = { user: string; class_id: string; section_id: string; subject_id: string | null };

function setup(assigns: Assign[]) {
  const rows: any[] = [];
  const audits: any[] = [];
  const subjects: any = { [MATH]: { id: MATH, name: 'Math', code: 'M' }, [URDU]: { id: URDU, name: 'Urdu', code: 'U' }, [SCI]: { id: SCI, name: 'Science', code: 'S' } };
  let seq = 0;
  const withSubject = (r: any) => ({ ...r, subject: subjects[r.subject_id] });
  const matches = (r: any, w: any) => Object.entries(w).every(([k, v]: any) => {
    if (v && typeof v === 'object' && 'in' in v) return v.in.includes(r[k]);
    if (v instanceof Date) return r[k] && r[k].getTime() === v.getTime();
    return r[k] === v;
  });
  const prisma: any = {
    rows,
    academicSession: { findFirst: jest.fn(async () => ({ id: SES })) },
    section: { findFirst: jest.fn(async ({ where }: any) => ([SEC, SEC_B].includes(where.id) && where.class_id === CL ? { id: where.id } : null)) },
    classSubject: { findFirst: jest.fn(async ({ where }: any) => ([MATH, URDU, SCI].includes(where.subject_id) ? { subject_id: where.subject_id } : null)) },
    teacherAssignment: {
      findFirst: jest.fn(async ({ where }: any) => {
        const uid = where.teacher.user_id;
        const hit = assigns.find((a) => a.user === uid && a.class_id === where.class_id && a.section_id === where.section_id
          && (!where.OR || where.OR.some((o: any) => o.subject_id === a.subject_id)));
        return hit ? { id: 'x' } : null;
      }),
      findMany: jest.fn(async ({ where }: any) => assigns.filter((a) => a.user === where.teacher.user_id)),
    },
    diaryEntry: {
      create: jest.fn(async ({ data }: any) => {
        const r = { id: `e${++seq}`, created_at: new Date(), updated_at: new Date(), updated_by: null, ...data };
        rows.push(r);
        return withSubject(r);
      }),
      findUnique: jest.fn(async ({ where }: any) => { const r = rows.find((x) => x.id === where.id); return r ? withSubject(r) : null; }),
      findMany: jest.fn(async ({ where }: any) => rows.filter((r) => matches(r, where)).map(withSubject)),
      update: jest.fn(async ({ where, data }: any) => { const r = rows.find((x) => x.id === where.id); Object.assign(r, data, { updated_at: new Date() }); return withSubject(r); }),
      updateMany: jest.fn(async ({ where, data }: any) => {
        const hit = rows.filter((r) => r.status === where.status && where.id.in.includes(r.id));
        hit.forEach((r) => Object.assign(r, data));
        return { count: hit.length };
      }),
    },
  };
  const audit: any = { record: jest.fn(async (i: any) => { audits.push(i); }) };
  const svc = new DiaryService(prisma, new TeacherScopeService(prisma), audit);
  svc.now = () => NOW;
  return { svc, prisma, audits, rows };
}

const base = (o: any = {}) => ({ class_id: CL, section_id: SEC, date: DAY, subject_id: MATH, homework: 'Exercise 4', ...o });
const A = (user: string, section = SEC, subject: string | null = null): Assign => ({ user, class_id: CL, section_id: section, subject_id: subject });
const status = async (p: Promise<unknown>) => { try { await p; return 200; } catch (e) { return e instanceof HttpException ? e.getStatus() : 500; } };

describe('diary create / edit / archive', () => {
  it('creates a draft by default, records creator and audit', async () => {
    const { svc, audits } = setup([]);
    const e = await svc.create(admin, base({ notes: 'bring ruler', due_date: '2026-12-24' }));
    expect(e).toMatchObject({ status: 'draft', created_by: 'u-admin', due_date: '2026-12-24', date: DAY, notes: 'bring ruler' });
    expect(e.subject.name).toBe('Math');
    expect(audits[0].action).toBe('diary.create');
  });

  it('can create as published', async () => {
    const { svc } = setup([]);
    expect((await svc.create(admin, base({ status: 'published' }))).status).toBe('published');
  });

  it('rejects a due date before the entry date, accepts the same day', async () => {
    const { svc } = setup([]);
    expect(await status(svc.create(admin, base({ due_date: '2026-12-21' })))).toBe(422);
    expect(await status(svc.create(admin, base({ due_date: DAY })))).toBe(200);
  });

  it('rejects due date before entry date on edit', async () => {
    const { svc } = setup([]);
    const e = await svc.create(admin, base());
    expect(await status(svc.update(admin, e.id, { due_date: '2026-12-01' }))).toBe(422);
  });

  it('enforces text limits and strips control characters', async () => {
    const { svc } = setup([]);
    expect(await status(svc.create(admin, base({ homework: 'x'.repeat(2001) })))).toBe(422);
    expect(await status(svc.create(admin, base({ homework: 'x'.repeat(2000) })))).toBe(200);
    expect(await status(svc.create(admin, base({ notes: 'n'.repeat(1001) })))).toBe(422);
    expect(await status(svc.create(admin, base({ homework: '   ' })))).toBe(422);
    const e = await svc.create(admin, base({ homework: 'a\u0000b\u0007c\nd\r\ne' }));
    expect(e.homework).toBe('abc\nd\r\ne');
  });

  it('allows several entries for the same subject and date when titled', async () => {
    const { svc, rows } = setup([]);
    await svc.create(admin, base({ title: 'Worksheet' }));
    await svc.create(admin, base({ title: 'Reading' }));
    await svc.create(admin, base());
    expect(rows).toHaveLength(3);
  });

  it('Urdu/Unicode text round-trips unchanged through create, list and edit', async () => {
    const { svc } = setup([]);
    const urdu = 'سوال نمبر ۵ حل کریں۔\nصفحہ ۲۰ پڑھیں\u200c 😀 𝔘';
    const e = await svc.create(admin, base({ homework: urdu, notes: 'نوٹ: کل ٹیسٹ ہے', title: 'اردو مشق' }));
    expect(e.homework).toBe(urdu);
    const listed = await svc.list(admin, { class: CL, section: SEC, date: DAY });
    const got: any = listed.subjects[0].entries[0];
    expect(got.homework).toBe(urdu);
    expect(got.notes).toBe('نوٹ: کل ٹیسٹ ہے');
    expect(got.title).toBe('اردو مشق');
    const edited = await svc.update(admin, e.id, { notes: 'تبدیل شدہ نوٹ' });
    expect(edited.homework).toBe(urdu);
    expect(edited.notes).toBe('تبدیل شدہ نوٹ');
  });

  it('edit keeps updated_by, audits before/after text; no-op edit changes nothing', async () => {
    const { svc, audits } = setup([A('u-t1')]);
    const e = await svc.create(t1, base({ homework: 'old text' }));
    const upd = await svc.update(admin, e.id, { homework: 'new text' });
    expect(upd.homework).toBe('new text');
    expect(upd.updated_by).toBe('u-admin');
    expect(upd.created_by).toBe('u-t1');
    const a = audits.find((x) => x.action === 'diary.update');
    expect(a.before.homework).toBe('old text');
    expect(a.after.homework).toBe('new text');
    expect(a.entityId).toBe(e.id);
    const n = audits.length;
    await svc.update(admin, e.id, { homework: 'new text' });
    expect(audits).toHaveLength(n);
  });

  it('archive is soft: row kept, hidden from lists, visible to admin on request', async () => {
    const { svc, rows, audits } = setup([A('u-t1')]);
    const keep = await svc.create(t1, base());
    const gone = await svc.create(t1, base({ homework: 'drop me' }));
    await svc.archive(t1, gone.id);
    expect(rows.find((r) => r.id === gone.id).status).toBe('archived');
    expect(rows).toHaveLength(2);
    expect(audits.some((a) => a.action === 'diary.archive')).toBe(true);

    const q = { class: CL, section: SEC, date: DAY };
    const normal = await svc.list(admin, q);
    expect(normal.subjects[0].entries.map((x: any) => x.id)).toEqual([keep.id]);
    const teacherView = await svc.list(t1, { ...q, include_archived: 'true' });
    expect(teacherView.subjects[0].entries).toHaveLength(1);
    const adminAll = await svc.list(admin, { ...q, include_archived: 'true' });
    expect(adminAll.subjects[0].entries).toHaveLength(2);
    expect(await status(svc.update(t1, gone.id, { homework: 'x' }))).toBe(404);
    await expect(svc.archive(admin, gone.id)).resolves.toBeUndefined(); // idempotent
  });

  it('groups a section\'s entries by subject', async () => {
    const { svc } = setup([]);
    await svc.create(admin, base({ subject_id: URDU }));
    await svc.create(admin, base({ subject_id: MATH }));
    await svc.create(admin, base({ subject_id: MATH, title: 'second' }));
    const r = await svc.list(admin, { class: CL, section: SEC, date: DAY });
    expect(r.subjects.map((s: any) => [s.subject.name, s.entries.length])).toEqual([['Math', 2], ['Urdu', 1]]);
  });
});

describe('diary publish', () => {
  it('publishes all drafts once, then reports 0 (idempotent)', async () => {
    const { svc, rows } = setup([]);
    await svc.create(admin, base());
    await svc.create(admin, base({ subject_id: URDU }));
    await svc.create(admin, base({ subject_id: SCI, status: 'published' }));
    const p = { class_id: CL, section_id: SEC, date: DAY };
    expect((await svc.publish(admin, p)).published).toBe(2);
    expect(rows.every((r) => r.status === 'published')).toBe(true);
    const stamp = rows.map((r) => r.updated_at.getTime());
    expect((await svc.publish(admin, p)).published).toBe(0);
    expect(rows.map((r) => r.updated_at.getTime())).toEqual(stamp);
  });

  it('does not publish another section or an archived entry', async () => {
    const { svc, rows } = setup([]);
    await svc.create(admin, base({ section_id: SEC_B }));
    const arch = await svc.create(admin, base());
    await svc.archive(admin, arch.id);
    expect((await svc.publish(admin, { class_id: CL, section_id: SEC, date: DAY })).published).toBe(0);
    expect(rows.find((r) => r.section_id === SEC_B).status).toBe('draft');
  });

  it('a subject-level teacher publishes only their subject drafts', async () => {
    const { svc, rows } = setup([A('u-t1', SEC, MATH)]);
    await svc.create(admin, base());
    await svc.create(admin, base({ subject_id: URDU }));
    const r = await svc.publish(t1, { class_id: CL, section_id: SEC, date: DAY });
    expect(r).toEqual({ published: 1, skipped_not_permitted: 1 });
    expect(rows.find((x) => x.subject_id === URDU).status).toBe('draft');
  });

  it('a teacher of another section cannot publish', async () => {
    const { svc } = setup([A('u-t1', SEC_B)]);
    expect(await status(svc.publish(t1, { class_id: CL, section_id: SEC, date: DAY }))).toBe(403);
  });
});

describe('diary permissions', () => {
  it('teacher cannot create for an unassigned subject or section', async () => {
    const { svc } = setup([A('u-t1', SEC, MATH)]);
    expect(await status(svc.create(t1, base()))).toBe(200);
    expect(await status(svc.create(t1, base({ subject_id: URDU })))).toBe(403);
    expect(await status(svc.create(t1, base({ section_id: SEC_B })))).toBe(403);
    expect(await status(svc.create(t2, base()))).toBe(403);
  });

  it('section-level assignment covers every subject', async () => {
    const { svc } = setup([A('u-t1', SEC, null)]);
    expect(await status(svc.create(t1, base({ subject_id: SCI })))).toBe(200);
  });

  it('one section cannot read another section\'s entries', async () => {
    const { svc } = setup([A('u-t1', SEC), A('u-t2', SEC_B)]);
    await svc.create(admin, base({ homework: 'secret for A' }));
    expect(await status(svc.list(t2, { class: CL, section: SEC, date: DAY }))).toBe(403);
    const own = await svc.list(t2, { class: CL, section: SEC_B, date: DAY });
    expect(own.subjects).toEqual([]);
    const mine = await svc.list(t1, { class: CL, section: SEC, date: DAY });
    expect(mine.subjects[0].entries).toHaveLength(1);
  });

  it('teacher may edit another teacher\'s entry only for an assigned subject', async () => {
    const { svc } = setup([A('u-t1', SEC, MATH), A('u-t2', SEC, URDU)]);
    const e = await svc.create(t1, base());
    expect(await status(svc.update(t2, e.id, { homework: 'hijack' }))).toBe(403);
    expect(await status(svc.archive(t2, e.id))).toBe(403);
    const u = await svc.create(t2, base({ subject_id: URDU }));
    expect(await status(svc.update(t1, u.id, { homework: 'x' }))).toBe(403);
    // moving an entry into an unassigned subject is also refused
    expect(await status(svc.update(t1, e.id, { subject_id: URDU }))).toBe(403);
    // a colleague assigned to the same subject may edit it
    const { svc: s2 } = setup([A('u-t1', SEC, MATH), A('u-t2', SEC, MATH)]);
    const e2 = await s2.create(t1, base());
    expect(await status(s2.update(t2, e2.id, { homework: 'ok' }))).toBe(200);
  });

  it('entries older than 30 days need an admin to edit', async () => {
    const { svc, rows } = setup([A('u-t1')]);
    const old = await svc.create(admin, base({ date: '2026-11-22' })); // exactly 30 days old: still allowed
    expect(await status(svc.update(t1, old.id, { homework: 'ok' }))).toBe(200);
    const older = await svc.create(admin, base({ date: '2026-11-21' })); // 31 days old
    expect(await status(svc.update(t1, older.id, { homework: 'late fix' }))).toBe(403);
    expect(await status(svc.archive(t1, older.id))).toBe(403);
    expect(await status(svc.update(admin, older.id, { homework: 'admin fix' }))).toBe(200);
    expect(rows.find((r) => r.id === older.id).homework).toBe('admin fix');
  });

  it('unknown entry is 404; section not in class is 422', async () => {
    const { svc } = setup([]);
    expect(await status(svc.update(admin, 'nope', { homework: 'x' }))).toBe(404);
    expect(await status(svc.create(admin, base({ section_id: 'other' })))).toBe(422);
  });
});
