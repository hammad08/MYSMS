import { AuditService } from '../audit/audit.service';
import { idempotencyKey } from '../whatsapp/outbox/idempotency';
import { createValidationPipe } from '../auth/validation';
import { NoticeSendDto } from './notices.dto';
import { NoticesService } from './notices.service';

const SESSION = 's1', C5 = 'c5', C6 = 'c6', S5A = 'sec5a', S5B = 'sec5b', S6A = 'sec6a';
const ADMIN = { id: 'admin1', role: 'admin' as const, name: 'Admin' };
const TEACHER = { id: 'teach1', role: 'teacher' as const, name: 'T' };
const NOTICE = 'n1';
const T_OK = { id: 'tpl1', name: 'notice_v1', language: 'en', purpose: 'notice', status: 'approved' };

const stu = (id: string, name: string, extra: any = {}) => ({
  id, admission_no: `A-${id}`, full_name: name, photo_url: null, is_active: true,
  guardians: [{ id: `g-${id}`, name: `P ${name}`, whatsapp_e164: `+92300123${id.padStart(4, '0')}`, is_primary: true }], ...extra,
});

function setup(opts: { assignments?: any[]; students?: { class_id: string; section_id: string; student: any }[]; outboxRows?: any[]; templates?: any[]; notice?: any } = {}) {
  const enrollments = opts.students ?? [
    { class_id: C5, section_id: S5A, student: stu('1', 'Ali') },
    { class_id: C5, section_id: S5A, student: stu('2', 'Bina', { guardians: [{ id: 'g-2', name: 'x', whatsapp_e164: 'not-a-number', is_primary: true }] }) },
    { class_id: C5, section_id: S5B, student: stu('3', 'Cara', { is_active: false }) },
    { class_id: C6, section_id: S6A, student: stu('4', 'Dan', { guardians: [
      { id: 'g-4', name: 'P Dan', whatsapp_e164: '+923001230004', is_primary: true },
      { id: 'g-4b', name: 'Aunt', whatsapp_e164: '+923001239999', is_primary: false }] }) },
    { class_id: C5, section_id: S5B, student: stu('5', 'Eve', { guardians: [] }) },
  ];
  const outboxRows: any[] = opts.outboxRows ?? [];
  const templates = opts.templates ?? [T_OK, { id: 'tpl-pend', purpose: 'notice', status: 'pending' }, { id: 'tpl-res', purpose: 'result', status: 'approved' }];
  const sections = [{ id: S5A, class_id: C5 }, { id: S5B, class_id: C5 }, { id: S6A, class_id: C6 }];
  const prisma: any = {
    notice: {
      findUnique: jest.fn(async ({ where }: any) => (where.id === NOTICE ? opts.notice ?? { id: NOTICE, title: 'Holiday', body: 'School closed Monday', template_id: null } : null)),
      create: jest.fn(async ({ data }: any) => ({ id: 'new-notice', created_at: new Date(), ...data })),
      findMany: jest.fn(async () => []), count: jest.fn(async () => 0),
    },
    whatsappTemplate: {
      findUnique: jest.fn(async ({ where }: any) => templates.find((t: any) => t.id === where.id) ?? null),
      findFirst: jest.fn(async () => templates.find((t: any) => t.purpose === 'notice' && t.status === 'approved') ?? null),
    },
    academicSession: { findFirst: jest.fn(async () => ({ id: SESSION })), findUnique: jest.fn(async ({ where }: any) => (where.id === SESSION ? { id: SESSION } : null)) },
    teacherAssignment: { findMany: jest.fn(async () => opts.assignments ?? []) },
    section: {
      findUnique: jest.fn(async ({ where }: any) => sections.find((s) => s.id === where.id) ?? null),
      findMany: jest.fn(async ({ where }: any) => sections.filter((s) => s.class_id === where.class_id)),
    },
    class: { findUnique: jest.fn(async ({ where }: any) => ([C5, C6].includes(where.id) ? { id: where.id } : null)) },
    enrollment: {
      findMany: jest.fn(async ({ where }: any) => enrollments.filter((e) =>
        (!where.class_id || e.class_id === where.class_id) && (!where.section_id || e.section_id === where.section_id) && (!where.student_id || e.student.id === where.student_id))),
    },
    student: { findUnique: jest.fn(async () => null) },
    messageOutbox: {
      findMany: jest.fn(async ({ where }: any) => outboxRows.filter((r) => where.OR.some((c: any) =>
        c.idempotency_key ? c.idempotency_key.in.includes(r.idempotency_key) : c.to_e164.in.includes(r.to_e164)))),
      groupBy: jest.fn(async () => []),
    },
    messageBatch: { findUnique: jest.fn(async ({ where }: any) => ({ id: where.id, created_by: ADMIN.id, created_at: new Date() })), findMany: jest.fn(async () => []), count: jest.fn(async () => 0) },
  };
  // Fake outbox that mimics the real idempotency behaviour: existing keys are skipped.
  const store = outboxRows;
  const outbox: any = {
    enqueueBatch: jest.fn(async (kind: string, items: any[], meta: any) => {
      const batch_id = `b${outbox.enqueueBatch.mock.calls.length - 1}`;
      let created = 0; const skipped: any[] = [];
      for (const it of items) {
        const key = idempotencyKey(kind as any, it.contentId, it.studentId, it.guardianId, it.termOrDate ?? '');
        if (store.some((r) => r.idempotency_key === key)) { skipped.push(it); continue; }
        store.push({ id: `o${store.length}`, idempotency_key: key, status: 'queued', batch_id, to_e164: it.toE164, payload: it.payload, template_id: it.templateId, student_id: it.studentId, guardian_id: it.guardianId });
        created++;
      }
      return { batch_id, created, skipped_duplicates: skipped.length, skipped };
    }),
    resend: jest.fn(async () => ({})),
    counts: jest.fn(async () => ({ total: 0 })),
  };
  const audit = { record: jest.fn(async () => undefined) } as unknown as AuditService & { record: jest.Mock };
  const svc = new NoticesService(prisma, outbox, audit);
  return { svc, prisma, outbox, audit, store };
}

const aud = (a: any, extra: any = {}) => ({ notice_id: NOTICE, audience: a, confirm: true, ...extra });
const teacherAll = [{ class_id: C5, section_id: S5A }, { class_id: C5, section_id: S5B }];
const byStatus = (p: any) => Object.fromEntries(p.recipients.map((r: any) => [r.full_name, r.status]));

describe('notice audience resolution', () => {
  it('all: every active student primary guardian, inactive / no-number reported', async () => {
    const { svc } = setup();
    const p = await svc.preview(ADMIN, { notice_id: NOTICE, audience: { type: 'all' } });
    expect(byStatus(p)).toEqual({ Ali: 'ready', Bina: 'no_whatsapp_number', Cara: 'student_inactive', Dan: 'ready', Eve: 'no_whatsapp_number' });
    expect(p).toMatchObject({ recipient_count: 2, will_send: 2, already_sent: 0, no_whatsapp_number: 2, student_inactive: 1, total_students: 5 });
    expect(p.recipients.find((r: any) => r.full_name === 'Dan')!.guardian_id).toBe('g-4'); // primary only, secondary excluded
  });
  it('class, section and student audiences', async () => {
    const { svc } = setup();
    expect((await svc.preview(ADMIN, { notice_id: NOTICE, audience: { type: 'class', class_id: C6 } })).recipients.map((r: any) => r.full_name)).toEqual(['Dan']);
    const sec = await svc.preview(ADMIN, { notice_id: NOTICE, audience: { type: 'section', section_id: S5A } });
    expect(sec.recipients.map((r: any) => r.full_name)).toEqual(['Ali', 'Bina']);
    const one = await svc.preview(ADMIN, { notice_id: NOTICE, audience: { type: 'student', student_id: '1' } });
    expect(one.recipients).toHaveLength(1);
    expect(one.recipients[0].status).toBe('ready');
  });
  it('include_secondary_guardians adds the second guardian', async () => {
    const { svc } = setup();
    const p = await svc.preview(ADMIN, { notice_id: NOTICE, audience: { type: 'student', student_id: '4' }, include_secondary_guardians: true });
    expect(p.recipients.map((r: any) => r.guardian_id)).toEqual(['g-4', 'g-4b']);
  });
  it('preview never returns a full phone number and never enqueues', async () => {
    const { svc, outbox } = setup();
    const p = await svc.preview(ADMIN, { notice_id: NOTICE, audience: { type: 'all' } });
    expect(JSON.stringify(p)).not.toContain('+923001230001');
    expect(outbox.enqueueBatch).not.toHaveBeenCalled();
  });
  it('validates audience fields', async () => {
    const { svc } = setup();
    await expect(svc.preview(ADMIN, { notice_id: NOTICE, audience: { type: 'class' } })).rejects.toMatchObject({ status: 422 });
  });
});

describe('send', () => {
  it('requires confirm=true', async () => {
    const { svc, outbox } = setup();
    await expect(svc.send(ADMIN, { notice_id: NOTICE, audience: { type: 'all' } })).rejects.toMatchObject({ status: 422 });
    await expect(svc.send(ADMIN, aud({ type: 'all' }, { confirm: false }))).rejects.toMatchObject({ status: 422 });
    expect(outbox.enqueueBatch).not.toHaveBeenCalled();
  });
  it('enqueues only ready recipients, with title/body-only variables, and reports skipped', async () => {
    const { svc, outbox } = setup();
    const r: any = await svc.send(ADMIN, aud({ type: 'all' }));
    const items = outbox.enqueueBatch.mock.calls[0][1];
    expect(items.map((i: any) => i.studentId).sort()).toEqual(['1', '4']);
    expect(items[0]).toMatchObject({ contentId: NOTICE, templateId: 'tpl1', toE164: '+923001230001' });
    for (const it of items) {
      expect(it.payload.components[0].parameters.map((p: any) => p.text)).toEqual(['Holiday', 'School closed Monday']);
      expect(JSON.stringify(it.payload)).not.toMatch(/Ali|Dan|Bina|A-1/);
    }
    expect(outbox.enqueueBatch.mock.calls[0][0]).toBe('notice');
    expect(r).toMatchObject({ id: 'b0', created: 2, skipped_no_number: 2, skipped_inactive: 1 });
    expect(r.skipped_no_number_recipients.map((x: any) => x.student_id).sort()).toEqual(['2', '5']);
    expect(JSON.stringify(r)).not.toContain('+9230012300');
  });
  it('already-sent recipients are flagged and not re-enqueued; double send creates no duplicates', async () => {
    const { svc, outbox, store } = setup();
    await svc.send(ADMIN, aud({ type: 'section', section_id: S5A }));
    expect(store).toHaveLength(1);
    const p = await svc.preview(ADMIN, { notice_id: NOTICE, audience: { type: 'section', section_id: S5A } });
    expect(byStatus(p).Ali).toBe('already_sent');
    expect(p).toMatchObject({ already_sent: 1, recipient_count: 0 });
    const again: any = await svc.send(ADMIN, aud({ type: 'section', section_id: S5A }));
    expect(store).toHaveLength(1);
    expect(outbox.enqueueBatch).toHaveBeenCalledTimes(1); // no empty second batch
    expect(again).toMatchObject({ id: 'b0', created: 0, resent: 0 });
  });
  it('a new recipient added later is sent, earlier ones are not repeated', async () => {
    const { svc, store } = setup();
    await svc.send(ADMIN, aud({ type: 'student', student_id: '1' }));
    await svc.send(ADMIN, aud({ type: 'class', class_id: C5 }));
    expect(store.map((r) => r.student_id).sort()).toEqual(['1']); // Bina/Eve no number, Cara inactive
    await svc.send(ADMIN, aud({ type: 'all' }));
    expect(store.map((r) => r.student_id).sort()).toEqual(['1', '4']);
  });
});

describe('sibling de-duplication by phone number', () => {
  const shared = (id: string, name: string, cls: string, sec: string, phone = '+923001230001') => ({
    class_id: cls, section_id: sec, student: stu(id, name, { guardians: [{ id: `g-${id}`, name: 'Parent', whatsapp_e164: phone, is_primary: true }] }),
  });
  const sibs = () => [shared('9', 'Zed', C6, S6A), shared('1', 'Ali', C5, S5A)];

  it('two siblings sharing a number get one message; the other is duplicate_number', async () => {
    const { svc, outbox, store } = setup({ students: sibs() });
    const p = await svc.preview(ADMIN, { notice_id: NOTICE, audience: { type: 'all' } });
    expect(byStatus(p)).toEqual({ Ali: 'ready', Zed: 'duplicate_number' });
    expect(p).toMatchObject({ recipient_count: 1, duplicate_number: 1 });
    const r: any = await svc.send(ADMIN, aud({ type: 'all' }));
    expect(outbox.enqueueBatch.mock.calls[0][1].map((i: any) => i.studentId)).toEqual(['1']);
    expect(store).toHaveLength(1);
    expect(r.skipped_duplicate_number).toBe(1);
  });
  it('same number matches after normalisation', async () => {
    const { svc } = setup({ students: [shared('9', 'Zed', C6, S6A, '0300 1230001'), shared('1', 'Ali', C5, S5A)] });
    const p = await svc.preview(ADMIN, { notice_id: NOTICE, audience: { type: 'all' } });
    expect(byStatus(p)).toEqual({ Ali: 'ready', Zed: 'duplicate_number' });
  });
  it('siblings with different parent numbers get two messages', async () => {
    const { svc, store } = setup({ students: [shared('9', 'Zed', C6, S6A, '+923001230009'), shared('1', 'Ali', C5, S5A)] });
    await svc.send(ADMIN, aud({ type: 'all' }));
    expect(store).toHaveLength(2);
  });
  it('sending again for the other sibling class sends nothing', async () => {
    const { svc, outbox, store } = setup({ students: sibs() });
    await svc.send(ADMIN, aud({ type: 'class', class_id: C5 }));
    const p = await svc.preview(ADMIN, { notice_id: NOTICE, audience: { type: 'class', class_id: C6 } });
    expect(byStatus(p)).toEqual({ Zed: 'already_sent' });
    await svc.send(ADMIN, aud({ type: 'class', class_id: C6 }));
    expect(store).toHaveLength(1);
    expect(outbox.enqueueBatch).toHaveBeenCalledTimes(1);
  });
  it('individual audience for a second sibling after the first was sent is already_sent', async () => {
    const { svc, store } = setup({ students: sibs() });
    await svc.send(ADMIN, aud({ type: 'student', student_id: '1' }));
    const p = await svc.preview(ADMIN, { notice_id: NOTICE, audience: { type: 'student', student_id: '9' } });
    expect(byStatus(p)).toEqual({ Zed: 'already_sent' });
    await svc.send(ADMIN, aud({ type: 'student', student_id: '9' }));
    expect(store).toHaveLength(1);
  });
  it('nothing resolvable is a 422', async () => {
    const { svc } = setup();
    await expect(svc.send(ADMIN, aud({ type: 'student', student_id: '5' }))).rejects.toMatchObject({ status: 422 });
  });
  it('resend=true uses the outbox resend path and is audited', async () => {
    const { svc, outbox, store, audit } = setup();
    await svc.send(ADMIN, aud({ type: 'student', student_id: '1' }));
    store[0].status = 'sent';
    const r: any = await svc.send(ADMIN, aud({ type: 'student', student_id: '1' }, { resend: true }));
    expect(outbox.resend).toHaveBeenCalledWith(store[0].id, ADMIN);
    expect(outbox.enqueueBatch).toHaveBeenCalledTimes(1);
    expect(r).toMatchObject({ resent: 1, created: 0, id: 'b0' });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'notice.resend', entityId: NOTICE }));
  });
  it('resend skips rows still pending/queued', async () => {
    const { svc, outbox } = setup();
    await svc.send(ADMIN, aud({ type: 'student', student_id: '1' })); // status queued
    const r: any = await svc.send(ADMIN, aud({ type: 'student', student_id: '1' }, { resend: true }));
    expect(outbox.resend).not.toHaveBeenCalled();
    expect(r.resend_in_progress).toBe(1);
  });
  it('audit payloads contain only masked phone numbers', async () => {
    const { svc, audit } = setup({ students: [
      { class_id: C5, section_id: S5A, student: stu('2', 'Bina', { guardians: [{ id: 'g-2', name: 'x', whatsapp_e164: '+923009876543x', is_primary: true }] }) },
      { class_id: C5, section_id: S5A, student: stu('1', 'Ali') }] });
    await svc.send(ADMIN, aud({ type: 'all' }));
    const dump = JSON.stringify((audit.record as jest.Mock).mock.calls);
    expect(dump).not.toContain('923009876543');
    expect(dump).not.toContain('+923001230001');
    expect(dump).toContain('6543'); // last four digits only
  });
  it('falls back to an approved notice template and rejects a notice whose template is no longer approved', async () => {
    const { svc, outbox } = setup();
    await svc.send(ADMIN, aud({ type: 'student', student_id: '1' }));
    expect(outbox.enqueueBatch.mock.calls[0][1][0].templateId).toBe('tpl1');
    const bad = setup({ notice: { id: NOTICE, title: 't', body: 'b', template_id: 'tpl-pend' } });
    await expect(bad.svc.send(ADMIN, aud({ type: 'student', student_id: '1' }))).rejects.toMatchObject({ status: 422 });
    expect(bad.outbox.enqueueBatch).not.toHaveBeenCalled();
  });
});

describe('client cannot inject recipients', () => {
  it('DTO validation rejects recipient/phone/guardian fields', async () => {
    const pipe = createValidationPipe();
    const body = { notice_id: '11111111-1111-4111-8111-111111111111', audience: { type: 'all' }, confirm: true, recipients: [{ student_id: 'x' }], to_e164: '+1555' };
    await expect(pipe.transform(body, { type: 'body', metatype: NoticeSendDto })).rejects.toMatchObject({ status: 422 });
    const nested = { notice_id: '11111111-1111-4111-8111-111111111111', audience: { type: 'all', guardian_ids: ['g'] }, confirm: true };
    await expect(pipe.transform(nested, { type: 'body', metatype: NoticeSendDto })).rejects.toMatchObject({ status: 422 });
  });
  it('service ignores injected recipient lists entirely', async () => {
    const { svc, outbox } = setup();
    const evil: any = { ...aud({ type: 'student', student_id: '1' }), recipients: [{ student_id: '4', guardian_id: 'g-4', to_e164: '+10000000000' }], guardian_ids: ['g-4'] };
    await svc.send(ADMIN, evil);
    const items = outbox.enqueueBatch.mock.calls[0][1];
    expect(items.map((i: any) => i.studentId)).toEqual(['1']);
    expect(items[0].toE164).toBe('+923001230001');
  });
});

describe('teacher permissions', () => {
  it('without can_send_notices: 403 everywhere', async () => {
    const { svc, outbox } = setup({ assignments: [] });
    await expect(svc.preview(TEACHER, { notice_id: NOTICE, audience: { type: 'section', section_id: S5A } })).rejects.toMatchObject({ status: 403 });
    await expect(svc.send(TEACHER, aud({ type: 'section', section_id: S5A }))).rejects.toMatchObject({ status: 403 });
    await expect(svc.create(TEACHER, { title: 't', body: 'b' })).rejects.toMatchObject({ status: 403 });
    await expect(svc.list(TEACHER, {})).rejects.toMatchObject({ status: 403 });
    expect(outbox.enqueueBatch).not.toHaveBeenCalled();
  });
  it('the permission lookup requires can_send_notices on the assignment', async () => {
    const { svc, prisma } = setup({ assignments: [{ class_id: C5, section_id: S5A }] });
    await svc.preview(TEACHER, { notice_id: NOTICE, audience: { type: 'section', section_id: S5A } });
    expect(prisma.teacherAssignment.findMany.mock.calls[0][0].where).toMatchObject({ can_send_notices: true, teacher: { user_id: TEACHER.id } });
  });
  it('can send to own section and student; own whole class only when all sections assigned', async () => {
    const { svc, outbox } = setup({ assignments: teacherAll });
    await svc.send(TEACHER, aud({ type: 'section', section_id: S5A }));
    await svc.send(TEACHER, aud({ type: 'student', student_id: '1' }));
    await expect(svc.preview(TEACHER, { notice_id: NOTICE, audience: { type: 'class', class_id: C5 } })).resolves.toBeDefined();
    expect(outbox.enqueueBatch).toHaveBeenCalledTimes(1);
    const partial = setup({ assignments: [{ class_id: C5, section_id: S5A }] });
    await expect(partial.svc.preview(TEACHER, { notice_id: NOTICE, audience: { type: 'class', class_id: C5 } })).rejects.toMatchObject({ status: 403 });
  });
  it('cannot target all-school or another class/section/student', async () => {
    const { svc, outbox } = setup({ assignments: teacherAll });
    for (const a of [{ type: 'all' }, { type: 'class', class_id: C6 }, { type: 'section', section_id: S6A }, { type: 'student', student_id: '4' }, { type: 'student', student_id: 'nope' }] as any[]) {
      await expect(svc.send(TEACHER, aud(a))).rejects.toMatchObject({ status: 403 });
      await expect(svc.preview(TEACHER, { notice_id: NOTICE, audience: a })).rejects.toMatchObject({ status: 403 });
    }
    expect(outbox.enqueueBatch).not.toHaveBeenCalled();
  });
  it('teacher cannot resend a notice sent by someone else', async () => {
    const { svc, outbox, store, prisma } = setup({ assignments: teacherAll });
    await svc.send(ADMIN, aud({ type: 'student', student_id: '1' }));
    store[0].status = 'sent';
    prisma.messageBatch.findMany.mockResolvedValue([{ id: 'b0', created_by: ADMIN.id }]);
    await expect(svc.send(TEACHER, aud({ type: 'student', student_id: '1' }, { resend: true }))).rejects.toMatchObject({ status: 403 });
    expect(outbox.resend).not.toHaveBeenCalled();
  });
});

describe('notices create/list/history', () => {
  it('rejects unapproved, wrong-purpose and unknown templates; accepts approved notice template', async () => {
    const { svc, prisma } = setup();
    await expect(svc.create(ADMIN, { title: 't', body: 'b', template_id: 'tpl-pend' })).rejects.toMatchObject({ status: 422 });
    await expect(svc.create(ADMIN, { title: 't', body: 'b', template_id: 'tpl-res' })).rejects.toMatchObject({ status: 422 });
    await expect(svc.create(ADMIN, { title: 't', body: 'b', template_id: 'zzz' })).rejects.toMatchObject({ status: 422 });
    expect(prisma.notice.create).not.toHaveBeenCalled();
    const n = await svc.create(ADMIN, { title: ' Holiday ', body: 'b', template_id: 'tpl1' });
    expect(n).toMatchObject({ title: 'Holiday', template_id: 'tpl1', created_by: ADMIN.id });
    await svc.create(ADMIN, { title: 't', body: 'b' });
  });
  it('history: per-status counts, sender, audience, pagination; teachers see only their own', async () => {
    const { svc, prisma } = setup();
    prisma.messageBatch.findMany.mockResolvedValue([{ id: 'b1', created_by: 'u1', created_at: new Date(), audience: { type: 'all', notice_id: NOTICE }, creator: { id: 'u1', name: 'Sara' } }]);
    prisma.messageBatch.count.mockResolvedValue(41);
    prisma.notice.findMany.mockResolvedValue([{ id: NOTICE, title: 'Holiday', body: 'b', created_by: 'u1', created_at: new Date() }]);
    prisma.messageOutbox.groupBy.mockResolvedValue([{ batch_id: 'b1', status: 'sent', _count: { _all: 3 } }, { batch_id: 'b1', status: 'failed', _count: { _all: 1 } }]);
    const h = await svc.history(ADMIN, { page: 2, page_size: 10 });
    expect(h.meta).toEqual({ page: 2, page_size: 10, total: 41 });
    expect(h.data[0]).toMatchObject({ batch_id: 'b1', sent_by: { name: 'Sara' }, audience: { type: 'all' }, notice: { title: 'Holiday' }, counts: { total: 4, sent: 3, failed: 1, pending: 0 } });
    expect(prisma.messageBatch.findMany.mock.calls[0][0]).toMatchObject({ skip: 10, take: 10, where: { kind: 'notice' } });
    expect(prisma.messageBatch.findMany.mock.calls[0][0].where.created_by).toBeUndefined();
    await svc.history(TEACHER, {});
    expect(prisma.messageBatch.findMany.mock.calls[1][0].where).toEqual({ kind: 'notice', created_by: TEACHER.id });
  });
});
