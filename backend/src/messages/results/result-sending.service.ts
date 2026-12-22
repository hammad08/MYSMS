import { Injectable } from '@nestjs/common';
import { AuditService } from '../../audit/audit.service';
import { ApiError } from '../../common/errors/api-error';
import { incompleteResults, TermNo } from '../../exams/errors';
import { PublicationService } from '../../exams/publication.service';
import { PdfFilesService } from '../../pdf/pdf-files.service';
import { PdfService } from '../../pdf/pdf.service';
import type { ReportCardInput } from '../../pdf/layouts/report-card';
import { FinalResult, ResultsService, SectionComputation, StudentResultView } from '../../results/results.service';
import { GuardiansService, SectionRecipient } from '../../students/guardians.service';
import type { Tx } from '../../tenancy/prisma-client';
import { RequestContext } from '../../tenancy/request-context';
import { TenantTx } from '../../tenancy/tenant-tx';
import { EnqueueItem, EnqueueService } from '../../whatsapp/enqueue.service';
import type { Lang } from '../../whatsapp/templates.registry';
import { resultVariables } from '../../whatsapp/variables';
import { ResultPreviewDto, ResultSendDto } from './result-sending.dto';

export type Blocker = 'incomplete_marks' | 'section_incomplete' | 'no_consent' | 'invalid_number' | 'opted_out_stop';
interface LastMessage { id: string; status: string; error_code: string | null }
interface Loaded {
  comp: SectionComputation; published: boolean; sectionReady: boolean; recipients: Map<string, SectionRecipient>;
  /** Report card data per child, complete results only. */ cards: Map<string, ReportCardInput>; last: Map<string, LastMessage>;
}

const E164 = /^\+[1-9][0-9]{7,14}$/;
const FILE_NAME: Record<Lang, (term: number) => string> = { en: (t) => `Report card term ${t}.pdf`, ur: (t) => `رپورٹ کارڈ ٹرم ${t}.pdf` };
/** Uploads at the same time. Drawing itself is one at a time. */
const PARALLEL = 4;

/** The result a parent is told: the three-term one for Term 3, as on the report card's last line. */
function verdict(r: StudentResultView): { outcome: 'PASS' | 'FAIL' | null; percentage: string | null } {
  return r.term_no === 3 ? { outcome: r.cumulative_outcome, percentage: r.cumulative_percentage } : { outcome: r.outcome, percentage: r.percentage };
}
/** One message per child, session, term and published version: a corrected result is a new message, a repeated tap is not. */
export const resultKey = (studentId: string, sessionId: string, term: TermNo, version: number) => `result:${sessionId}:${term}:v${version}:${studentId}`;

@Injectable()
export class ResultSendingService {
  constructor(
    private readonly tx: TenantTx, private readonly ctx: RequestContext, private readonly results: ResultsService, private readonly publications: PublicationService,
    private readonly guardians: GuardiansService, private readonly pdfs: PdfService, private readonly files: PdfFilesService, private readonly queue: EnqueueService, private readonly audit: AuditService,
  ) {}

  private get schoolId() { return this.ctx.auth!.schoolId!; }

  private async load(db: Tx, q: ResultPreviewDto): Promise<Loaded> {
    const comp = await this.results.computeSection(db, q.section_id, q.term_no, this.schoolId);
    if (comp.sec.academicYearId !== q.session_id) throw ApiError.validation([{ field: 'session_id', code: 'mismatch', message: 'This section belongs to another session' }]);
    const recipients = new Map((await this.guardians.listSectionRecipients(db, q.section_id)).map((r) => [r.studentId, r]));
    const { school, lang } = await this.pdfs.school(db, this.schoolId);
    const fathers = new Map((await db.student.findMany({ where: { id: { in: comp.students.map((s) => s.student.id) } }, select: { id: true, fatherName: true } })).map((s) => [s.id, s.fatherName]));
    const cards = new Map(this.results.finalsOf(comp).map((result: FinalResult) => {
      const id = result.student.id;
      return [id, { school, fatherName: fathers.get(id)!, lang: recipients.get(id)?.preferredLanguage ?? lang, result }];
    }));
    const keys = new Map(comp.students.map((s) => [resultKey(s.student.id, q.session_id, q.term_no, comp.publication.version), s.student.id]));
    const sent = await db.message.findMany({ where: { idempotencyKey: { in: [...keys.keys()] } }, select: { id: true, idempotencyKey: true, status: true, errorCode: true } });
    const published = comp.publication.status === 'published';
    const sectionReady = published || (await this.publications.completeness(db, q.section_id, q.term_no).then((c) => !c.empty && !c.noMax.length && !c.missing.length));
    return { comp, published, sectionReady, recipients, cards, last: new Map(sent.map((m) => [keys.get(m.idempotencyKey)!, { id: m.id, status: m.status, error_code: m.errorCode }])) };
  }

  private blockers(l: Loaded, studentId: string): Blocker[] {
    const r = l.recipients.get(studentId), out: Blocker[] = [];
    if (!l.cards.has(studentId)) out.push('incomplete_marks');
    else if (!l.sectionReady) out.push('section_incomplete');
    if (!r?.guardianId || !r.whatsappE164 || !E164.test(r.whatsappE164)) out.push('invalid_number');
    else if (r.optedOutByStop) out.push('opted_out_stop');
    else if (!r.optedIn) out.push('no_consent');
    return out;
  }

  preview(q: ResultPreviewDto) {
    return this.tx.run(async (db) => {
      const l = await this.load(db, q), { lang: schoolLang } = await this.pdfs.school(db, this.schoolId);
      const recipients = l.comp.students.map((s) => {
        const id = s.student.id, r = l.recipients.get(id), blockers = this.blockers(l, id), v = verdict(s), ready = l.cards.has(id), last = l.last.get(id);
        return {
          student: s.student, result_status: ready ? ('complete' as const) : ('incomplete' as const), outcome: (ready ? v.outcome : null) ?? ('n/a' as const), percentage: ready ? v.percentage : null,
          recipient_masked: r?.whatsappMasked ?? '', consent: !!r?.optedIn && !r.optedOutByStop, number_valid: !blockers.includes('invalid_number'),
          language: r?.preferredLanguage ?? schoolLang, selectable: blockers.length === 0, blockers, last_status: last?.status ?? null, last_message_id: last?.id ?? null,
        };
      });
      const can = recipients.filter((r) => r.selectable);
      return {
        section_id: q.section_id, term_no: q.term_no, locked: l.published, will_lock_on_send: !l.published, recipients,
        counts: { total: recipients.length, selectable: can.length, blocked: recipients.length - can.length, en: can.filter((r) => r.language === 'en').length, ur: can.filter((r) => r.language === 'ur').length },
      };
    });
  }

  /**
   * 1. Read the results and check that they may go out. 2. Draw and store one PDF per child, outside any transaction.
   * 3. In one transaction: read everything again, stop if it changed while the PDFs were drawn, publish (lock) the term, queue the messages.
   * A failure before step 3 leaves no trace but unused PDFs, which the clean-up deletes.
   */
  async send(q: ResultSendDto) {
    const first = await this.tx.run(async (db) => { const l = await this.load(db, q); return { l, chosen: this.choose(l, q) }; });
    const draw = first.chosen.filter((id) => this.needsPdf(first.l, id));
    const refs = await this.store(draw.map((id) => first.l.cards.get(id)!));

    return this.tx.run(async (db) => {
      // Two admins sending the same section take turns here; the second finds the messages already queued.
      await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${q.section_id}:${q.term_no}`}))`;
      const now = await this.load(db, q), chosen = this.choose(now, q);
      const same = now.comp.publication.version === first.l.comp.publication.version && chosen.join() === first.chosen.join()
        && chosen.every((id) => snapshot(now.cards.get(id)!) === snapshot(first.l.cards.get(id)!));
      if (!same) throw ApiError.conflict('The results changed while the report cards were being made. Check them and send again');
      const publication = await this.publications.lockOnSend(db, { sectionId: q.section_id, termNo: q.term_no });
      const items = chosen.map((id): EnqueueItem => {
        const card = now.cards.get(id)!, s = card.result.student, v = verdict(card.result);
        return {
          studentId: id, idempotencyKey: resultKey(id, q.session_id, q.term_no, publication.version), templateName: 'result_report', language: card.lang,
          variables: resultVariables({ school: card.school, term: q.term_no, student: s.name, className: s.class_name, section: s.section_name, outcome: v.outcome!, percentage: v.percentage!, language: card.lang }),
          media: { ref: refs.get(id) ?? NOT_MADE, filename: FILE_NAME[card.lang](q.term_no) },
        };
      });
      const { sec } = now.comp;
      const r = await this.queue.enqueue({
        kind: 'result', label: `${sec.className}-${sec.sectionName}, Term ${q.term_no}`,
        ref: { section_id: q.section_id, session_id: q.session_id, term_no: q.term_no, version: publication.version }, items,
      }, { db });
      await this.audit.log('results.send', 'message_batch', r.batch_id, { after: { section_id: q.section_id, term_no: q.term_no, version: publication.version, published_now: !now.published, queued: r.queued, skipped: r.skipped, duplicates: r.duplicates } });
      return { batch_id: r.batch_id, queued: r.queued, skipped: r.skipped, duplicates: r.duplicates };
    });
  }

  /**
   * Children to send to, in roll order. With no list: everyone whose result is ready, so parents without consent or a number appear
   * in the batch as skipped, with the reason. A child named in the list must have a ready result.
   */
  private choose(l: Loaded, q: ResultSendDto): string[] {
    if (!l.published && !q.confirm_lock) throw ApiError.conflict('Sending publishes these results and locks the marks. Confirm this to send');
    const all = l.comp.students.map((s) => s.student.id);
    const wanted = q.student_ids ? new Set(q.student_ids) : null;
    if (wanted) {
      const strangers = [...wanted].filter((id) => !all.includes(id));
      if (strangers.length) throw ApiError.validation(strangers.map(() => ({ field: 'student_ids', code: 'other_section', message: 'A chosen student is not in this section' })));
      const notReady = l.comp.students.filter((s) => wanted.has(s.student.id) && !l.cards.has(s.student.id));
      if (notReady.length) throw incompleteResults(`Marks are missing for ${notReady.map((s) => s.student.name).join(', ')}`);
    }
    if (!l.sectionReady) throw incompleteResults('Some marks are missing in this section. Every student needs a mark or ABS in every subject before results are sent');
    const chosen = all.filter((id) => l.cards.has(id) && (!wanted || wanted.has(id)));
    if (!chosen.length) throw incompleteResults('No student in this section has a complete result to send');
    return chosen;
  }

  /** No PDF for a parent who cannot be messaged, or for a child whose message already exists. */
  private needsPdf(l: Loaded, id: string): boolean {
    if (this.blockers(l, id).length) return false;
    const m = l.last.get(id);
    return !m || m.status === 'skipped' || m.status === 'cancelled' || (m.status === 'failed' && m.error_code === 'MEDIA_ERROR');
  }

  private async store(cards: ReportCardInput[]): Promise<Map<string, string>> {
    const refs = new Map<string, string>(), waiting = [...cards], schoolId = this.schoolId;
    const work = async () => {
      for (let c = waiting.shift(); c; c = waiting.shift()) {
        const data = await this.pdfs.reportCard(c);
        try { refs.set(c.result.student.id, await this.files.store(schoolId, 'result', data)); } catch { throw ApiError.upstream('The report cards could not be stored. Nothing was sent. Try again'); }
        await new Promise((r) => setImmediate(r)); // lets other requests in between two drawings
      }
    };
    await Promise.all(Array.from({ length: PARALLEL }, work));
    return refs;
  }
}

/**
 * Stands in for the PDF of a message that is not going out. Should consent arrive in the moment between the two steps, the message
 * fails with MEDIA_ERROR, and sending again makes the PDF.
 */
const NOT_MADE = 'not-made';
/** Everything printed on the card. Publishing freezes the grading scheme, which may give it a new id but changes nothing on the card. */
const snapshot = (c: ReportCardInput) => JSON.stringify({ ...c, result: { ...c.result, publication: null, scheme: { ...c.result.scheme, id: null } } });
