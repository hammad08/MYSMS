import { forbidden } from '../../auth/errors';
import { createValidationPipe } from '../../auth/validation';
import { idempotencyKey } from '../../whatsapp/outbox/idempotency';
import { ReportSendDto } from './reports-send.dto';
import { ReportsSendService } from './reports-send.service';

const SESSION = 's1', CLASS = 'c5', SEC = 'sec5a', SEC_B = 'sec5b', TERM = 't1', SCALE = 'scale1';
const ADMIN = { id: 'admin1', role: 'admin' as const, name: 'Admin' };
const TEACHER = { id: 'teach1', role: 'teacher' as const, name: 'T' };
const TPL = { id: 'tpl-res', name: 'result_v1', language: 'en', purpose: 'result', status: 'approved' };

interface Stu { id: string; name: string; obtained: number; phone?: string | null; active?: boolean; missing?: string[]; secondary?: string }
const phoneOf = (i: number) => `+92300${String(1000000 + i).padStart(7, '0')}`;

function world(studs: Stu[], opts: { assignments?: any[]; templates?: any[] } = {}) {
  const marks = new Map(studs.map((s) => [s.id, s.obtained]));
  const store: any[] = [];
  const snaps: any[] = [];
  const batches = new Map<string, any>();
  const templates = opts.templates ?? [TPL, { id: 'tpl-n', purpose: 'notice', status: 'approved' }, { id: 'tpl-p', purpose: 'result', status: 'pending' }];

  const enrollments = studs.map((s) => ({
    student: {
      id: s.id, admission_no: `A-${s.id}`, full_name: s.name, is_active: s.active !== false,
      guardians: [
        ...(s.phone === null ? [] : [{ id: `g-${s.id}`, name: `Parent of ${s.name}`, whatsapp_e164: s.phone ?? phoneOf(Number(s.id.replace(/\D/g, '')) || 0), is_primary: true }]),
        ...(s.secondary ? [{ id: `g2-${s.id}`, name: 'Aunt', whatsapp_e164: s.secondary, is_primary: false }] : []),
      ],
    },
  }));

  const prisma: any = {
    term: { findUnique: jest.fn(async ({ where }: any) => (where.id === TERM ? { id: TERM, session_id: SESSION, number: 1, name: 'Term 1' } : null)) },
    section: { findUnique: jest.fn(async ({ where }: any) => ({ [SEC]: { id: SEC, class_id: CLASS }, [SEC_B]: { id: SEC_B, class_id: CLASS } } as any)[where.id] ?? null) },
    enrollment: { findMany: jest.fn(async ({ where }: any) => (where.section_id === SEC ? enrollments.filter((e) => e.student.is_active) : [])) },
    whatsappTemplate: {
      findUnique: jest.fn(async ({ where }: any) => templates.find((t: any) => t.id === where.id) ?? null),
      findFirst: jest.fn(async () => templates.find((t: any) => t.purpose === 'result' && t.status === 'approved') ?? null),
    },
    resultSnapshot: {
      findFirst: jest.fn(async ({ where }: any) => snaps.filter((x) => x.student_id === where.student_id && x.term_id === where.term_id).sort((a, b) => b.version - a.version)[0] ?? null),
      create: jest.fn(async ({ data }: any) => {
        if (snaps.some((x) => x.student_id === data.student_id && x.term_id === data.term_id && x.version === data.version)) throw Object.assign(new Error('dup'), { code: 'P2002' });
        const row = { id: `snap${snaps.length + 1}`, ...JSON.parse(JSON.stringify(data)) };
        snaps.push(row);
        return row;
      }),
    },
    messageOutbox: {
      findMany: jest.fn(async ({ where }: any) => store.filter((r) => where.student_id.in.includes(r.student_id))),
      updateMany: jest.fn(async ({ where, data }: any) => {
        const r = store.find((x) => x.id === where.id && where.status.in.includes(x.status));
        if (r) Object.assign(r, data);
        return { count: r ? 1 : 0 };
      }),
    },
    messageBatch: { findMany: jest.fn(async ({ where }: any) => where.id.in.map((id: string) => batches.get(id))), findUnique: jest.fn(async ({ where }: any) => batches.get(where.id) ?? null) },
  };

  const results: any = {
    classResult: jest.fn(async () => ({
      rows: studs.filter((s) => s.active !== false).map((s) => ({ student: { id: s.id }, is_complete: !s.missing?.length, missing_subjects: (s.missing ?? []).map((n) => ({ subject_id: `sub-${n}`, subject_name: n })) })),
    })),
    buildSnapshotForStudent: jest.fn(async (studentId: string, termId: string) => {
      const s = studs.find((x) => x.id === studentId)!;
      if (s.missing?.length) throw new Error('Cannot build a snapshot for an incomplete result');
      const got = marks.get(studentId)!;
      return {
        student_id: studentId, session_id: SESSION, term_id: termId, grading_scale_id: SCALE,
        payload: {
          schema_version: 1, generated_at: new Date().toISOString(),
          student: { id: studentId, admission_no: `A-${studentId}`, full_name: s.name },
          term: { id: termId, number: 1, name: 'Term 1' },
          subjects: [{ subject_id: 'm', subject_name: 'Maths', obtained_marks: String(got), max_marks: '500' }],
          total_obtained: String(got), total_max: '500', percentage: (got / 5).toFixed(2), grade: 'A', is_pass: true,
        },
      };
    }),
  };

  const outbox: any = {
    enqueueBatch: jest.fn(async (kind: string, items: any[], meta: any) => {
      const batch_id = `b${batches.size + 1}`;
      batches.set(batch_id, { id: batch_id, kind, created_by: meta.createdBy, created_at: new Date(), audience: meta.audience });
      let created = 0, skipped = 0;
      for (const it of items) {
        const key = idempotencyKey(kind as any, it.contentId, it.studentId, it.guardianId, it.termOrDate ?? '');
        if (store.some((r) => r.idempotency_key === key)) { skipped++; continue; }
        store.push({ id: `o${store.length + 1}`, batch_id, student_id: it.studentId, guardian_id: it.guardianId, to_e164: it.toE164, template_id: it.templateId, payload: it.payload, idempotency_key: key, status: 'queued' });
        created++;
      }
      return { batch_id, created, skipped_duplicates: skipped, skipped: [] };
    }),
    resend: jest.fn(async (id: string) => {
      const row = store.find((r) => r.id === id)!;
      if (row.status === 'queued' || row.status === 'pending') throw new Error('still waiting');
      const n = (row.payload._resend?.n ?? 0) + 1;
      const copy = { ...row, id: `o${store.length + 1}`, idempotency_key: `${row.idempotency_key}|r${n}`, status: 'queued', payload: { ...row.payload, _resend: { n, of: row.id } } };
      store.push(copy);
      return copy;
    }),
    counts: jest.fn(async () => ({ total: store.length })),
  };
  const scope: any = {
    assertAccess: jest.fn(async (user: any, t: any) => {
      if (user.role === 'admin') return;
      const ok = (opts.assignments ?? []).some((a) => a.class_id === t.classId && a.section_id === t.sectionId && (!t.permission || a[t.permission]));
      if (user.role !== 'teacher' || !ok) throw forbidden('You are not assigned to this class/section/subject');
    }),
  };
  const audit: any = { record: jest.fn(async () => undefined) };
  const svc = new ReportsSendService(prisma, outbox, audit, results, scope);
  return { svc, prisma, outbox, audit, store, snaps, marks, results, batches };
}

const req = (extra: any = {}) => ({ class_id: CLASS, section_id: SEC, term_id: TERM, ...extra });
const send = (extra: any = {}) => req({ confirm: true, ...extra });
const basic = (): Stu[] => [
  { id: '1', name: 'Alia', obtained: 410 },
  { id: '2', name: 'Bilal', obtained: 320, missing: ['Science', 'Urdu'] },
  { id: '3', name: 'Cyrus', obtained: 300, phone: null },
  { id: '4', name: 'Dania', obtained: 450 },
  { id: '5', name: 'Gone', obtained: 100, active: false },
];
const status = (p: any) => Object.fromEntries(p.students.map((s: any) => [s.student.full_name, s.status]));

describe('preview', () => {
  it('one row per active enrolled student with the four statuses and counts', async () => {
    const w = world(basic());
    await w.svc.send(ADMIN, send({ student_ids: ['4'] })); // Dania already sent
    w.store[0].status = 'delivered';
    const p = await w.svc.preview(ADMIN, req());
    expect(status(p)).toEqual({ Alia: 'ready', Bilal: 'incomplete', Cyrus: 'no_whatsapp_number', Dania: 'already_sent' });
    expect(p.counts).toMatchObject({ total: 4, ready: 1, incomplete: 1, no_whatsapp_number: 1, already_sent: 1 });
    const bilal = p.students.find((s: any) => s.student.full_name === 'Bilal')!;
    expect(bilal.missing_subjects!.map((m: any) => m.subject_name)).toEqual(['Science', 'Urdu']);
    const dania = p.students.find((s: any) => s.student.full_name === 'Dania')!;
    expect(dania.last_status).toBe('delivered');
  });
  it('is read only, never returns a full number or any marks', async () => {
    const w = world(basic());
    const p = await w.svc.preview(ADMIN, req());
    expect(w.outbox.enqueueBatch).not.toHaveBeenCalled();
    expect(w.snaps).toHaveLength(0);
    const json = JSON.stringify(p);
    expect(json).not.toContain('+92300');
    expect(json).not.toContain('410');
  });
  it('session is taken from the term; a mismatching session_id is rejected', async () => {
    const w = world(basic());
    await expect(w.svc.preview(ADMIN, req({ session_id: 'other' }))).rejects.toMatchObject({ status: 422 });
    await expect(w.svc.preview(ADMIN, req({ session_id: SESSION }))).resolves.toBeDefined();
  });
  it('secondary guardian only when asked', async () => {
    const w = world([{ id: '1', name: 'Alia', obtained: 410, secondary: '+923009999999' }]);
    await w.svc.send(ADMIN, send());
    expect(w.store).toHaveLength(1);
    const w2 = world([{ id: '1', name: 'Alia', obtained: 410, secondary: '+923009999999' }]);
    await w2.svc.send(ADMIN, send({ include_secondary_guardians: true }));
    expect(w2.store.map((r) => r.guardian_id).sort()).toEqual(['g-1', 'g2-1']);
  });
});

describe('send', () => {
  it('bulk: sends ready students only; incomplete are skipped and reported, never snapshotted or enqueued', async () => {
    const w = world(basic());
    const r = await w.svc.send(ADMIN, send());
    expect(w.store.map((x) => x.student_id).sort()).toEqual(['1', '4']);
    expect(w.snaps.map((s) => s.student_id).sort()).toEqual(['1', '4']);
    expect(r).toMatchObject({ kind: 'report', created: 2, skipped_incomplete: 1, skipped_no_number: 1 });
    expect(r.skipped_incomplete_students[0]).toMatchObject({ student_id: '2', missing_subjects: [{ subject_id: 'sub-Science', subject_name: 'Science' }, { subject_id: 'sub-Urdu', subject_name: 'Urdu' }] });
  });
  it('an incomplete student explicitly requested is skipped, not sent; only incomplete requested is a 422', async () => {
    const w = world(basic());
    const r = await w.svc.send(ADMIN, send({ student_ids: ['1', '2'] }));
    expect(w.store.map((x) => x.student_id)).toEqual(['1']);
    expect(r.skipped_incomplete).toBe(1);
    await expect(world(basic()).svc.send(ADMIN, send({ student_ids: ['2'] }))).rejects.toMatchObject({ status: 422 });
  });
  it('requires confirm=true', async () => {
    const w = world(basic());
    await expect(w.svc.send(ADMIN, req())).rejects.toMatchObject({ status: 422 });
    expect(w.store).toHaveLength(0);
  });
  it('individual send creates exactly one message for that student', async () => {
    const w = world(basic());
    await w.svc.send(ADMIN, send({ student_ids: ['4'] }));
    expect(w.store).toHaveLength(1);
    expect(w.store[0]).toMatchObject({ student_id: '4', guardian_id: 'g-4' });
    expect(JSON.stringify(w.store[0].payload)).not.toContain('Alia');
  });
  it('double tap and retry create no duplicate messages or snapshots', async () => {
    const w = world(basic());
    await w.svc.send(ADMIN, send());
    const rows = w.store.length, snaps = w.snaps.length;
    const again = await w.svc.send(ADMIN, send());
    await w.svc.send(ADMIN, send({ student_ids: ['1'] }));
    expect(w.store).toHaveLength(rows);
    expect(w.snaps).toHaveLength(snaps);
    expect(again.created).toBe(0);
    expect(again.already_sent).toBe(2);
    expect(again.id).toBeTruthy();
  });
  it('uses the outbox key with kind report and contentId = term id', async () => {
    const w = world(basic());
    await w.svc.send(ADMIN, send({ student_ids: ['1'] }));
    expect(w.store[0].idempotency_key).toBe(idempotencyKey('report', TERM, '1', 'g-1', TERM));
    expect(w.outbox.enqueueBatch.mock.calls[0][0]).toBe('report');
    expect(w.outbox.enqueueBatch.mock.calls[0][2]).toMatchObject({ termId: TERM, sessionId: SESSION });
  });
  it('writes an immutable snapshot and links it from the message', async () => {
    const w = world(basic());
    await w.svc.send(ADMIN, send({ student_ids: ['1'] }));
    expect(w.snaps).toHaveLength(1);
    expect(w.snaps[0]).toMatchObject({ student_id: '1', term_id: TERM, version: 1, grading_scale_id: SCALE });
    expect(w.store[0].payload).toMatchObject({ snapshot_id: w.snaps[0].id, snapshot_version: 1 });
    expect((w.prisma.resultSnapshot as any).update).toBeUndefined();
  });
  it('client cannot inject recipients, numbers or marks; the server uses its own data', async () => {
    const pipe = createValidationPipe();
    for (const extra of [{ recipients: [{ to: '+10000000000' }] }, { to_e164: '+10000000000' }, { marks: { 1: 500 } }, { guardian_id: 'g-x' }, { whatsapp_e164: '+1' }, { total: '500' }]) {
      await expect(pipe.transform(send(extra), { type: 'body', metatype: ReportSendDto })).rejects.toMatchObject({ status: 422 });
    }
    const w = world(basic());
    await expect(w.svc.send(ADMIN, send({ student_ids: ['999'] }))).rejects.toMatchObject({ status: 422 }); // not in this section
    await w.svc.send(ADMIN, send({ student_ids: ['1'] }));
    expect(w.store[0].to_e164).toBe(phoneOf(1));
    expect(JSON.stringify(w.store[0].payload)).toContain('410 / 500');
  });
  it('a student of another section is rejected even when the id is real', async () => {
    const w = world(basic());
    await expect(w.svc.send(ADMIN, { ...send(), section_id: SEC_B, student_ids: ['1'] })).rejects.toMatchObject({ status: 422 });
  });
});

describe('resend', () => {
  it('requires student_ids', async () => {
    const w = world(basic());
    await expect(w.svc.send(ADMIN, send({ resend: true }))).rejects.toMatchObject({ status: 422 });
  });
  it('without resend=true an already sent result is never sent again, even when marks changed', async () => {
    const w = world(basic());
    await w.svc.send(ADMIN, send({ student_ids: ['1'] }));
    w.store[0].status = 'delivered';
    w.marks.set('1', 480);
    await w.svc.send(ADMIN, send({ student_ids: ['1'] }));
    expect(w.store).toHaveLength(1);
    expect(w.snaps).toHaveLength(1);
  });
  it('resend with changed marks creates snapshot v2 and the new message carries the new marks; v1 is untouched', async () => {
    const w = world(basic());
    await w.svc.send(ADMIN, send({ student_ids: ['1'] }));
    w.store[0].status = 'delivered';
    w.marks.set('1', 480);
    const r = await w.svc.send(ADMIN, send({ student_ids: ['1'], resend: true }));
    expect(r.resent).toBe(1);
    expect(w.outbox.resend).toHaveBeenCalledWith('o1', ADMIN);
    expect(w.snaps.map((s) => s.version)).toEqual([1, 2]);
    expect(w.snaps[0].payload.total_obtained).toBe('410');
    expect(w.snaps[1].payload.total_obtained).toBe('480');
    expect(w.store).toHaveLength(2);
    expect(JSON.stringify(w.store[1].payload)).toContain('480 / 500');
    expect(w.store[1].payload.snapshot_version).toBe(2);
    expect(w.audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'report.resend' }));
  });
  it('resend with unchanged marks reuses the snapshot version', async () => {
    const w = world(basic());
    await w.svc.send(ADMIN, send({ student_ids: ['1'] }));
    w.store[0].status = 'failed';
    await w.svc.send(ADMIN, send({ student_ids: ['1'], resend: true }));
    expect(w.snaps).toHaveLength(1);
    expect(w.store).toHaveLength(2);
  });
  it('a double tapped resend does not send twice while the first resend is still waiting', async () => {
    const w = world(basic());
    await w.svc.send(ADMIN, send({ student_ids: ['1'] }));
    w.store[0].status = 'sent';
    await w.svc.send(ADMIN, send({ student_ids: ['1'], resend: true }));
    const r = await w.svc.send(ADMIN, send({ student_ids: ['1'], resend: true })); // latest row is queued
    expect(w.store).toHaveLength(2);
    expect(r.resent).toBe(0);
    expect(r.resend_in_progress).toBe(1);
  });
});

describe('permissions', () => {
  const A_OK = [{ class_id: CLASS, section_id: SEC, can_send_reports: true }];
  it('teacher without can_send_reports gets 403 on preview and send', async () => {
    const w = world(basic(), { assignments: [{ class_id: CLASS, section_id: SEC, can_send_reports: false }] });
    await expect(w.svc.preview(TEACHER, req())).rejects.toMatchObject({ status: 403 });
    await expect(w.svc.send(TEACHER, send())).rejects.toMatchObject({ status: 403 });
    expect(w.store).toHaveLength(0);
  });
  it('teacher assigned to another section gets 403, never a silently narrowed list', async () => {
    const w = world(basic(), { assignments: [{ class_id: CLASS, section_id: SEC_B, can_send_reports: true }] });
    await expect(w.svc.send(TEACHER, send())).rejects.toMatchObject({ status: 403 });
    await expect(w.svc.preview(TEACHER, req())).rejects.toMatchObject({ status: 403 });
  });
  it('teacher with permission on the section can preview and send', async () => {
    const w = world(basic(), { assignments: A_OK });
    await expect(w.svc.preview(TEACHER, req())).resolves.toBeDefined();
    await w.svc.send(TEACHER, send());
    expect(w.store).toHaveLength(2);
  });
  it('a teacher cannot resend a batch created by someone else', async () => {
    const w = world(basic(), { assignments: A_OK });
    await w.svc.send(ADMIN, send({ student_ids: ['1'] }));
    w.store[0].status = 'sent';
    await expect(w.svc.send(TEACHER, send({ student_ids: ['1'], resend: true }))).rejects.toMatchObject({ status: 403 });
    expect(w.store).toHaveLength(1);
  });
});

describe('template', () => {
  it('fails with a clear error when no approved result template exists, before anything is written', async () => {
    const w = world(basic(), { templates: [{ id: 'tpl-p', purpose: 'result', status: 'pending' }, { id: 'tpl-n', purpose: 'notice', status: 'approved' }] });
    await expect(w.svc.send(ADMIN, send())).rejects.toMatchObject({ status: 422, response: { fields: [{ message: expect.stringContaining('approved WhatsApp template with purpose "result"') }] } });
    expect(w.snaps).toHaveLength(0);
    expect(w.store).toHaveLength(0);
  });
  it('explicit template_id must be approved and purpose result', async () => {
    const w = world(basic());
    await expect(w.svc.send(ADMIN, send({ template_id: 'tpl-p' }))).rejects.toMatchObject({ status: 422 });
    await expect(w.svc.send(ADMIN, send({ template_id: 'tpl-n' }))).rejects.toMatchObject({ status: 422 });
    await expect(w.svc.send(ADMIN, send({ template_id: 'nope' }))).rejects.toMatchObject({ status: 422 });
  });
  it('uses text variables only: six body parameters, no header/document component', async () => {
    const w = world(basic());
    await w.svc.send(ADMIN, send({ student_ids: ['1'] }));
    const c = w.store[0].payload.components;
    expect(c).toHaveLength(1);
    expect(c[0].type).toBe('body');
    expect(c[0].parameters.map((p: any) => p.text)).toEqual(['Alia', 'Term 1', '410 / 500', '82.00%', 'A', 'Pass']);
  });
});

describe('audit', () => {
  it('masks phone numbers and never records marks', async () => {
    const w = world(basic());
    await w.svc.send(ADMIN, send());
    const calls = w.audit.record.mock.calls.map((c: any[]) => c[0]);
    const entry = calls.find((c: any) => c.action === 'report.send');
    const json = JSON.stringify(entry);
    expect(json).not.toContain('+92300');
    expect(json).not.toMatch(/\d{7,}/);
    for (const marks of ['410', '450', '82.00', '90.00', '/ 500']) expect(json).not.toContain(marks);
    expect(entry.after.snapshot_ids).toHaveLength(2);
    expect(entry.after.skipped_no_number_guardians).toEqual([{ student_id: '3', admission_no: 'A-3', guardian_id: null, whatsapp_masked: null }]);
  });
  it('masks the number of a guardian whose number is invalid', async () => {
    const w = world([{ id: '1', name: 'Alia', obtained: 410, phone: 'not-a-number-123456789' }, { id: '2', name: 'Bina', obtained: 400 }]);
    await w.svc.send(ADMIN, send());
    const entry = w.audit.record.mock.calls.map((c: any[]) => c[0]).find((c: any) => c.action === 'report.send');
    expect(JSON.stringify(entry)).not.toContain('123456789');
    expect(entry.after.skipped_no_number_guardians[0].whatsapp_masked).toMatch(/6789$/);
  });
});

describe('privacy: whole class of 30, 3 students share one guardian number', () => {
  const SHARED = '+923331234567';
  const studs: Stu[] = Array.from({ length: 30 }, (_, i) => {
    const n = i + 1;
    return { id: String(n), name: `Pupil${n}x Surname${n}y`, obtained: 301 + n * 5, phone: [4, 5, 6].includes(n) ? SHARED : phoneOf(n) };
  });

  it('N messages, each containing only its own student name and marks', async () => {
    const w = world(studs);
    const r = await w.svc.send(ADMIN, send());
    expect(r.created).toBe(30);
    expect(w.store).toHaveLength(30); // not deduped by phone: one message per child
    expect(w.snaps).toHaveLength(30);

    for (const row of w.store) {
      const s = studs.find((x) => x.id === row.student_id)!;
      const text = JSON.stringify(row.payload.components);
      expect(text).toContain(s.name);
      expect(text).toContain(`${s.obtained} / 500`);
      expect(row.guardian_id).toBe(`g-${s.id}`);
      for (const other of studs.filter((x) => x.id !== s.id)) {
        expect(text).not.toContain(other.name);
        expect(text).not.toContain(`${other.obtained} / 500`);
        expect(text).not.toContain(`${(other.obtained / 5).toFixed(2)}%`);
      }
      // the whole stored payload (not just components) is also single-student
      const whole = JSON.stringify(row.payload);
      for (const other of studs.filter((x) => x.id !== s.id)) expect(whole).not.toContain(other.name);
    }
  });

  it('the parent with three children receives three separate messages, one per child', async () => {
    const w = world(studs);
    await w.svc.send(ADMIN, send());
    const toShared = w.store.filter((r) => r.to_e164 === SHARED);
    expect(toShared.map((r) => r.student_id).sort()).toEqual(['4', '5', '6']);
    expect(new Set(toShared.map((r) => r.idempotency_key)).size).toBe(3);
    for (const row of toShared) {
      const mine = studs.find((x) => x.id === row.student_id)!;
      const text = JSON.stringify(row.payload);
      for (const sib of toShared.filter((x) => x !== row)) expect(text).not.toContain(studs.find((x) => x.id === sib.student_id)!.name);
      expect(text).toContain(mine.name);
    }
  });

  it('snapshots are built one student at a time: every build call carries a single student id', async () => {
    const w = world(studs);
    await w.svc.send(ADMIN, send());
    expect(w.results.buildSnapshotForStudent).toHaveBeenCalledTimes(30);
    for (const call of w.results.buildSnapshotForStudent.mock.calls) {
      expect(typeof call[0]).toBe('string');
      expect(call).toHaveLength(2);
    }
  });
});
