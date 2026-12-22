import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../auth/prisma.service';
import type { AuthUser } from '../../auth/auth.types';
import { ApiError, forbidden, notFound, validation } from '../../auth/errors';
import { TeacherScopeService } from '../../auth/teacher-scope.service';
import { AuditService } from '../../audit/audit.service';
import { ResultsService } from '../../results/results.service';
import { OutboxService } from '../../whatsapp/outbox/outbox.service';
import type { EnqueueItem } from '../../whatsapp/outbox/outbox.types';
import { maskPhone, normalizePhone } from '../../students/phone';
import type { ReportSendDto, ReportSendPreviewDto } from './reports-send.dto';
import { resultComponents, snapshotFingerprint, SnapshotPayloadLike } from './reports-send.message';

export type ReadinessStatus = 'ready' | 'incomplete' | 'no_whatsapp_number' | 'already_sent';

const RESENDABLE = new Set(['sent', 'delivered', 'read', 'failed']);
type Missing = { subject_id: string; subject_name?: string };

interface Existing { id: string; status: string; batch_id: string; snapshot_id: string | null; n: number; payload: Record<string, unknown> }
interface Recipient { id: string; name: string; e164: string; raw: string; existing?: Existing }
interface Row {
  student: { id: string; admission_no: string; full_name: string };
  status: ReadinessStatus;
  missing: Missing[];
  recipients: Recipient[];
  /** first selected guardian even if unusable, for display only */
  display: { id: string; name: string; raw: string } | null;
}

export interface BuiltMessage {
  snapshot: { id: string; version: number; created: boolean; grading_scale_id: string };
  components: ReturnType<typeof resultComponents>;
}

@Injectable()
export class ReportsSendService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
    private readonly audit: AuditService,
    private readonly results: ResultsService,
    private readonly scope: TeacherScopeService,
  ) {}
  private get db() { return this.prisma as any; }

  // ---- resolution (server side only) ------------------------------------------------------------

  private async resolve(user: AuthUser, b: ReportSendPreviewDto) {
    if (user.role !== 'admin' && user.role !== 'teacher') throw forbidden();
    const term = await this.db.term.findUnique({ where: { id: b.term_id } });
    if (!term) throw notFound('Term not found');
    if (b.session_id && b.session_id !== term.session_id) throw validation('Validation failed', [{ field: 'session_id', message: 'term does not belong to this session' }]);
    const section = await this.db.section.findUnique({ where: { id: b.section_id } });
    if (!section) {
      // Teachers get 403 for anything outside their assignments, so ids cannot be probed.
      if (user.role === 'teacher') throw forbidden('You are not assigned to this section');
      throw notFound('Section not found');
    }
    // 403 (never a silent narrowing): admin always; teacher only with can_send_reports on this section.
    await this.scope.assertAccess(user, { sessionId: term.session_id, classId: section.class_id, sectionId: section.id, permission: 'can_send_reports' });
    if (section.class_id !== b.class_id) throw validation('Validation failed', [{ field: 'class_id', message: 'section does not belong to this class' }]);
    const sessionId: string = term.session_id;

    const enrollments: any[] = await this.db.enrollment.findMany({
      where: { session_id: sessionId, class_id: b.class_id, section_id: b.section_id, student: { is_active: true } },
      select: { student: { select: { id: true, admission_no: true, full_name: true, guardians: { select: { id: true, name: true, whatsapp_e164: true, is_primary: true }, orderBy: [{ is_primary: 'desc' }, { id: 'asc' }] } } } },
    });
    let students: any[] = enrollments.map((e) => e.student).sort((a, c) => a.full_name.localeCompare(c.full_name) || a.id.localeCompare(c.id));

    if (b.student_ids?.length) {
      const known = new Set(students.map((s) => s.id));
      const bad = b.student_ids.map((id, i) => ({ id, i })).filter((x) => !known.has(x.id));
      if (bad.length) throw validation('Validation failed', bad.map((x) => ({ field: `student_ids[${x.i}]`, message: 'not an active student enrolled in this section' })));
      const wanted = new Set(b.student_ids);
      students = students.filter((s) => wanted.has(s.id));
    }

    // Completeness comes from the results engine, never from the client.
    const cls = await this.results.classResult({ class: b.class_id, section: b.section_id, term: b.term_id } as any, user);
    const resultByStudent = new Map<string, { is_complete: boolean; missing_subjects: Missing[] }>(cls.rows.map((r: any) => [r.student.id, r]));

    const ids = students.map((s) => s.id);
    const existing = await this.loadExisting(ids, b.term_id);
    const includeSecondary = b.include_secondary_guardians === true;

    const rows: Row[] = students.map((s) => {
      const ref = { id: s.id, admission_no: s.admission_no, full_name: s.full_name };
      const selected: any[] = (s.guardians ?? []).filter((g: any) => g.is_primary || includeSecondary);
      const recipients: Recipient[] = [];
      for (const g of selected) {
        const e164 = normalizePhone(g.whatsapp_e164);
        if (e164) recipients.push({ id: g.id, name: g.name, e164, raw: g.whatsapp_e164, existing: existing.get(`${s.id}|${g.id}`) });
      }
      const display = selected[0] ? { id: selected[0].id, name: selected[0].name, raw: selected[0].whatsapp_e164 } : null;
      const res = resultByStudent.get(s.id);
      let status: ReadinessStatus;
      if (!res || !res.is_complete) status = 'incomplete';
      else if (!recipients.length) status = 'no_whatsapp_number';
      else if (recipients.every((r) => r.existing)) status = 'already_sent';
      else status = 'ready';
      return { student: ref, status, missing: res && !res.is_complete ? res.missing_subjects : [], recipients, display };
    });
    return { term, sessionId, rows, includeSecondary };
  }

  /** Latest outbox row (original or resend) per (student, guardian) for this term's result. */
  private async loadExisting(studentIds: string[], termId: string): Promise<Map<string, Existing>> {
    const out = new Map<string, Existing>();
    if (!studentIds.length) return out;
    const found: any[] = await this.db.messageOutbox.findMany({
      where: { student_id: { in: studentIds }, batch: { kind: 'report', term_id: termId } },
      select: { id: true, student_id: true, guardian_id: true, status: true, batch_id: true, payload: true },
      orderBy: [{ id: 'asc' }],
    });
    for (const f of found) {
      const p = (f.payload ?? {}) as Record<string, any>;
      const e: Existing = { id: f.id, status: f.status, batch_id: f.batch_id, snapshot_id: p.snapshot_id ?? null, n: p._resend?.n ?? 0, payload: p };
      const k = `${f.student_id}|${f.guardian_id}`;
      const cur = out.get(k);
      if (!cur || e.n > cur.n) out.set(k, e);
    }
    return out;
  }

  private count(rows: Row[]) {
    const c = { ready: 0, incomplete: 0, no_whatsapp_number: 0, already_sent: 0 };
    for (const r of rows) c[r.status]++;
    return c;
  }

  // ---- preview ----------------------------------------------------------------------------------

  async preview(user: AuthUser, b: ReportSendPreviewDto) {
    const { term, sessionId, rows, includeSecondary } = await this.resolve(user, b);
    const c = this.count(rows);
    return {
      session_id: sessionId, term_id: term.id, class_id: b.class_id, section_id: b.section_id,
      include_secondary_guardians: includeSecondary,
      counts: { total: rows.length, ready: c.ready, incomplete: c.incomplete, marks_incomplete: c.incomplete, no_whatsapp_number: c.no_whatsapp_number, already_sent: c.already_sent },
      will_send: c.ready,
      students: rows.map((r) => {
        const first = r.recipients[0];
        const withRow = r.recipients.find((x) => x.existing);
        const g = first ?? r.display;
        return {
          student: r.student,
          status: r.status,
          readiness: r.status === 'incomplete' ? 'marks_incomplete' : r.status, // OpenAPI spelling
          ...(r.status === 'incomplete' ? { missing_subjects: r.missing } : {}),
          guardian_id: g?.id, guardian_name: g?.name,
          whatsapp_masked: g ? maskPhone(g.raw) : undefined,
          ...(withRow?.existing ? { last_status: withRow.existing.status, batch_id: withRow.existing.batch_id } : {}),
        };
      }),
    };
  }

  // ---- template ---------------------------------------------------------------------------------

  private async resultTemplate(templateId?: string) {
    if (templateId) {
      const t = await this.db.whatsappTemplate.findUnique({ where: { id: templateId } });
      if (!t) throw validation('Validation failed', [{ field: 'template_id', message: 'template not found' }]);
      if (t.status !== 'approved') throw validation('Validation failed', [{ field: 'template_id', message: `template is ${t.status}; only approved templates can be used` }]);
      if (t.purpose !== 'result') throw validation('Validation failed', [{ field: 'template_id', message: 'template purpose must be result' }]);
      return t;
    }
    const t = await this.db.whatsappTemplate.findFirst({ where: { purpose: 'result', status: 'approved' }, orderBy: [{ name: 'asc' }, { language: 'asc' }] });
    if (!t) throw validation('Validation failed', [{ field: 'template_id', message: 'no approved WhatsApp template with purpose "result" is available; approve and assign one in WhatsApp settings' }]);
    return t;
  }

  // ---- the ONE per-student message builder --------------------------------------------------------

  /**
   * Builds one student's result message. Takes a single student id; the snapshot, and therefore every template
   * variable, comes from that student alone. There is no overload or helper that accepts several students.
   * Returns null when the student's result is not complete (it must never be sent).
   */
  async buildReportMessage(studentId: string, termId: string): Promise<BuiltMessage | null> {
    let built: Awaited<ReturnType<ResultsService['buildSnapshotForStudent']>>;
    try {
      built = await this.results.buildSnapshotForStudent(studentId, termId);
    } catch (e) {
      if (e instanceof ApiError) throw e; // not found, no grading scale, bad weights: real errors
      return null; // buildSnapshotPayload throws a plain Error for incomplete results
    }
    const payload = built.payload as unknown as SnapshotPayloadLike & Record<string, unknown>;
    if (built.student_id !== studentId || payload.student?.id !== studentId) throw new Error('Snapshot does not belong to the requested student');
    const snapshot = await this.writeSnapshot(built);
    return { snapshot, components: resultComponents(payload) };
  }

  /** Immutable, versioned: unchanged result reuses the latest version; changed marks insert version + 1. Never updates a row. */
  private async writeSnapshot(built: { student_id: string; session_id: string; term_id: string; grading_scale_id: string; payload: Record<string, unknown> }) {
    const fp = snapshotFingerprint(built.grading_scale_id, built.payload);
    for (let attempt = 0; attempt < 3; attempt++) {
      const latest = await this.db.resultSnapshot.findFirst({
        where: { student_id: built.student_id, session_id: built.session_id, term_id: built.term_id }, orderBy: { version: 'desc' },
      });
      if (latest && snapshotFingerprint(latest.grading_scale_id, latest.payload) === fp) {
        return { id: latest.id as string, version: latest.version as number, created: false, grading_scale_id: latest.grading_scale_id as string };
      }
      try {
        const row = await this.db.resultSnapshot.create({
          data: {
            student_id: built.student_id, session_id: built.session_id, term_id: built.term_id, grading_scale_id: built.grading_scale_id,
            payload: built.payload, version: (latest?.version ?? 0) + 1, generated_at: new Date(String(built.payload.generated_at)),
          },
        });
        return { id: row.id as string, version: row.version as number, created: true, grading_scale_id: built.grading_scale_id };
      } catch (e) {
        if ((e as { code?: string }).code !== 'P2002' || attempt === 2) throw e; // concurrent writer took that version: re-read
      }
    }
    throw new Error('unreachable');
  }

  // ---- send -------------------------------------------------------------------------------------

  async send(user: AuthUser, b: ReportSendDto) {
    if (b.confirm !== true) throw validation('Validation failed', [{ field: 'confirm', message: 'confirm must be true to send' }]);
    const resend = b.resend === true;
    if (resend && !b.student_ids?.length) throw validation('Validation failed', [{ field: 'student_ids', message: 'student_ids is required to resend' }]);

    // Everything is re-resolved here; nothing about recipients, numbers or marks comes from the client.
    const { term, sessionId, rows, includeSecondary } = await this.resolve(user, b);
    const template = await this.resultTemplate(b.template_id);

    const incomplete = rows.filter((r) => r.status === 'incomplete');
    const noNumber = rows.filter((r) => r.status === 'no_whatsapp_number');
    const alreadyRows = rows.filter((r) => r.status === 'already_sent');
    const readyRows = rows.filter((r) => r.status === 'ready');

    // Resend candidates: existing latest rows of already-processed messages.
    const resendTargets = resend
      ? rows.filter((r) => r.status === 'already_sent' || r.status === 'ready').flatMap((r) => r.recipients.filter((x) => x.existing).map((x) => ({ row: r, rec: x })))
      : [];
    const resendable = resendTargets.filter((t) => RESENDABLE.has(t.rec.existing!.status));
    const inProgress = resendTargets.length - resendable.length;
    if (resendable.length && user.role === 'teacher') {
      const ids = [...new Set(resendable.map((t) => t.rec.existing!.batch_id))];
      const batches: any[] = await this.db.messageBatch.findMany({ where: { id: { in: ids } }, select: { id: true, created_by: true } });
      if (batches.some((x) => x.created_by !== user.id)) throw forbidden('Only the sender or an administrator can resend these results');
    }

    const skippedIncomplete: { student_id: string; admission_no: string; missing_subjects: Missing[] }[] =
      incomplete.map((r) => ({ student_id: r.student.id, admission_no: r.student.admission_no, missing_subjects: r.missing }));
    const sendRows = readyRows; // students with at least one recipient without a row yet
    const resendIds = new Set(resendable.map((t) => t.row.student.id));
    if (!sendRows.length && !resendable.length && !alreadyRows.length) {
      throw validation('No complete results to send', [{ field: 'student_ids', message: `incomplete=${incomplete.length}, no_whatsapp_number=${noNumber.length}` }]);
    }

    // One student at a time: snapshot + message built from that student alone.
    const items: EnqueueItem[] = [];
    const snapshots: { student_id: string; snapshot_id: string; version: number; new_version: boolean }[] = [];
    const built = new Map<string, BuiltMessage>();
    const buildFor = async (r: Row) => {
      if (built.has(r.student.id)) return built.get(r.student.id)!;
      const m = await this.buildReportMessage(r.student.id, term.id);
      if (!m) { skippedIncomplete.push({ student_id: r.student.id, admission_no: r.student.admission_no, missing_subjects: r.missing }); return null; }
      built.set(r.student.id, m);
      snapshots.push({ student_id: r.student.id, snapshot_id: m.snapshot.id, version: m.snapshot.version, new_version: m.snapshot.created });
      return m;
    };
    for (const r of sendRows) {
      const m = await buildFor(r);
      if (!m) continue;
      for (const rec of r.recipients.filter((x) => !x.existing)) {
        items.push({
          studentId: r.student.id, guardianId: rec.id, toE164: rec.e164, templateId: template.id,
          payload: { components: m.components, snapshot_id: m.snapshot.id, snapshot_version: m.snapshot.version },
          contentId: term.id, termOrDate: term.id,
        });
      }
    }

    const audienceMeta = {
      type: 'report', class_id: b.class_id, section_id: b.section_id, term_id: term.id, student_ids: b.student_ids ?? null,
      include_secondary_guardians: includeSecondary, resend,
    };
    let batchId: string | null = null, created = 0, skippedDuplicates = 0;
    if (items.length) {
      const res = await this.outbox.enqueueBatch('report', items, { createdBy: user.id, audience: audienceMeta, sessionId, termId: term.id });
      batchId = res.batch_id; created = res.created; skippedDuplicates = res.skipped_duplicates;
    }

    const resentBatches = new Set<string>();
    let resent = 0;
    for (const t of resendable) {
      const m = await buildFor(t.row);
      if (!m) continue;
      const ex = t.rec.existing!;
      if (ex.snapshot_id !== m.snapshot.id) {
        // Marks changed since the last send: the resend must carry the new result. The old row is already final, so
        // updating its payload before the copy is made cannot race with the worker.
        await this.db.messageOutbox.updateMany({
          where: { id: ex.id, status: { in: [...RESENDABLE] } },
          data: { payload: { ...ex.payload, components: m.components, snapshot_id: m.snapshot.id, snapshot_version: m.snapshot.version } },
        });
      }
      await this.outbox.resend(ex.id, user);
      resentBatches.add(ex.batch_id); resent++;
    }

    const fallback = alreadyRows.flatMap((r) => r.recipients.map((x) => x.existing?.batch_id)).find(Boolean) ?? null;
    const id = batchId ?? [...resentBatches][0] ?? fallback;
    if (!id) throw validation('No complete results to send', [{ field: 'student_ids', message: 'every selected result is incomplete' }]);

    const skippedNoNumber = noNumber.map((r) => ({
      student_id: r.student.id, admission_no: r.student.admission_no,
      guardian_id: r.display?.id ?? null, whatsapp_masked: r.display ? maskPhone(r.display.raw) : null,
    }));
    const alreadyCount = alreadyRows.filter((r) => !resendIds.has(r.student.id)).length;
    const report = {
      created, resent, already_sent: alreadyCount, skipped_incomplete: skippedIncomplete.length, skipped_no_number: skippedNoNumber.length,
    };
    await this.audit.record({
      actor: user.id, action: resend ? 'report.resend' : 'report.send', entityType: 'message_batch', entityId: id,
      after: {
        batch_id: id, ...audienceMeta, ...report, skipped_duplicates: skippedDuplicates,
        snapshot_ids: snapshots.map((s) => s.snapshot_id), new_snapshot_versions: snapshots.filter((s) => s.new_version).length,
        skipped_incomplete_students: skippedIncomplete.map((s) => s.student_id),
        skipped_no_number_guardians: skippedNoNumber, // numbers are masked to the last 4 digits; no marks are ever audited
      },
    });

    const meta = await this.db.messageBatch.findUnique({ where: { id } });
    return {
      id, kind: 'report' as const, created_by: meta?.created_by ?? user.id, created_at: meta?.created_at ?? new Date(),
      counts: await this.outbox.counts(id),
      batch_ids: [...new Set([...(batchId ? [batchId] : []), ...resentBatches])],
      skipped_duplicates: skippedDuplicates,
      ...report,
      resend_in_progress: inProgress,
      snapshots,
      skipped_incomplete_students: skippedIncomplete,
      skipped_no_number_recipients: skippedNoNumber,
    };
  }
}
