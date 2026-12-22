import { Injectable } from '@nestjs/common';
import { createHash } from 'crypto';
import { PrismaService } from '../../auth/prisma.service';
import { TeacherScopeService } from '../../auth/teacher-scope.service';
import type { AuthUser } from '../../auth/auth.types';
import { conflict, notFound, validation } from '../../auth/errors';
import { AuditService } from '../../audit/audit.service';
import { OutboxService } from '../../whatsapp/outbox/outbox.service';
import type { EnqueueItem } from '../../whatsapp/outbox/outbox.types';
import { maskPhone, normalizePhone } from '../../students/phone';
import { dateToDb, isValidDateString } from '../../attendance/date.util';
import { DiarySendDto, DiarySendPreviewDto } from './diary-send.dto';
import { composeDiaryBody } from './diary-send.text';

export type DiaryRowStatus = 'ready' | 'no_whatsapp_number' | 'already_sent' | 'duplicate_number';

interface Row {
  student: { id: string; admission_no: string; full_name: string };
  guardian: { id: string; name: string; e164: string | null; raw: string } | null;
  status: DiaryRowStatus;
  existing?: { id: string; status: string; batch_id: string };
}

const IN_PROGRESS = new Set(['pending', 'queued']);

/** The only variable of a diary message: one text block (the section's diary), nothing about any student. */
export const diaryComponents = (text: string) => [{ type: 'body', parameters: [{ type: 'text', text }] }];

/**
 * Teacher permission: the assignment flag `can_send_notices` (TeacherAssignment has no diary-specific flag;
 * can_send_reports is for results). Admin always; any other role is refused by @Roles / the scope helper.
 */
const PERMISSION = 'can_send_notices' as const;

@Injectable()
export class DiarySendService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
    private readonly audit: AuditService,
    private readonly scope: TeacherScopeService,
  ) {}
  private get db() { return this.prisma as any; }

  private async resolve(user: AuthUser, b: DiarySendPreviewDto) {
    if (!isValidDateString(b.date)) throw validation('Invalid date', [{ field: 'date', message: 'date must be a real YYYY-MM-DD date' }]);
    // Permission first, so a teacher learns nothing about sections they are not assigned to.
    await this.scope.assertAccess(user, { classId: b.class_id, sectionId: b.section_id, permission: PERMISSION });
    const section = await this.db.section.findUnique({ where: { id: b.section_id } });
    if (!section) throw notFound('Section not found');
    if (section.class_id !== b.class_id) throw validation('Validation failed', [{ field: 'section_id', message: 'section does not belong to this class' }]);
    const session = await this.db.academicSession.findFirst({ where: { is_current: true }, select: { id: true } });
    if (!session) throw notFound('No current session');

    // Published only: drafts and archived entries never leave the building.
    const entries: any[] = await this.db.diaryEntry.findMany({
      where: { class_id: b.class_id, section_id: b.section_id, date: dateToDb(b.date), status: 'published' },
      include: { subject: { select: { id: true, name: true, code: true } } },
      orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
    });
    const published = entries.filter((e) => e.status === 'published'); // belt and braces
    if (!published.length) throw conflict(`There are no published diary entries for this section on ${b.date}. Publish the diary first.`);
    const message = composeDiaryBody(b.date, published);
    const contentHash = createHash('sha256').update(message.text).digest('hex');

    const only = b.student_ids?.length ? new Set(b.student_ids) : null;
    const enrollments: any[] = await this.db.enrollment.findMany({
      where: { session_id: session.id, class_id: b.class_id, section_id: b.section_id },
      select: {
        student: { select: {
          id: true, admission_no: true, full_name: true, is_active: true,
          guardians: { select: { id: true, name: true, whatsapp_e164: true, is_primary: true }, orderBy: [{ is_primary: 'desc' }, { id: 'asc' }] },
        } },
      },
      orderBy: [{ student: { full_name: 'asc' } }, { student_id: 'asc' }],
    });
    const students = enrollments.map((e) => e.student).filter((s) => s && (!only || only.has(s.id)));
    const inactive = students.filter((s) => !s.is_active);
    const includeSecondary = b.include_secondary_guardians === true;

    const rows: Row[] = [];
    for (const s of students.filter((x) => x.is_active)) {
      const ref = { id: s.id, admission_no: s.admission_no, full_name: s.full_name };
      const gs: any[] = (s.guardians ?? []).filter((g: any) => g.is_primary || includeSecondary);
      if (!gs.length) { rows.push({ student: ref, guardian: null, status: 'no_whatsapp_number' }); continue; }
      for (const g of gs) {
        const e164 = normalizePhone(g.whatsapp_e164);
        rows.push({ student: ref, guardian: { id: g.id, name: g.name, e164, raw: g.whatsapp_e164 }, status: e164 ? 'ready' : 'no_whatsapp_number' });
      }
    }

    // One row per distinct number (the diary is the section's, not the child's): first by name, then id.
    const seen = new Set<string>();
    const ordered = rows.filter((r) => r.status === 'ready').sort((a, c) =>
      a.student.full_name.localeCompare(c.student.full_name) || a.student.id.localeCompare(c.student.id));
    for (const r of ordered) {
      if (seen.has(r.guardian!.e164!)) r.status = 'duplicate_number'; else seen.add(r.guardian!.e164!);
    }

    // Earlier sends for this section and day, to anyone: matched by number, so a sibling order change cannot cause a repeat.
    const batches: any[] = await this.db.messageBatch.findMany({
      where: { kind: 'diary', AND: [{ audience: { path: ['section_id'], equals: b.section_id } }, { audience: { path: ['date'], equals: b.date } }] },
      select: { id: true, audience: true, created_at: true },
      orderBy: [{ created_at: 'desc' }, { id: 'asc' }],
    });
    const readyRows = rows.filter((r) => r.status === 'ready');
    if (batches.length && readyRows.length) {
      const found: any[] = await this.db.messageOutbox.findMany({
        where: { batch_id: { in: batches.map((x) => x.id) }, to_e164: { in: readyRows.map((r) => r.guardian!.e164!) } },
        select: { id: true, to_e164: true, status: true, batch_id: true },
        orderBy: [{ id: 'asc' }],
      });
      const byPhone = new Map<string, any>();
      for (const f of found) {
        const cur = byPhone.get(f.to_e164);
        if (!cur || (!IN_PROGRESS.has(cur.status) && IN_PROGRESS.has(f.status))) byPhone.set(f.to_e164, f);
      }
      for (const r of readyRows) {
        const f = byPhone.get(r.guardian!.e164!);
        if (f) { r.status = 'already_sent'; r.existing = { id: f.id, status: f.status, batch_id: f.batch_id }; }
      }
    }
    const lastHash: string | null = batches[0]?.audience?.content_hash ?? null;
    const resendN = batches.reduce((m, x) => Math.max(m, Number(x.audience?.resend_n ?? 0)), 0);
    return {
      b, section, sessionId: session.id as string, entries: published, message, contentHash, rows, inactive, includeSecondary,
      contentChanged: lastHash !== null && lastHash !== contentHash, previousBatchId: (batches[0]?.id as string | undefined) ?? null, resendN,
    };
  }

  private summarize(rows: Row[]) {
    const c = { ready: 0, already_sent: 0, no_whatsapp_number: 0, duplicate_number: 0 };
    for (const r of rows) c[r.status]++;
    return c;
  }

  async preview(user: AuthUser, b: DiarySendPreviewDto) {
    const r = await this.resolve(user, b);
    const c = this.summarize(r.rows);
    const template = await this.findTemplate();
    return {
      class_id: b.class_id, section_id: b.section_id, date: b.date, session_id: r.sessionId,
      include_secondary_guardians: r.includeSecondary,
      entry_count: r.entries.length,
      message_text: r.message.text, // exactly the template body variable that will be sent
      message_length: r.message.length,
      truncated: r.message.truncated,
      template_available: !!template,
      template: template ? { id: template.id, name: template.name, language: template.language } : null,
      recipient_count: c.ready, will_send: c.ready,
      already_sent: c.already_sent, no_whatsapp_number: c.no_whatsapp_number, duplicate_number: c.duplicate_number,
      skipped_inactive: r.inactive.length,
      total_students: new Set(r.rows.map((x) => x.student.id)).size,
      content_changed_since_last_send: r.contentChanged,
      recipients: r.rows.map((x) => ({
        ...x.student,
        guardian_id: x.guardian?.id, guardian_name: x.guardian?.name,
        whatsapp_masked: x.guardian ? maskPhone(x.guardian.raw) : undefined,
        status: x.status,
        ...(x.existing ? { delivery_status: x.existing.status, batch_id: x.existing.batch_id } : {}),
      })),
    };
  }

  private async findTemplate() {
    return this.db.whatsappTemplate.findFirst({ where: { purpose: 'diary', status: 'approved' }, orderBy: [{ name: 'asc' }, { language: 'asc' }] });
  }

  async send(user: AuthUser, b: DiarySendDto) {
    if (b.confirm !== true) throw validation('Validation failed', [{ field: 'confirm', message: 'confirm must be true to send' }]);
    const r = await this.resolve(user, b);
    const template = await this.findTemplate();
    if (!template) throw validation('Validation failed', [{ field: 'template', message: 'no approved diary template is available; an admin must approve a template with purpose diary' }]);
    const resend = b.resend === true;

    const ready = r.rows.filter((x) => x.status === 'ready');
    const already = r.rows.filter((x) => x.status === 'already_sent');
    const noNumber = r.rows.filter((x) => x.status === 'no_whatsapp_number');
    const duplicates = r.rows.filter((x) => x.status === 'duplicate_number');
    const inProgress = resend ? already.filter((x) => IN_PROGRESS.has(x.existing!.status)) : [];
    const toResend = resend ? already.filter((x) => !IN_PROGRESS.has(x.existing!.status)) : [];
    const targets = [...ready, ...toResend];

    if (!targets.length && !already.length) {
      throw validation('No recipients to send to', [{ field: 'section_id', message: `no_whatsapp_number=${noNumber.length}, skipped_inactive=${r.inactive.length}` }]);
    }

    const resendN = resend && toResend.length ? r.resendN + 1 : 0;
    const audience = {
      type: 'diary', class_id: b.class_id, section_id: b.section_id, date: b.date, include_secondary_guardians: r.includeSecondary,
      content_hash: r.contentHash, entry_count: r.entries.length, message_length: r.message.length, resend, resend_n: resendN, // no message text
    };
    const components = diaryComponents(r.message.text);
    let batchId: string | null = null, created = 0, skippedKeys = 0;
    if (targets.length) {
      const items: EnqueueItem[] = targets.map((x) => ({
        studentId: x.student.id, guardianId: x.guardian!.id, toE164: x.guardian!.e164!, templateId: template.id,
        payload: { components }, contentId: `${b.section_id}:${b.date}`,
        // First send: the date. Explicit resend: a new key per resend counter, so it is a distinct, audited send.
        termOrDate: resendN ? `${b.date}#resend${resendN}` : b.date,
      }));
      const res = await this.outbox.enqueueBatch('diary', items, { createdBy: user.id, audience, sessionId: r.sessionId });
      batchId = res.batch_id; created = res.created; skippedKeys = res.skipped_duplicates;
    }
    const id = batchId ?? already[0]?.existing?.batch_id ?? r.previousBatchId;
    if (!id) throw validation('No recipients to send to', []);

    const skippedNoNumber = noNumber.map((x) => ({
      student_id: x.student.id, admission_no: x.student.admission_no, guardian_id: x.guardian?.id ?? null,
      whatsapp_masked: x.guardian ? maskPhone(x.guardian.raw) : null,
    }));
    const resent = resend ? Math.min(created, toResend.length) : 0;
    const skippedAlreadySent = already.length - toResend.length;
    const report = {
      created, resent, skipped_already_sent: skippedAlreadySent, skipped_no_number: skippedNoNumber.length,
      skipped_duplicate_number: duplicates.length, skipped_inactive: r.inactive.length,
    };
    await this.audit.record({
      actor: user.id, action: resend ? 'diary.resend' : 'diary.send', entityType: 'diary_section_day', entityId: b.section_id,
      after: {
        batch_id: id, class_id: b.class_id, section_id: b.section_id, date: b.date, resend, resend_n: resendN,
        entry_count: r.entries.length, message_length: r.message.length, truncated: r.message.truncated, ...report,
        skipped_no_number_guardians: skippedNoNumber, // numbers are masked to the last 4 digits; text is never stored
      },
    });

    const meta = await this.db.messageBatch.findUnique({ where: { id } });
    const note = skippedAlreadySent > 0
      ? `${skippedAlreadySent} parent(s) already received this day's diary and were skipped. Entries published after the earlier send are not sent unless resend=true.`
      : undefined;
    return {
      id, kind: 'diary' as const, created_by: meta?.created_by ?? user.id, created_at: meta?.created_at ?? new Date(),
      counts: await this.outbox.counts(id),
      batch_ids: batchId ? [batchId] : [],
      class_id: b.class_id, section_id: b.section_id, date: b.date,
      entry_count: r.entries.length, message_length: r.message.length, truncated: r.message.truncated,
      skipped_duplicates: skippedKeys,
      ...report,
      resend_in_progress: inProgress.length,
      content_changed_since_last_send: r.contentChanged,
      ...(note ? { note } : {}),
      skipped_no_number_recipients: skippedNoNumber,
    };
  }
}
