import { Injectable } from '@nestjs/common';
import { schoolDate } from '../attendance/dates';
import { AuditService } from '../audit/audit.service';
import { HashService } from '../common/crypto/hash.service';
import { ApiError } from '../common/errors/api-error';
import { PdfFilesService } from '../pdf/pdf-files.service';
import { PdfService } from '../pdf/pdf.service';
import type { SectionRecipient } from '../students/guardians.service';
import type { Tx } from '../tenancy/prisma-client';
import { RequestContext } from '../tenancy/request-context';
import { TenantTx } from '../tenancy/tenant-tx';
import { EnqueueItem, EnqueueService, isE164, isRevivable, noticeKey, PDF_NOT_MADE } from '../whatsapp/enqueue.service';
import type { Lang } from '../whatsapp/templates.registry';
import { noticePdfVariables, noticeVariables } from '../whatsapp/variables';
import { Audience, AudienceService } from './audience.service';
import type { AudienceDto, AudienceType, NoticePreviewDto, NoticeSendDto } from './notices.dto';
import { NoticeRow, NoticesService } from './notices.service';

export type Disposition = 'will_send' | 'already_sent' | 'send_failed' | 'same_family' | 'skipped_no_consent' | 'skipped_invalid_number' | 'skipped_opted_out';
interface Person { r: SectionRecipient; key: string; disposition: Disposition; /** The language of the text this parent gets. */ lang: Lang; via: string | null; /** The message of this notice to this number, if there is one. */ messageId: string | null }
interface Plan { notice: NoticeRow; audience: Audience; school: string; people: Person[]; langs: Lang[]; willSend: number }

const FILE_NAME: Record<Lang, string> = { en: 'Notice.pdf', ur: 'اطلاع.pdf' };

@Injectable()
export class NoticeSendingService {
  constructor(
    private readonly tx: TenantTx, private readonly ctx: RequestContext, private readonly notices: NoticesService, private readonly audience: AudienceService, private readonly hash: HashService,
    private readonly pdfs: PdfService, private readonly files: PdfFilesService, private readonly queue: EnqueueService, private readonly audit: AuditService,
  ) {}

  preview(id: string, a: NoticePreviewDto) {
    return this.tx.run(async (db) => {
      const p = await this.plan(db, await this.notices.load(db, id), a), n = (d: Disposition) => p.people.filter((x) => x.disposition === d).length;
      const going = p.people.filter((x) => x.disposition === 'will_send');
      return {
        notice_id: id, template_name: p.notice.asPdf ? ('school_notice_pdf' as const) : ('school_notice' as const),
        counts: {
          students: p.people.length, will_send: going.length, already_sent: n('already_sent'), send_failed: n('send_failed'), same_family: n('same_family'), skipped: p.people.filter((x) => x.disposition.startsWith('skipped')).length,
          en: going.filter((x) => x.lang === 'en').length, ur: going.filter((x) => x.lang === 'ur').length,
        },
        recipients: p.people.map(({ r, disposition, via, messageId }) => ({
          student: {
            id: r.studentId, admission_no: r.admissionNo, name: r.name, class_name: r.className, section_name: r.sectionName, section_id: r.sectionId, roll_no: r.rollNo,
            whatsapp_opt_in: r.optedIn, whatsapp_number_masked: r.whatsappMasked,
          },
          recipient_masked: r.whatsappMasked, disposition, family_id: via, sent_via_student_id: disposition === 'same_family' ? via : null, last_message_id: messageId,
        })),
      };
    });
  }

  /** As for results: check, draw the PDFs outside any transaction, then check again under a lock and queue the messages. */
  async send(id: string, q: NoticeSendDto) {
    const first = await this.tx.run(async (db) => this.confirmed(await this.plan(db, await this.notices.load(db, id), q.audience), q));
    const refs = new Map<Lang, string>();
    if (first.notice.asPdf) for (const lang of first.langs) {
      const pdf = await this.pdfs.notice({ school: first.school, lang, date: schoolDate(new Date()), ...text(first.notice, lang) });
      try { refs.set(lang, await this.files.store(this.ctx.auth!.schoolId!, 'notice', pdf)); } catch { throw ApiError.upstream('The notice could not be stored. Nothing was sent. Try again'); }
    }

    return this.tx.run(async (db) => {
      const now = this.confirmed(await this.plan(db, await this.notices.lock(db, id), q.audience), q), { notice, audience } = now;
      if (content(notice) !== content(first.notice) || (notice.asPdf && now.langs.some((l) => !refs.has(l)))) throw ApiError.conflict('The notice changed while it was being prepared. Check it and send again');
      const items = now.people.filter((p) => p.disposition !== 'same_family').map((p): EnqueueItem => {
        const t = text(notice, p.lang), base = { studentId: p.r.studentId, idempotencyKey: p.key, language: p.lang };
        return notice.asPdf
          ? { ...base, templateName: 'school_notice_pdf', variables: noticePdfVariables({ school: now.school, title: t.title }), media: { ref: refs.get(p.lang) ?? PDF_NOT_MADE, filename: FILE_NAME[p.lang] } }
          : { ...base, templateName: 'school_notice', variables: noticeVariables({ school: now.school, title: t.title, text: t.body }) };
      });
      const r = await this.queue.enqueue({
        kind: 'notice', label: `${notice.title}, ${audience.label}`,
        ref: { notice_id: id, audience_type: audience.type, audience_ref: audience.ref, ...(audience.type === 'section' ? { section_id: audience.ref } : {}) }, items,
      }, { db });
      const at = new Date(), me = this.ctx.auth!.userId;
      // Until the approval workflow exists, the person who sends a notice is the one who approves it.
      await db.notice.update({ where: { id }, data: { status: 'sent', sentAt: at, audienceType: audience.type, audienceRef: audience.ref, approvedBy: notice.approvedBy ?? me, approvedAt: notice.approvedAt ?? at } });
      const counts = { queued: r.queued, skipped: r.skipped, duplicates: r.duplicates };
      await this.audit.log('notice.send', 'message_batch', r.batch_id, { after: { notice_id: id, title: notice.title, audience_type: audience.type, audience_ref: audience.ref, ...counts } });
      return { batch_id: r.batch_id, ...counts };
    });
  }

  private confirmed(p: Plan, q: NoticeSendDto): Plan {
    if (p.willSend === q.confirm_recipient_count) return p;
    if (!p.willSend && p.people.some((x) => x.disposition === 'already_sent')) throw ApiError.conflict('These parents have already been sent this notice');
    if (!p.willSend && p.people.some((x) => x.disposition === 'send_failed')) throw ApiError.conflict('This notice could not be delivered to these parents. Retry the failed messages instead');
    throw ApiError.conflict(`The number of parents changed: this notice would now go to ${p.willSend}. Check the list and send again`);
  }

  /**
   * One message per WhatsApp number, given to the first child by name whose parent agreed. The key holds the number (hashed), not
   * the child, so a family is not sent the same notice again through a sibling or a second audience. Parents who cannot be
   * messaged keep a key per child, so each one shows in the batch as skipped with the reason.
   */
  private async plan(db: Tx, notice: NoticeRow, a: AudienceDto | NoticePreviewDto | undefined): Promise<Plan> {
    if (notice.status === 'pending_approval' || notice.status === 'rejected') throw ApiError.conflict('This notice has not been approved');
    const audience = await this.audience.check(db, a?.audience_type || a?.audience_ref ? a : { audience_type: notice.audienceType as AudienceType | null, audience_ref: notice.audienceRef });
    const { school, lang: schoolLang } = await this.pdfs.school(db, this.ctx.auth!.schoolId!);
    const recipients = await this.audience.recipients(db, audience);

    const leader = new Map<string, string>();
    for (const r of recipients) if (canGet(r) && !leader.has(r.whatsappE164!)) leader.set(r.whatsappE164!, r.studentId);
    const keys = new Map([...leader.keys()].map((e) => [e, noticeKey(this.hash, notice.id, e)]));
    const sent = new Map((await db.message.findMany({ where: { idempotencyKey: { in: [...keys.values()] } }, select: { id: true, idempotencyKey: true, status: true, errorCode: true, sendStartedAt: true } })).map((m) => [m.idempotencyKey, m]));
    const people = recipients.map((r): Person => {
      const lang = notice.translationBody ? r.preferredLanguage ?? schoolLang : (notice.language as Lang);
      const via = r.whatsappE164 ? leader.get(r.whatsappE164) ?? null : null;
      if (via && via !== r.studentId) return { r, key: '', disposition: 'same_family', lang, via, messageId: null };
      if (!via) return { r, key: `notice:${notice.id}:${r.studentId}`, disposition: whyNot(r), lang, via, messageId: null };
      const key = keys.get(r.whatsappE164!)!, old = sent.get(key);
      return { r, key, disposition: !old || isRevivable(old) ? 'will_send' : old.status === 'failed' ? 'send_failed' : 'already_sent', lang, via, messageId: old?.id ?? null };
    });
    const going = people.filter((p) => p.disposition === 'will_send');
    return { notice, audience, school, people, langs: [...new Set(going.map((p) => p.lang))], willSend: going.length };
  }
}

const canGet = (r: SectionRecipient) => r.eligible && isE164(r.whatsappE164);
const whyNot = (r: SectionRecipient): Disposition => (!isE164(r.whatsappE164) ? 'skipped_invalid_number' : r.optedOutByStop ? 'skipped_opted_out' : 'skipped_no_consent');
const text = (n: NoticeRow, lang: Lang) => (lang !== n.language && n.translationBody ? { title: n.translationTitle ?? n.title, body: n.translationBody } : { title: n.title, body: n.body });
const content = (n: NoticeRow) => JSON.stringify([n.title, n.body, n.language, n.translationTitle, n.translationBody, n.asPdf]);
