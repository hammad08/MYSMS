import { Injectable } from '@nestjs/common';
import { PrismaService } from '../auth/prisma.service';
import type { AuthUser } from '../auth/auth.types';
import { forbidden, notFound, validation } from '../auth/errors';
import { AuditService } from '../audit/audit.service';
import { OutboxService } from '../whatsapp/outbox/outbox.service';
import { idempotencyKey } from '../whatsapp/outbox/idempotency';
import type { EnqueueItem } from '../whatsapp/outbox/outbox.types';
import { maskPhone, normalizePhone } from '../students/phone';
import type { AudienceDto, NoticeCreateDto, NoticePreviewDto, NoticeSendDto } from './notices.dto';

export type RowStatus = 'ready' | 'no_whatsapp_number' | 'student_inactive' | 'already_sent' | 'duplicate_number';

interface Row {
  student: { id: string; admission_no: string; full_name: string; photo_url?: string | null };
  class_id: string | null;
  section_id: string | null;
  guardian: { id: string; name: string; e164: string | null; raw: string } | null;
  status: RowStatus;
  existing?: { id: string; status: string; batch_id: string };
}

const RESENDABLE = new Set(['sent', 'delivered', 'read', 'failed']);

/** Meta rejects newlines, tabs and 4+ consecutive spaces inside template parameters. */
export const cleanParam = (s: string) => s.replace(/[\r\n\t]+/g, ' ').replace(/ {4,}/g, '   ').trim();

/** The only variables of a notice message: title and body. Nothing about any student or guardian. */
export const noticeComponents = (title: string, body: string) => [
  { type: 'body', parameters: [{ type: 'text', text: cleanParam(title) }, { type: 'text', text: cleanParam(body) }] },
];

@Injectable()
export class NoticesService {
  constructor(private readonly prisma: PrismaService, private readonly outbox: OutboxService, private readonly audit: AuditService) {}
  private get db() { return this.prisma as any; }

  // ---- permissions ----------------------------------------------------------------------------

  /** Teacher's sections (class:section) in the session where can_send_notices is set. Admin: null (unrestricted). */
  private async noticeScope(user: AuthUser, sessionId?: string): Promise<Set<string> | null> {
    if (user.role === 'admin') return null;
    if (user.role !== 'teacher') throw forbidden();
    const rows: { class_id: string; section_id: string }[] = await this.db.teacherAssignment.findMany({
      where: { teacher: { user_id: user.id }, can_send_notices: true, ...(sessionId ? { session_id: sessionId } : { session: { is_current: true } }) },
      select: { class_id: true, section_id: true },
    });
    if (!rows.length) throw forbidden('You do not have permission to send notices');
    return new Set(rows.map((r) => `${r.class_id}:${r.section_id}`));
  }

  private async currentSessionId(explicit?: string): Promise<string> {
    if (explicit) {
      if (!(await this.db.academicSession.findUnique({ where: { id: explicit } }))) throw notFound('Session not found');
      return explicit;
    }
    const cur = await this.db.academicSession.findFirst({ where: { is_current: true } });
    if (!cur) throw notFound('No current session');
    return cur.id;
  }

  // ---- notices ----------------------------------------------------------------------------------

  private async assertNoticeTemplate(templateId: string) {
    const t = await this.db.whatsappTemplate.findUnique({ where: { id: templateId } });
    if (!t) throw validation('Validation failed', [{ field: 'template_id', message: 'template not found' }]);
    if (t.status !== 'approved') throw validation('Validation failed', [{ field: 'template_id', message: `template is ${t.status}; only approved templates can be used` }]);
    if (t.purpose !== 'notice') throw validation('Validation failed', [{ field: 'template_id', message: 'template purpose must be notice' }]);
    return t;
  }

  async create(user: AuthUser, b: NoticeCreateDto) {
    await this.noticeScope(user);
    if (b.template_id) await this.assertNoticeTemplate(b.template_id);
    const n = await this.db.notice.create({ data: { title: b.title.trim(), body: b.body, created_by: user.id, template_id: b.template_id ?? null } });
    await this.audit.record({ actor: user.id, action: 'notice.create', entityType: 'notice', entityId: n.id, after: { title: n.title, template_id: n.template_id } });
    return this.noticeView(n);
  }

  async list(user: AuthUser, q: { page?: number; page_size?: number }) {
    await this.noticeScope(user);
    const page = q.page ?? 1, pageSize = q.page_size ?? 25;
    const [rows, total] = await Promise.all([
      this.db.notice.findMany({ orderBy: [{ created_at: 'desc' }, { id: 'asc' }], skip: (page - 1) * pageSize, take: pageSize }),
      this.db.notice.count({}),
    ]);
    return { data: rows.map((n: any) => this.noticeView(n)), meta: { page, page_size: pageSize, total } };
  }

  private noticeView(n: any) {
    return { id: n.id, title: n.title, body: n.body, template_id: n.template_id ?? undefined, created_by: n.created_by, created_at: n.created_at };
  }

  // ---- audience resolution (server side only) ------------------------------------------------

  private async resolve(user: AuthUser, b: NoticePreviewDto) {
    const a: AudienceDto = b.audience;
    const fields: { field: string; message: string }[] = [];
    if (a.type === 'class' && !a.class_id) fields.push({ field: 'audience.class_id', message: 'class_id is required for a class audience' });
    if (a.type === 'section' && !a.section_id) fields.push({ field: 'audience.section_id', message: 'section_id is required for a section audience' });
    if (a.type === 'student' && !a.student_id) fields.push({ field: 'audience.student_id', message: 'student_id is required for a student audience' });
    if (fields.length) throw validation('Validation failed', fields);

    const notice = await this.db.notice.findUnique({ where: { id: b.notice_id } });
    if (!notice) throw notFound('Notice not found');
    const sessionId = await this.currentSessionId(a.session_id);
    const scope = await this.noticeScope(user, sessionId);

    let classId = a.type === 'class' || a.type === 'section' ? a.class_id : undefined;
    let sectionId = a.type === 'section' ? a.section_id : undefined;

    if (a.type === 'section') {
      const sec = await this.db.section.findUnique({ where: { id: sectionId } });
      if (scope && !(sec && scope.has(`${sec.class_id}:${sec.id}`))) throw forbidden('You are not assigned to this section');
      if (!sec) throw notFound('Section not found');
      if (classId && sec.class_id !== classId) throw validation('Validation failed', [{ field: 'audience.class_id', message: 'section does not belong to this class' }]);
      classId = sec.class_id;
    }
    if (a.type === 'class') {
      if (!scope && !(await this.db.class.findUnique({ where: { id: classId } }))) throw notFound('Class not found');
      const secs: { id: string }[] = await this.db.section.findMany({ where: { class_id: classId }, select: { id: true } });
      // A teacher may target a whole class only when assigned (with permission) to every one of its sections.
      if (scope && (!secs.length || !secs.every((s) => scope.has(`${classId}:${s.id}`)))) throw forbidden('You are not assigned to every section of this class');
    }
    if (a.type === 'all' && scope) throw forbidden('Only administrators can send to the whole school');

    const studentSelect = {
      id: true, admission_no: true, full_name: true, photo_url: true, is_active: true,
      guardians: { select: { id: true, name: true, whatsapp_e164: true, is_primary: true }, orderBy: [{ is_primary: 'desc' }, { id: 'asc' }] },
    };
    const enrollments: any[] = await this.db.enrollment.findMany({
      where: {
        session_id: sessionId,
        ...(classId ? { class_id: classId } : {}), ...(sectionId ? { section_id: sectionId } : {}),
        ...(a.type === 'student' ? { student_id: a.student_id } : {}),
      },
      select: { class_id: true, section_id: true, student: { select: studentSelect } },
      orderBy: [{ student: { full_name: 'asc' } }, { student_id: 'asc' }],
    });

    let people: { student: any; class_id: string | null; section_id: string | null }[] = enrollments.map((e) => ({ student: e.student, class_id: e.class_id, section_id: e.section_id }));
    if (a.type === 'student') {
      if (scope) {
        // Teachers: unenrolled and out-of-scope students are indistinguishable (403), so ids cannot be probed.
        if (!people.length || people.some((p) => !scope.has(`${p.class_id}:${p.section_id}`))) throw forbidden('This student is outside your assigned classes');
      } else if (!people.length) {
        const s = await this.db.student.findUnique({ where: { id: a.student_id }, select: studentSelect });
        if (!s) throw notFound('Student not found');
        people = [{ student: s, class_id: null, section_id: null }];
      }
    }
    if (scope) for (const p of people) if (!scope.has(`${p.class_id}:${p.section_id}`)) throw forbidden(); // belt and braces

    const includeSecondary = b.include_secondary_guardians === true;
    const rows: Row[] = [];
    for (const p of people) {
      const s = p.student;
      const ref = { id: s.id, admission_no: s.admission_no, full_name: s.full_name, photo_url: s.photo_url ?? null };
      const base = { student: ref, class_id: p.class_id, section_id: p.section_id };
      if (!s.is_active) { rows.push({ ...base, guardian: null, status: 'student_inactive' }); continue; }
      const guardians: any[] = (s.guardians ?? []).filter((g: any) => g.is_primary || includeSecondary);
      if (!guardians.length) { rows.push({ ...base, guardian: null, status: 'no_whatsapp_number' }); continue; }
      for (const g of guardians) {
        const e164 = normalizePhone(g.whatsapp_e164);
        rows.push({ ...base, guardian: { id: g.id, name: g.name, e164, raw: g.whatsapp_e164 }, status: e164 ? 'ready' : 'no_whatsapp_number' });
      }
    }

    // Flag recipients that already have an outbox row for this notice: same per-student key, or the same phone
    // number for any sibling (a notice has nothing child-specific, so a parent gets it once).
    const readyRows = rows.filter((r) => r.status === 'ready' && r.guardian);
    if (readyRows.length) {
      const keyOf = (r: Row) => idempotencyKey('notice', notice.id, r.student.id, r.guardian!.id, '');
      const keys = readyRows.map(keyOf);
      const phones = [...new Set(readyRows.map((r) => r.guardian!.e164!))];
      const found: any[] = await this.db.messageOutbox.findMany({
        where: { OR: [
          { idempotency_key: { in: keys } },
          { to_e164: { in: phones }, batch: { kind: 'notice', audience: { path: ['notice_id'], equals: notice.id } } },
        ] },
        select: { id: true, idempotency_key: true, to_e164: true, status: true, batch_id: true },
        orderBy: [{ id: 'asc' }],
      });
      const byKey = new Map(found.map((f) => [f.idempotency_key, f]));
      const byPhone = new Map<string, any>();
      for (const f of found) if (!byPhone.has(f.to_e164)) byPhone.set(f.to_e164, f);
      for (const r of readyRows) {
        const f = byKey.get(keyOf(r)) ?? byPhone.get(r.guardian!.e164!);
        if (f) { r.status = 'already_sent'; r.existing = { id: f.id, status: f.status, batch_id: f.batch_id }; }
      }
      // One row per distinct number: first by full_name, then student_id.
      const seen = new Set<string>();
      const order = readyRows.filter((r) => r.status === 'ready').sort((a, b) =>
        a.student.full_name.localeCompare(b.student.full_name) || a.student.id.localeCompare(b.student.id));
      for (const r of order) {
        if (seen.has(r.guardian!.e164!)) r.status = 'duplicate_number'; else seen.add(r.guardian!.e164!);
      }
    }
    return { notice, sessionId, rows, includeSecondary };
  }

  private summarize(rows: Row[]) {
    const c = { ready: 0, already_sent: 0, no_whatsapp_number: 0, student_inactive: 0, duplicate_number: 0 };
    for (const r of rows) c[r.status]++;
    return c;
  }

  async preview(user: AuthUser, b: NoticePreviewDto) {
    const { notice, sessionId, rows, includeSecondary } = await this.resolve(user, b);
    const c = this.summarize(rows);
    return {
      notice_id: notice.id,
      session_id: sessionId,
      include_secondary_guardians: includeSecondary,
      recipient_count: c.ready, // "X will be sent"
      will_send: c.ready,
      already_sent: c.already_sent, // "Y already sent"
      no_whatsapp_number: c.no_whatsapp_number,
      student_inactive: c.student_inactive,
      duplicate_number: c.duplicate_number,
      total_students: new Set(rows.map((r) => r.student.id)).size,
      recipients: rows.map((r) => ({
        ...r.student,
        class_id: r.class_id ?? undefined, section_id: r.section_id ?? undefined,
        guardian_id: r.guardian?.id, guardian_name: r.guardian?.name,
        whatsapp_masked: r.guardian ? maskPhone(r.guardian.raw) : undefined,
        status: r.status,
        ...(r.existing ? { delivery_status: r.existing.status, batch_id: r.existing.batch_id } : {}),
      })),
    };
  }

  // ---- send ------------------------------------------------------------------------------------

  private async templateFor(notice: any) {
    if (notice.template_id) return this.assertNoticeTemplate(notice.template_id);
    const t = await this.db.whatsappTemplate.findFirst({ where: { purpose: 'notice', status: 'approved' }, orderBy: [{ name: 'asc' }, { language: 'asc' }] });
    if (!t) throw validation('Validation failed', [{ field: 'template_id', message: 'no approved notice template is available' }]);
    return t;
  }

  async send(user: AuthUser, b: NoticeSendDto) {
    if (b.confirm !== true) throw validation('Validation failed', [{ field: 'confirm', message: 'confirm must be true to send' }]);
    // Audience is re-resolved here; nothing about recipients comes from the client.
    const { notice, sessionId, rows, includeSecondary } = await this.resolve(user, b);
    const template = await this.templateFor(notice);
    const resend = b.resend === true;

    const ready = rows.filter((r) => r.status === 'ready' && r.guardian);
    const already = rows.filter((r) => r.status === 'already_sent');
    const noNumber = rows.filter((r) => r.status === 'no_whatsapp_number');
    const inactive = rows.filter((r) => r.status === 'student_inactive');
    const duplicates = rows.filter((r) => r.status === 'duplicate_number');
    const resendCandidates = resend ? [...new Map(already.map((r) => [r.existing!.id, r])).values()] : [];
    const toResend = resendCandidates.filter((r) => RESENDABLE.has(r.existing!.status));
    const inProgress = resendCandidates.length - toResend.length;

    if (!ready.length && !toResend.length && !already.length) {
      throw validation('No recipients to send to', [
        { field: 'audience', message: `no_whatsapp_number=${noNumber.length}, student_inactive=${inactive.length}` },
      ]);
    }
    if (toResend.length && user.role === 'teacher') {
      const ids = [...new Set(toResend.map((r) => r.existing!.batch_id))];
      const batches: any[] = await this.db.messageBatch.findMany({ where: { id: { in: ids } }, select: { id: true, created_by: true } });
      if (batches.some((x) => x.created_by !== user.id)) throw forbidden('Only the sender or an administrator can resend this notice');
    }

    const audienceMeta = {
      type: b.audience.type, class_id: b.audience.class_id ?? null, section_id: b.audience.section_id ?? null, student_id: b.audience.student_id ?? null,
      notice_id: notice.id, include_secondary_guardians: includeSecondary,
    };
    const components = noticeComponents(notice.title, notice.body);
    let batchId: string | null = null;
    let created = 0;
    let skippedDuplicates = 0;
    if (ready.length) {
      const items: EnqueueItem[] = ready.map((r) => ({
        studentId: r.student.id, guardianId: r.guardian!.id, toE164: r.guardian!.e164!, templateId: template.id,
        payload: { components }, contentId: notice.id,
      }));
      const res = await this.outbox.enqueueBatch('notice', items, { createdBy: user.id, audience: audienceMeta, sessionId });
      batchId = res.batch_id; created = res.created; skippedDuplicates = res.skipped_duplicates;
    }

    const resentBatches = new Set<string>();
    let resent = 0;
    for (const r of toResend) {
      await this.outbox.resend(r.existing!.id, user);
      resentBatches.add(r.existing!.batch_id); resent++;
    }

    // Nothing new and no resend: report the batch that already holds these recipients (a double tap lands here).
    const fallback = already.map((r) => r.existing!.batch_id)[0] ?? null;
    const id = batchId ?? [...resentBatches][0] ?? fallback;
    if (!id) throw validation('No recipients to send to', []);

    const skippedNoNumber = noNumber.map((r) => ({
      student_id: r.student.id, admission_no: r.student.admission_no, guardian_id: r.guardian?.id ?? null,
      whatsapp_masked: r.guardian ? maskPhone(r.guardian.raw) : null,
    }));
    const report = {
      created, resent, already_sent: already.length - resent, skipped_no_number: skippedNoNumber.length, skipped_inactive: inactive.length, skipped_duplicate_number: duplicates.length,
    };
    await this.audit.record({
      actor: user.id, action: resend ? 'notice.resend' : 'notice.send', entityType: 'notice', entityId: notice.id,
      after: { batch_id: id, audience: audienceMeta, resend, ...report, skipped_no_number_guardians: skippedNoNumber }, // numbers are masked
    });

    const meta = await this.db.messageBatch.findUnique({ where: { id } });
    return {
      id, kind: 'notice' as const, created_by: meta?.created_by ?? user.id, created_at: meta?.created_at ?? new Date(),
      counts: await this.outbox.counts(id),
      skipped_duplicates: skippedDuplicates,
      batch_ids: [...new Set([...(batchId ? [batchId] : []), ...resentBatches])],
      ...report,
      resend_in_progress: inProgress,
      skipped_no_number_recipients: skippedNoNumber,
      skipped_inactive_students: inactive.map((r) => ({ student_id: r.student.id, admission_no: r.student.admission_no })),
    };
  }

  // ---- history ---------------------------------------------------------------------------------

  async history(user: AuthUser, q: { page?: number; page_size?: number }) {
    if (user.role !== 'admin' && user.role !== 'teacher') throw forbidden();
    const page = q.page ?? 1, pageSize = q.page_size ?? 25;
    const where = { kind: 'notice', ...(user.role === 'teacher' ? { created_by: user.id } : {}) };
    const [batches, total] = await Promise.all([
      this.db.messageBatch.findMany({
        where, orderBy: [{ created_at: 'desc' }, { id: 'asc' }], skip: (page - 1) * pageSize, take: pageSize,
        include: { creator: { select: { id: true, name: true } } },
      }),
      this.db.messageBatch.count({ where }),
    ]);
    const batchIds: string[] = batches.map((x: any) => x.id);
    const noticeIds = [...new Set(batches.map((x: any) => x.audience?.notice_id).filter(Boolean))] as string[];
    const [notices, groups]: [any[], any[]] = await Promise.all([
      noticeIds.length ? this.db.notice.findMany({ where: { id: { in: noticeIds } } }) : [],
      batchIds.length ? this.db.messageOutbox.groupBy({ by: ['batch_id', 'status'], where: { batch_id: { in: batchIds } }, _count: { _all: true } }) : [],
    ]);
    const byNotice = new Map(notices.map((n) => [n.id, n]));
    const counts = new Map<string, Record<string, number>>();
    for (const id of batchIds) counts.set(id, { total: 0, pending: 0, queued: 0, sent: 0, delivered: 0, read: 0, failed: 0 });
    for (const g of groups) { const c = counts.get(g.batch_id)!; c[g.status] = g._count._all; c.total += g._count._all; }
    return {
      data: batches.map((x: any) => ({
        batch_id: x.id,
        notice: byNotice.has(x.audience?.notice_id) ? this.noticeView(byNotice.get(x.audience.notice_id)) : null,
        audience: x.audience,
        sent_by: x.creator ? { id: x.creator.id, name: x.creator.name } : { id: x.created_by },
        sent_at: x.created_at,
        counts: counts.get(x.id),
      })),
      meta: { page, page_size: pageSize, total },
    };
  }
}
