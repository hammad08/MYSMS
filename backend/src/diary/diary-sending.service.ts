import { Injectable } from '@nestjs/common';
import { fromDb } from '../attendance/dates';
import { AuditService } from '../audit/audit.service';
import { ApiError } from '../common/errors/api-error';
import { longDate } from '../pdf/labels';
import { PdfFilesService } from '../pdf/pdf-files.service';
import { PdfService } from '../pdf/pdf.service';
import { GuardiansService, SectionRecipient } from '../students/guardians.service';
import type { Tx } from '../tenancy/prisma-client';
import { RequestContext } from '../tenancy/request-context';
import { TenantTx } from '../tenancy/tenant-tx';
import { EnqueueItem, EnqueueService, isE164, isRevivable, mayHaveArrived, PDF_NOT_MADE } from '../whatsapp/enqueue.service';
import type { Lang } from '../whatsapp/templates.registry';
import { diaryVariables } from '../whatsapp/variables';
import { DiarySendDto } from './diary.dto';
import { DiaryService, EntryRow } from './diary.service';

/** One message per child, diary and version: an edited diary may go out again, a repeated tap sends nothing. */
export const diaryKey = (diaryId: string, version: number, studentId: string) => `diary:${diaryId}:v${version}:${studentId}`;
const FILE_NAME: Record<Lang, (date: string) => string> = { en: (d) => `Diary ${d}.pdf`, ur: (d) => `ڈائری ${d}.pdf` };

interface Plan { entry: EntryRow; school: string; people: (SectionRecipient & { lang: Lang; key: string; needsPdf: boolean })[]; langs: Lang[] }

@Injectable()
export class DiarySendingService {
  constructor(
    private readonly tx: TenantTx, private readonly ctx: RequestContext, private readonly diary: DiaryService, private readonly guardians: GuardiansService,
    private readonly pdfs: PdfService, private readonly files: PdfFilesService, private readonly queue: EnqueueService, private readonly audit: AuditService,
  ) {}

  /** The diary page names no child, so one file per language serves the whole section. It is drawn between two transactions, as for results. */
  async send(id: string, q: DiarySendDto) {
    const first = await this.tx.run(async (db) => {
      const read = await this.diary.load(db, id);
      // Checked once: the second transaction below refuses any version but this one.
      if (q.version !== undefined && q.version !== read.version) throw ApiError.conflict('The diary was changed since you read it. Nothing was sent. Read it and send again');
      const plan = await this.plan(db, read, q);
      return { ...plan, lines: await this.diary.lines(db, plan.entry), sec: plan.people[0] };
    });
    const refs = new Map<Lang, string>(), date = fromDb(first.entry.date);
    for (const lang of first.langs) {
      const pdf = await this.pdfs.diary({
        school: first.school, lang, className: first.sec.className, sectionName: first.sec.sectionName, date,
        lines: first.lines.map((l) => ({ subject: l.subject_name, homework: l.homework, notes: l.notes, deadline: l.deadline })),
      });
      try { refs.set(lang, await this.files.store(this.ctx.auth!.schoolId!, 'diary', pdf)); } catch { throw ApiError.upstream('The diary could not be stored. Nothing was sent. Try again'); }
    }

    return this.tx.run(async (db) => {
      const entry = await this.diary.lock(db, id);
      // The worker must not start one of these messages between the check of what a parent has and the cancelling below.
      await db.$queryRaw`SELECT id FROM messages WHERE kind = 'diary' AND starts_with(idempotency_key, ${`diary:${id}:`}) ORDER BY id FOR UPDATE`;
      const now = await this.plan(db, entry, q), { version } = now.entry;
      if (version !== first.entry.version || now.langs.some((l) => !refs.has(l))) throw ApiError.conflict('The diary or the class changed while it was being prepared. Check it and send again');
      const items = now.people.map((p): EnqueueItem => ({
        studentId: p.studentId, idempotencyKey: p.key, templateName: 'daily_diary', language: p.lang,
        variables: diaryVariables({ school: now.school, student: p.name, className: p.className, section: p.sectionName, date: longDate(date, p.lang) }),
        media: { ref: refs.get(p.lang) ?? PDF_NOT_MADE, filename: FILE_NAME[p.lang](date) },
      }));
      const { sectionId } = now.entry, { className, sectionName } = now.people[0];
      const r = await this.queue.enqueue({ kind: 'diary', label: `${className} ${sectionName}, ${longDate(date, 'en')}`, ref: { diary_id: id, section_id: sectionId, date, version }, items }, { db });
      const queued = r.items.filter((i) => i.status === 'queued'), current = r.items.filter((i) => i.status !== 'skipped');
      let replaced = 0;
      if (queued.length || r.duplicates) await db.diaryEntry.update({ where: { id }, data: { lastSentVersion: version } });
      if (current.length) {
        // An older version that has not arrived must not follow this one: not one WhatsApp is refusing right now, and not by a retry.
        replaced = await db.$executeRaw`UPDATE messages m SET status = 'cancelled', error_code = 'REPLACED', send_started_at = CASE WHEN m.status = 'pending' THEN m.send_started_at END FROM message_batches b
          WHERE b.school_id = m.school_id AND b.id = m.batch_id AND m.kind = 'diary' AND (m.status = 'pending' OR (m.status = 'failed' AND m.error_code IS DISTINCT FROM 'DELIVERY_UNKNOWN'))
            AND b.ref->>'diary_id' = ${id} AND (b.ref->>'version')::int < ${version} AND m.student_id = ANY(${current.map((i) => i.student_id)}::uuid[]) AND NOT m.id = ANY(${current.map((i) => i.message_id)}::uuid[])`;
      }
      if (queued.length) await db.diaryVersion.updateMany({ where: { diaryId: id, version, sentAt: null }, data: { sentAt: new Date() } });
      const counts = { queued: r.queued, skipped: r.skipped, duplicates: r.duplicates };
      await this.audit.log('diary.send', 'message_batch', r.batch_id, { after: { diary_id: id, section_id: sectionId, date, version, replaced, ...counts } });
      return { batch_id: r.batch_id, ...counts };
    });
  }

  /** Who gets it. Parents who cannot be messaged stay in the list, so the batch shows them as skipped with the reason. */
  private async plan(db: Tx, entry: EntryRow, q: DiarySendDto): Promise<Plan> {
    const all = await this.guardians.listSectionRecipients(db, entry.sectionId), { school, lang } = await this.pdfs.school(db, this.ctx.auth!.schoolId!);
    if (q.student_ids) {
      const here = new Set(all.map((r) => r.studentId)), strangers = q.student_ids.filter((s) => !here.has(s));
      if (strangers.length) throw ApiError.validation(strangers.map(() => ({ field: 'student_ids', code: 'other_section', message: 'A chosen student is not in this section' })));
    }
    const chosen = q.student_ids ? all.filter((r) => q.student_ids!.includes(r.studentId)) : all;
    if (!chosen.length) throw ApiError.validation([{ field: 'student_ids', code: 'empty_section', message: 'This section has no students' }]);
    const rows = await db.message.findMany({
      where: { kind: 'diary', studentId: { in: chosen.map((r) => r.studentId) }, idempotencyKey: { startsWith: `diary:${entry.id}:` } },
      select: { studentId: true, idempotencyKey: true, status: true, errorCode: true, sendStartedAt: true },
    });
    const versions = await this.diary.sameAsNow(db, entry), told = new Map<string, { key: string; version: number }>(), waiting = new Set<string>();
    for (const m of rows) {
      const version = Number(m.idempotencyKey.split(':')[2].slice(1));
      if (version === entry.version && !isRevivable(m)) waiting.add(m.studentId);
      if (mayHaveArrived(m) && version > (told.get(m.studentId)?.version ?? 0)) told.set(m.studentId, { key: m.idempotencyKey, version });
    }
    const people = chosen.map((r) => {
      // Edited and edited back: a parent whose last diary said the same is not sent it again.
      const last = told.get(r.studentId), has = !!last && versions.has(last.version);
      return { ...r, lang: r.preferredLanguage ?? lang, key: has ? last.key : diaryKey(entry.id, entry.version, r.studentId), needsPdf: r.eligible && isE164(r.whatsappE164) && !has && !waiting.has(r.studentId) };
    });
    return { entry, school, people, langs: [...new Set(people.filter((p) => p.needsPdf).map((p) => p.lang))] };
  }
}
