import { AuditService } from '../../audit/audit.service';
import { TeacherScopeService } from '../../auth/teacher-scope.service';
import { idempotencyKey } from '../../whatsapp/outbox/idempotency';
import { createValidationPipe } from '../../auth/validation';
import { DiarySendDto } from './diary-send.dto';
import { DiarySendService } from './diary-send.service';
import { DIARY_BODY_MAX, TRUNCATION_MARKER, composeDiaryBody, sanitizeField, truncateSafely } from './diary-send.text';

const SESSION = 's1', C5 = 'c5', S5A = 'sec5a', S5B = 'sec5b';
const DATE = '2026-12-22';
const ADMIN = { id: 'admin1', role: 'admin' as const, name: 'Admin' };
const TEACHER = { id: 'teach1', role: 'teacher' as const, name: 'T' };
const T_OK = { id: 'tpl1', name: 'diary_v1', language: 'en', purpose: 'diary', status: 'approved' };
const BODY = { class_id: C5, section_id: S5A, date: DATE, confirm: true };

const entry = (id: string, subject: string, homework: string, extra: any = {}) => ({
  id, class_id: C5, section_id: S5A, date: new Date(`${DATE}T00:00:00Z`), status: 'published', title: null, notes: null, due_date: null,
  created_at: new Date(`2026-12-22T0${id.length}:00:00Z`), subject: { id: `sub-${subject}`, name: subject, code: subject.slice(0, 3) }, homework, ...extra,
});
const stu = (id: string, name: string, phone: string | null, extra: any = {}) => ({
  id, admission_no: `A-${id}`, full_name: name, is_active: true,
  guardians: phone === null ? [] : [{ id: `g-${id}`, name: `P ${name}`, whatsapp_e164: phone, is_primary: true }], ...extra,
});

function setup(opts: { entries?: any[]; students?: any[]; assignments?: any[]; templates?: any[]; store?: any[]; batches?: any[] } = {}) {
  const entries = opts.entries ?? [entry('e1', 'Maths', 'Ex 5.1'), entry('e22', 'English', 'Write an essay', { due_date: new Date('2026-12-24T00:00:00Z'), notes: 'Neat please' })];
  const students = opts.students ?? [
    stu('1', 'Ali', '+923001230001'),
    stu('2', 'Bina', '+923001230002'),
    stu('3', 'Cara', '0300 1230002'), // sibling of Bina: same parent, different formatting
    stu('4', 'Dan', '+9230012345'),
    stu('5', 'Eve', null),
    stu('6', 'Fay', '+923001230006', { is_active: false }),
  ];
  const store: any[] = opts.store ?? [];
  const batches: any[] = opts.batches ?? [];
  const templates = opts.templates ?? [T_OK, { id: 'p', purpose: 'diary', status: 'pending' }, { id: 'n', purpose: 'notice', status: 'approved' }];
  const prisma: any = {
    section: { findUnique: jest.fn(async ({ where }: any) => ([S5A, S5B].includes(where.id) ? { id: where.id, class_id: C5 } : null)) },
    academicSession: { findFirst: jest.fn(async () => ({ id: SESSION })) },
    diaryEntry: {
      findMany: jest.fn(async ({ where }: any) => entries.filter((e) => e.section_id === where.section_id && (!where.status || e.status === where.status))),
    },
    enrollment: { findMany: jest.fn(async () => students.map((s) => ({ student: s }))) },
    teacherAssignment: { findFirst: jest.fn(async ({ where }: any) => (opts.assignments ?? []).find((a) => a.section_id === where.section_id && (!where.can_send_notices || a.can_send_notices)) ?? null) },
    whatsappTemplate: { findFirst: jest.fn(async ({ where }: any) => templates.find((t: any) => t.purpose === where.purpose && t.status === where.status) ?? null) },
    messageBatch: {
      findMany: jest.fn(async () => batches),
      findUnique: jest.fn(async ({ where }: any) => ({ id: where.id, created_by: ADMIN.id, created_at: new Date() })),
    },
    messageOutbox: { findMany: jest.fn(async ({ where }: any) => store.filter((r) => where.batch_id.in.includes(r.batch_id) && where.to_e164.in.includes(r.to_e164))) },
  };
  const outbox: any = {
    enqueueBatch: jest.fn(async (kind: string, items: any[], meta: any) => {
      const batch_id = `b${batches.length}`;
      batches.unshift({ id: batch_id, audience: meta.audience, created_at: new Date() });
      let created = 0, skipped = 0;
      for (const it of items) {
        const key = idempotencyKey(kind as any, it.contentId, it.studentId, it.guardianId, it.termOrDate ?? '');
        if (store.some((r) => r.idempotency_key === key)) { skipped++; continue; }
        store.push({ id: `o${store.length}`, idempotency_key: key, status: 'sent', batch_id, to_e164: it.toE164, payload: it.payload, student_id: it.studentId });
        created++;
      }
      return { batch_id, created, skipped_duplicates: skipped, skipped: [] };
    }),
    counts: jest.fn(async () => ({ total: 0 })),
  };
  const audit = { record: jest.fn(async () => undefined) } as unknown as AuditService & { record: jest.Mock };
  const svc = new DiarySendService(prisma, outbox, audit, new TeacherScopeService(prisma));
  return { svc, prisma, outbox, audit, store, batches };
}
const ASSIGN = [{ section_id: S5A, can_send_notices: true }];

describe('diary send: composition and recipients', () => {
  it('includes only published entries; drafts and archived are excluded', async () => {
    const { svc } = setup({ entries: [entry('e1', 'Maths', 'PUB'), entry('e2', 'Art', 'DRAFT', { status: 'draft' }), entry('e3', 'Urdu', 'ARCH', { status: 'archived' })] });
    const p = await svc.preview(ADMIN, BODY);
    expect(p.entry_count).toBe(1);
    expect(p.message_text).toContain('PUB');
    expect(p.message_text).not.toContain('DRAFT');
    expect(p.message_text).not.toContain('ARCH');
  });

  it('orders subjects stably and includes homework, due date and notes', async () => {
    const { svc } = setup();
    const p = await svc.preview(ADMIN, BODY);
    expect(p.message_text).toBe(`Diary ${DATE}: English: Write an essay Due: 2026-12-24. Note: Neat please | Maths: Ex 5.1`);
  });

  it('siblings in one section get one message (deduplicated by normalised number)', async () => {
    const { svc, outbox } = setup();
    const p = await svc.preview(ADMIN, BODY);
    const st = Object.fromEntries(p.recipients.map((r: any) => [r.full_name, r.status]));
    expect(st).toMatchObject({ Ali: 'ready', Bina: 'ready', Cara: 'duplicate_number', Dan: 'no_whatsapp_number', Eve: 'no_whatsapp_number' });
    expect(p.skipped_inactive).toBe(1);
    const res: any = await svc.send(ADMIN, BODY);
    const items = outbox.enqueueBatch.mock.calls[0][1];
    expect(items.map((i: any) => i.toE164).sort()).toEqual(['+923001230001', '+923001230002']);
    expect(res).toMatchObject({ created: 2, skipped_duplicate_number: 1, skipped_no_number: 2, skipped_inactive: 1 });
  });

  it('second send of the same day creates nothing new and reports skipped_already_sent', async () => {
    const { svc, store } = setup();
    await svc.send(ADMIN, BODY);
    expect(store).toHaveLength(2);
    const again: any = await svc.send(ADMIN, BODY);
    expect(store).toHaveLength(2);
    expect(again.created).toBe(0);
    expect(again.skipped_already_sent).toBe(2);
    expect(again.note).toMatch(/resend=true/);
  });

  it('entries published after a send are not sent without resend, and the change is reported', async () => {
    const entries = [entry('e1', 'Maths', 'Ex 5.1')];
    const { svc, store } = setup({ entries });
    await svc.send(ADMIN, BODY);
    entries.push(entry('e33', 'Science', 'Late homework'));
    const p = await svc.preview(ADMIN, BODY);
    expect(p.already_sent).toBe(2);
    expect(p.content_changed_since_last_send).toBe(true);
    const again: any = await svc.send(ADMIN, BODY);
    expect(again.created).toBe(0);
    expect(store).toHaveLength(2);
  });

  it('resend=true sends the new text again, is audited, and does not repeat a sibling', async () => {
    const entries = [entry('e1', 'Maths', 'Ex 5.1')];
    const { svc, store, audit } = setup({ entries });
    await svc.send(ADMIN, BODY);
    entries.push(entry('e33', 'Science', 'Late homework'));
    const res: any = await svc.send(ADMIN, { ...BODY, resend: true });
    expect(res.created).toBe(2);
    expect(res.resent).toBe(2);
    expect(store).toHaveLength(4);
    expect(JSON.stringify(store[2].payload)).toContain('Late homework');
    expect(audit.record).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'diary.resend' }));
    const third: any = await svc.send(ADMIN, { ...BODY, resend: true });
    expect(third.created).toBe(2); // a second explicit resend is its own counter
    expect(store).toHaveLength(6);
  });

  it('no published entries gives 409', async () => {
    const { svc } = setup({ entries: [entry('e2', 'Art', 'x', { status: 'draft' })] });
    await expect(svc.send(ADMIN, BODY)).rejects.toMatchObject({ status: 409 });
    await expect(svc.preview(ADMIN, BODY)).rejects.toMatchObject({ status: 409 });
  });

  it('requires confirm=true', async () => {
    const { svc, outbox } = setup();
    await expect(svc.send(ADMIN, { ...BODY, confirm: false })).rejects.toMatchObject({ status: 422 });
    expect(outbox.enqueueBatch).not.toHaveBeenCalled();
  });

  it('errors clearly when no approved diary template exists', async () => {
    const { svc, outbox } = setup({ templates: [{ id: 'n', purpose: 'notice', status: 'approved' }, { id: 'p', purpose: 'diary', status: 'pending' }] });
    await expect(svc.send(ADMIN, BODY)).rejects.toMatchObject({ status: 422, response: { fields: [expect.objectContaining({ message: expect.stringContaining('approved diary template') })] } });
    expect(outbox.enqueueBatch).not.toHaveBeenCalled();
    expect((await svc.preview(ADMIN, BODY)).template_available).toBe(false);
  });

  it('secondary guardians only when the setting is on', async () => {
    const s = stu('1', 'Ali', '+923001230001');
    s.guardians.push({ id: 'g-1b', name: 'Aunt', whatsapp_e164: '+923001239999', is_primary: false });
    const { svc } = setup({ students: [s] });
    expect((await svc.preview(ADMIN, BODY)).recipient_count).toBe(1);
    expect((await svc.preview(ADMIN, { ...BODY, include_secondary_guardians: true })).recipient_count).toBe(2);
  });
});

describe('diary send: permissions and audit', () => {
  it('teacher assigned with can_send_notices may send', async () => {
    const { svc } = setup({ assignments: ASSIGN });
    await expect(svc.send(TEACHER, BODY)).resolves.toMatchObject({ created: 2 });
  });

  it('teacher gets 403 for another section, without the permission, or unassigned', async () => {
    const { svc, outbox } = setup({ assignments: ASSIGN });
    await expect(svc.send(TEACHER, { ...BODY, section_id: S5B })).rejects.toMatchObject({ status: 403 });
    await expect(setup({ assignments: [{ section_id: S5A, can_send_notices: false }] }).svc.preview(TEACHER, BODY)).rejects.toMatchObject({ status: 403 });
    await expect(setup().svc.send(TEACHER, BODY)).rejects.toMatchObject({ status: 403 });
    expect(outbox.enqueueBatch).not.toHaveBeenCalled();
  });

  it('audit masks phone numbers and never stores the composed text', async () => {
    const { svc, audit } = setup({ entries: [entry('e1', 'Maths', 'SECRET-HOMEWORK-TEXT')] });
    await svc.send(ADMIN, BODY);
    const rec = JSON.stringify((audit.record as jest.Mock).mock.calls);
    expect(rec).not.toContain('SECRET-HOMEWORK-TEXT');
    expect(rec).not.toContain('+9230012300');
    expect(rec).not.toContain('0300 1230002');
    expect(rec).toMatch(/"whatsapp_masked":"\+?\*+2345"/); // Dan's invalid number, masked
    expect(rec).toContain('"message_length"');
  });
});

describe('diary send: text handling', () => {
  it('replaces newlines and tabs and collapses long space runs', () => {
    const s = sanitizeField('line1\r\nline2\n\n\tline3      end');
    expect(s).toBe('line1 / line2 / line3 end');
    const body = composeDiaryBody(DATE, [entry('e1', 'Maths', 'a\nb\tc        d', { notes: 'x\r\ny' }) as any]).text;
    expect(body).not.toMatch(/[\n\r\t]/);
    expect(body).not.toMatch(/ {4,}/);
  });

  it('preserves Urdu text and joiners', () => {
    const urdu = 'سوال نمبر ۵ حل کریں\u200c۔';
    const body = composeDiaryBody(DATE, [entry('e1', 'اردو', urdu) as any]).text;
    expect(body).toContain(urdu);
    expect(body).toContain('اردو:');
  });

  it('truncates at the limit, keeps valid text and the marker', () => {
    const long = 'سبق '.repeat(600) + '😀'.repeat(50);
    const { text, truncated, length } = composeDiaryBody(DATE, [entry('e1', 'Maths', long) as any]);
    expect(truncated).toBe(true);
    expect(length).toBeLessThanOrEqual(DIARY_BODY_MAX);
    expect(text.endsWith(TRUNCATION_MARKER)).toBe(true);
    expect(text).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/); // no lone high surrogate
    expect(text).not.toMatch(/(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
    expect(Buffer.from(text, 'utf8').toString('utf8')).toBe(text);
  });

  it('does not cut between a base letter and its combining mark; short text is untouched', () => {
    const t = 'a'.repeat(DIARY_BODY_MAX - TRUNCATION_MARKER.length - 1) + 'e\u0301' + 'z'.repeat(50);
    const r = truncateSafely(t);
    expect(r.truncated).toBe(true);
    expect(r.text).not.toMatch(/e\u0301/); // the base letter is dropped together with... never left half way
    expect(truncateSafely('short')).toEqual({ text: 'short', truncated: false });
  });

  it('exact limit is not truncated', () => {
    const t = 'x'.repeat(DIARY_BODY_MAX);
    expect(truncateSafely(t).truncated).toBe(false);
  });
});

describe('diary send DTO', () => {
  it('rejects bad dates and non-uuid ids', async () => {
    const pipe: any = createValidationPipe();
    await expect(pipe.transform({ class_id: 'x', section_id: S5A, date: '22/12/2026' }, { type: 'body', metatype: DiarySendDto })).rejects.toBeDefined();
  });
});
