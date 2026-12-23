import { Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { ApiError } from '../common/errors/api-error';
import { GradingService } from '../grading/grading.service';
import type { Tx } from '../tenancy/prisma-client';
import { RequestContext } from '../tenancy/request-context';
import { TenantTx } from '../tenancy/tenant-tx';
import { incompleteResults, TermNo } from './errors';
import { loadMarks, loadMax, loadSection, missingCells } from './section-data';

export interface PublicationStatusView { status: 'draft' | 'complete' | 'published'; version: number; published_at: string | null; published_by: string | null; scheme_id: string | null }
export interface Actor { id: string | null; role: string | null; name: string | null }
export interface LockArgs {
  sectionId: string; termNo: TermNo;
  /** Needed under SystemTx (jobs); inside a tenant transaction it must equal the caller's school. */
  schoolId?: string;
  /** Needed under SystemTx; defaults to the authenticated caller. */
  actor?: Actor;
}

/**
 * Publishing a section's term: locks the marks (database trigger plus service checks) and freezes the grading scheme in use.
 * History is kept in result_publications: unpublishing marks the row 'superseded' with the reason and opens a new draft row with
 * version + 1. Term 3 published implies Terms 1 and 2 published, because its result is made from their marks.
 */
@Injectable()
export class PublicationService {
  constructor(private readonly tx: TenantTx, private readonly ctx: RequestContext, private readonly audit: AuditService, private readonly grading: GradingService) {}

  private callerActor(): Actor { const a = this.ctx.auth; return { id: a?.userId ?? null, role: a?.role ?? null, name: a?.displayName ?? a?.email ?? null }; }

  // ---------------------------------------------------------------- reads
  /** The current row (draft or published) of a section's term, or null when it was never touched. */
  current(db: Tx, sectionId: string, termNo: number) {
    return db.resultPublication.findFirst({ where: { sectionId, termNo, status: { in: ['draft', 'published'] } } });
  }

  /**
   * Makes publishing, unpublishing, sending and marks entry of one section wait for each other until the transaction ends. Marks
   * entry takes it shared, so teachers never wait for one another. Take it before reading anything the decision depends on.
   */
  async lockSection(db: Tx, sectionId: string, mode: 'exclusive' | 'shared' = 'exclusive'): Promise<void> {
    const key = `publication:${sectionId}`;
    if (mode === 'shared') await db.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtext(${key}))`;
    else await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
  }

  async isPublished(db: Tx, sectionId: string, termNo: number): Promise<boolean> {
    return (await db.resultPublication.count({ where: { sectionId, termNo, status: 'published' } })) > 0;
  }

  /** `complete` tells a draft apart from a draft whose marks are all in (the caller usually knows it already). */
  async statusOf(db: Tx, sectionId: string, termNo: number, complete = false): Promise<PublicationStatusView> {
    const cur = await this.current(db, sectionId, termNo);
    if (cur) return this.view(cur, complete);
    const last = await db.resultPublication.aggregate({ where: { sectionId, termNo }, _max: { version: true } });
    return { status: complete ? 'complete' : 'draft', version: (last._max.version ?? 0) + 1, published_at: null, published_by: null, scheme_id: null };
  }

  private view(r: { status: string; version: number; publishedAt: Date | null; publishedBy: string | null; schemeId: string | null }, complete: boolean): PublicationStatusView {
    return {
      status: r.status === 'published' ? 'published' : complete ? 'complete' : 'draft', version: r.version,
      published_at: r.publishedAt ? r.publishedAt.toISOString() : null, published_by: r.publishedBy, scheme_id: r.status === 'published' ? r.schemeId : null,
    };
  }

  async completeness(db: Tx, sectionId: string, termNo: number) {
    const sec = await loadSection(db, sectionId);
    const max = await loadMax(db, sec.subjects.map((s) => s.classSubjectId), termNo);
    const marks = await loadMarks(db, sec.students.map((s) => s.enrollmentId), termNo);
    return { sec, ...missingCells(sec, marks, max) };
  }

  // ---------------------------------------------------------------- HTTP
  publish(sectionId: string, termNo: TermNo): Promise<PublicationStatusView> {
    return this.tx.run((db) => this.publishIn(db, { sectionId, termNo, schoolId: this.ctx.auth!.schoolId!, actor: this.callerActor(), source: 'admin' }));
  }

  unpublish(sectionId: string, termNo: TermNo, reason: string): Promise<PublicationStatusView> {
    return this.tx.run(async (db) => {
      const schoolId = this.ctx.auth!.schoolId!;
      const actor = this.callerActor();
      await this.lockSection(db, sectionId);
      const cur = await this.current(db, sectionId, termNo);
      if (!cur || cur.status !== 'published') {
        if (!(await db.section.findFirst({ where: { id: sectionId, deletedAt: null }, select: { id: true } }))) throw ApiError.notFound('Section not found');
        throw ApiError.conflict('This term is not published');
      }
      if (termNo !== 3 && (await this.isPublished(db, sectionId, 3))) throw ApiError.conflict(`Unpublish Term 3 first: its result adds up all three terms, so changing Term ${termNo} would change it`);
      const now = new Date();
      await db.resultPublication.update({ where: { id: cur.id }, data: { status: 'superseded', unpublishedAt: now, unpublishedBy: actor.id, unpublishedByName: actor.name, unpublishReason: reason.trim() } });
      const next = await db.resultPublication.create({ data: { schoolId, sectionId, termNo, version: cur.version + 1, status: 'draft' } });
      // Reports not yet with the parent carry the old marks, so none may leave or be retried. One that is on its way to WhatsApp
      // right now keeps its marker: the worker records it as sent, or, if WhatsApp refuses it, leaves it cancelled.
      const withdrawn = await db.$executeRaw`UPDATE messages m SET status = 'cancelled', error_code = 'RESULT_WITHDRAWN',
          send_started_at = CASE WHEN m.status = 'failed' THEN NULL ELSE m.send_started_at END FROM message_batches b
        WHERE b.school_id = m.school_id AND b.id = m.batch_id AND m.kind = 'result' AND (m.status = 'pending' OR (m.status = 'failed' AND m.error_code IS DISTINCT FROM 'DELIVERY_UNKNOWN'))
          AND b.ref->>'section_id' = ${sectionId} AND b.ref->>'term_no' = ${String(termNo)}`;
      await this.audit.log('results.unpublish', 'result_publication', cur.id, { before: { status: 'published', version: cur.version }, after: { status: 'draft', version: next.version, section_id: sectionId, section_label: await this.label(db, sectionId), term_no: termNo, messages_cancelled: withdrawn }, reason: reason.trim() });
      return this.view(next, (await this.completeness(db, sectionId, termNo)).missing.length === 0);
    });
  }

  // ---------------------------------------------------------------- for the sending task
  /**
   * Sending locks results: call this inside the send transaction before queuing messages for a section's term. It publishes the
   * term if it is not yet published (same checks as POST /exams/publish: every cell has a mark or ABS, else 422 incomplete_results)
   * and does nothing when it already is. Term 3 adds up all three terms, so publishing it also publishes (locks) Terms 1 and 2. Returns the publication, with its version.
   */
  lockOnSend(db: Tx, args: LockArgs): Promise<PublicationStatusView> {
    return this.publishIn(db, { sectionId: args.sectionId, termNo: args.termNo, schoolId: args.schoolId ?? this.ctx.auth?.schoolId ?? '', actor: args.actor ?? this.callerActor(), source: 'send' });
  }

  /** Same for every section of a class (all or nothing: one incomplete section fails the whole call). */
  async lockClassOnSend(db: Tx, args: { classId: string; termNo: TermNo; schoolId?: string; actor?: Actor }): Promise<Record<string, PublicationStatusView>> {
    const sections = await db.section.findMany({ where: { classId: args.classId, deletedAt: null }, select: { id: true }, orderBy: { name: 'asc' } });
    const out: Record<string, PublicationStatusView> = {};
    for (const s of sections) out[s.id] = await this.lockOnSend(db, { sectionId: s.id, termNo: args.termNo, schoolId: args.schoolId, actor: args.actor });
    return out;
  }

  /** For the people who read the activity log. */
  private async label(db: Tx, sectionId: string) {
    const s = await db.section.findFirst({ where: { id: sectionId }, select: { name: true, class: { select: { name: true } } } });
    return s ? `${s.class.name} ${s.name}` : null;
  }

  private async publishIn(db: Tx, a: { sectionId: string; termNo: TermNo; schoolId: string; actor: Actor; source: 'admin' | 'send' }): Promise<PublicationStatusView> {
    if (!a.schoolId) throw new Error('publish needs a school id');
    await this.lockSection(db, a.sectionId);
    if (a.termNo === 3) for (const termNo of [1, 2] as const) await this.publishIn(db, { ...a, termNo });
    const cur = await this.current(db, a.sectionId, a.termNo);
    if (cur?.status === 'published') return this.view(cur, true);
    const c = await this.completeness(db, a.sectionId, a.termNo);
    if (c.empty) throw incompleteResults('This section has no students or no subjects, so there is nothing to publish');
    if (c.noMax.length) throw incompleteResults(`Max marks are not set for ${c.noMax.map((s) => s.name).join(', ')}`);
    if (c.missing.length) throw incompleteResults(`${c.missing.length} mark${c.missing.length === 1 ? ' is' : 's are'} missing: every student needs a mark or ABS in every subject`, c.missing);
    const schemeId = await this.grading.freezeActive(db, a.schoolId);
    const now = new Date();
    const data = { status: 'published', schemeId, publishSource: a.source, publishedAt: now, publishedBy: a.actor.id, publishedByName: a.actor.name };
    let row;
    if (cur) row = await db.resultPublication.update({ where: { id: cur.id }, data });
    else {
      const last = await db.resultPublication.aggregate({ where: { sectionId: a.sectionId, termNo: a.termNo }, _max: { version: true } });
      row = await db.resultPublication.create({ data: { ...data, schoolId: a.schoolId, sectionId: a.sectionId, termNo: a.termNo, version: (last._max.version ?? 0) + 1 } });
    }
    await this.audit.log('results.publish', 'result_publication', row.id, { after: { section_id: a.sectionId, section_label: await this.label(db, a.sectionId), term_no: a.termNo, version: row.version, scheme_id: schemeId, source: a.source } },
      { schoolId: a.schoolId, actor: a.actor });
    return this.view(row, true);
  }
}
