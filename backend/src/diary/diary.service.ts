import { Injectable } from '@nestjs/common';
import { fromDb, toDb } from '../attendance/dates';
import { AuditService } from '../audit/audit.service';
import { ApiError, FieldError } from '../common/errors/api-error';
import { paginate, skipTake } from '../common/http/pagination';
import { Prisma, Tx } from '../tenancy/prisma-client';
import { RequestContext } from '../tenancy/request-context';
import { TeacherScopeService } from '../tenancy/teacher-scope.service';
import { TenantTx } from '../tenancy/tenant-tx';
import { DiaryCreateDto, DiaryLineDto, DiaryListQuery, DiaryPatchDto } from './diary.dto';

/** A line as stored in diary_versions.lines. */
export interface DiaryLine { subject_id: string; subject_name: string; homework: string; notes: string | null; deadline: string | null }
export interface EntryRow {
  id: string; sectionId: string; date: Date; version: number; lastSentVersion: number | null; createdBy: string; updatedAt: Date;
}

const NOT_FOUND = 'Diary not found';

/** One diary per section and day, with a line per subject. Every edit is a new version; old versions are kept as they were. */
@Injectable()
export class DiaryService {
  constructor(private readonly tx: TenantTx, private readonly ctx: RequestContext, private readonly scope: TeacherScopeService, private readonly audit: AuditService) {}

  list(q: DiaryListQuery) {
    return this.tx.run(async (db) => {
      if (q.sectionId) await this.scope.assertSection(q.sectionId);
      const own = await this.scope.sectionIds();
      const where: Prisma.DiaryEntryWhereInput = {
        deletedAt: null, ...(q.sectionId ? { sectionId: q.sectionId } : own ? { sectionId: { in: own } } : {}),
        date: { ...(q.date ? { equals: toDb(q.date) } : {}), ...(q.from ? { gte: toDb(q.from) } : {}), ...(q.to ? { lte: toDb(q.to) } : {}) },
      };
      const total = await db.diaryEntry.count({ where });
      const rows = await db.diaryEntry.findMany({ where, orderBy: [{ date: 'desc' }, { sectionId: 'asc' }], ...skipTake(q) });
      return paginate(await this.views(db, rows), total, q);
    });
  }

  get(id: string) {
    return this.tx.run(async (db) => this.view(db, await this.load(db, id)));
  }

  create(b: DiaryCreateDto) {
    return this.tx.run(async (db) => {
      const auth = this.ctx.auth!, schoolId = auth.schoolId!;
      await this.scope.assertSection(b.section_id);
      const names = await this.subjects(db, b.section_id, b.date);
      const lines = await this.merge(b.section_id, b.date, names, [], b.lines);
      if (await db.diaryEntry.findFirst({ where: { sectionId: b.section_id, date: toDb(b.date), deletedAt: null }, select: { id: true } })) throw exists();
      let e: EntryRow;
      try {
        e = await db.diaryEntry.create({ data: { schoolId, sectionId: b.section_id, date: toDb(b.date), createdBy: auth.userId, createdByName: auth.displayName ?? null } });
      } catch (err) {
        if ((err as { code?: string }).code === 'P2002') throw exists(); // two teachers started the same day at once
        throw err;
      }
      await this.addVersion(db, e.id, 1, lines);
      await this.audit.log('diary.create', 'diary', e.id, { after: { section_id: b.section_id, date: b.date, version: 1, subjects: lines.map((l) => l.subject_name) } });
      return this.view(db, e);
    });
  }

  update(id: string, b: DiaryPatchDto) {
    return this.tx.run(async (db) => {
      const e = await this.lock(db, id), date = fromDb(e.date);
      if (b.base_version !== undefined && b.base_version !== e.version) throw ApiError.conflict('Someone else has changed this diary. Open it again to see the latest version');
      const before = await this.lines(db, e), names = await this.subjects(db, e.sectionId, date);
      const lines = await this.merge(e.sectionId, date, names, before, b.lines);
      if (same(lines, before)) return this.view(db, e); // nothing changed, so there is nothing new to send
      const next = await db.diaryEntry.update({ where: { id }, data: { version: e.version + 1 } });
      await this.addVersion(db, id, next.version, lines);
      await this.audit.log('diary.update', 'diary', id, { before: { version: e.version }, after: { version: next.version, subjects: lines.map((l) => l.subject_name) } });
      return this.view(db, next);
    });
  }

  remove(id: string): Promise<void> {
    return this.tx.run(async (db) => {
      const e = await this.lock(db, id);
      if (e.lastSentVersion !== null) throw ApiError.conflict('Parents have already been sent this diary, so it cannot be deleted. Edit it and send it again instead');
      const may = await this.editable(e.sectionId);
      if ((await this.lines(db, e)).some((l) => !may(l.subject_id))) throw ApiError.forbidden('This diary has homework for subjects you do not teach');
      await db.diaryEntry.update({ where: { id }, data: { deletedAt: new Date() } });
      await this.audit.log('diary.delete', 'diary', id, { before: { section_id: e.sectionId, date: fromDb(e.date), version: e.version } });
    });
  }

  versions(id: string) {
    return this.tx.run(async (db) => {
      await this.load(db, id);
      const rows = await db.diaryVersion.findMany({ where: { diaryId: id }, orderBy: { version: 'desc' } });
      return { data: rows.map((v) => ({ version: v.version, lines: asLines(v.lines), edited_by: v.editedBy, edited_at: v.editedAt.toISOString(), sent_at: v.sentAt?.toISOString() ?? null })) };
    });
  }

  // ------------------------------------------------------------------ shared with DiarySendingService

  /** The entry, 404 when there is none, 403 for a teacher of another section. */
  async load(db: Tx, id: string): Promise<EntryRow> {
    const e = await db.diaryEntry.findFirst({ where: { id, deletedAt: null } });
    if (!e) throw ApiError.notFound(NOT_FOUND);
    await this.scope.assertSection(e.sectionId);
    return e;
  }

  /** As load(), and holds the row until the transaction ends, so edits and sends of one diary take turns. */
  async lock(db: Tx, id: string): Promise<EntryRow> {
    await db.$queryRaw`SELECT id FROM diary_entries WHERE id = ${id}::uuid FOR UPDATE`;
    return this.load(db, id);
  }

  async lines(db: Tx, e: Pick<EntryRow, 'id' | 'version'>): Promise<DiaryLine[]> {
    return asLines((await db.diaryVersion.findFirstOrThrow({ where: { diaryId: e.id, version: e.version } })).lines);
  }

  /** The versions of a diary, the current one included, that say the same as it does now. */
  async sameAsNow(db: Tx, e: Pick<EntryRow, 'id' | 'version'>): Promise<Set<number>> {
    const all = await db.diaryVersion.findMany({ where: { diaryId: e.id } }), now = asLines(all.find((v) => v.version === e.version)!.lines);
    return new Set(all.filter((v) => same(asLines(v.lines), now)).map((v) => v.version));
  }

  // ------------------------------------------------------------------ inside

  private addVersion(db: Tx, diaryId: string, version: number, lines: DiaryLine[]) {
    const auth = this.ctx.auth!;
    return db.diaryVersion.create({ data: { schoolId: auth.schoolId!, diaryId, version, lines: lines as unknown as Prisma.InputJsonValue, editedBy: auth.userId, editedByName: auth.displayName ?? null } });
  }

  /** The class's subjects in their display order. 404 for an unknown section, 422 for a date outside the section's session. */
  private async subjects(db: Tx, sectionId: string, date: string): Promise<Map<string, string>> {
    const sec = await db.section.findFirst({ where: { id: sectionId, deletedAt: null }, include: { class: { include: { academicYear: true } } } });
    if (!sec) throw ApiError.notFound('Section not found');
    const y = sec.class.academicYear;
    if (date < fromDb(y.startDate) || date > fromDb(y.endDate)) throw ApiError.validation([{ field: 'date', code: 'outside_session', message: 'This date is outside the class\'s academic session' }]);
    const rows = await db.classSubject.findMany({ where: { classId: sec.classId, deletedAt: null, subject: { deletedAt: null } }, include: { subject: { select: { name: true } } }, orderBy: [{ displayOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }] });
    return new Map(rows.map((r) => [r.subjectId, r.subject.name]));
  }

  /** Which subjects of a section the caller may write: all for an admin or a whole-section teacher, else the assigned ones. */
  private async editable(sectionId: string): Promise<(subjectId: string) => boolean> {
    const s = await this.scope.resolve();
    const mine = s.assignments.filter((a) => a.sectionId === sectionId);
    if (s.unrestricted || mine.some((a) => a.subjectId === null)) return () => true;
    const ids = new Set(mine.map((a) => a.subjectId));
    return (id) => ids.has(id);
  }

  /**
   * The lines after an edit. A subject teacher replaces only their own lines: other subjects stay as they are, whether the
   * request repeats them or leaves them out, and changing one is refused.
   */
  private async merge(sectionId: string, date: string, names: Map<string, string>, before: DiaryLine[], wanted: DiaryLineDto[]): Promise<DiaryLine[]> {
    const may = await this.editable(sectionId), old = new Map(before.map((l) => [l.subject_id, l]));
    const errors: FieldError[] = [], out = new Map(before.filter((l) => !may(l.subject_id)).map((l) => [l.subject_id, l]));
    wanted.forEach((w, i) => {
      const prev = old.get(w.subject_id), name = names.get(w.subject_id) ?? prev?.subject_name;
      if (!name) { errors.push({ field: `lines.${i}.subject_id`, code: 'not_in_class', message: 'This class does not have this subject' }); return; }
      const line: DiaryLine = { subject_id: w.subject_id, subject_name: prev?.subject_name ?? name, homework: w.homework, notes: w.notes || null, deadline: w.deadline ?? null };
      if (!may(w.subject_id)) {
        if (!prev || !same([prev], [line])) throw ApiError.forbidden(`You are not assigned to ${name} in this section`);
        return;
      }
      if (line.deadline && line.deadline < date) errors.push({ field: `lines.${i}.deadline`, code: 'before_date', message: 'The hand-in date cannot be before the diary date' });
      out.set(w.subject_id, line);
    });
    if (errors.length) throw ApiError.validation(errors);
    if (!out.size) throw ApiError.validation([{ field: 'lines', code: 'empty', message: 'A diary needs homework for at least one subject' }]);
    const order = [...names.keys()], at = (id: string) => { const n = order.indexOf(id); return n < 0 ? order.length : n; };
    return [...out.values()].sort((a, b) => at(a.subject_id) - at(b.subject_id));
  }

  private async view(db: Tx, e: EntryRow) { return (await this.views(db, [e]))[0]; }

  private async views(db: Tx, rows: EntryRow[]) {
    const [sections, versions] = await Promise.all([
      db.section.findMany({ where: { id: { in: rows.map((r) => r.sectionId) } }, include: { class: { select: { name: true } } } }),
      db.diaryVersion.findMany({ where: { OR: rows.map((r) => ({ diaryId: r.id, version: r.version })) } }),
    ]);
    const label = new Map(sections.map((s) => [s.id, `${s.class.name}-${s.name}`])), lines = new Map(versions.map((v) => [v.diaryId, asLines(v.lines)]));
    return rows.map((e) => ({
      id: e.id, section_id: e.sectionId, section_label: label.get(e.sectionId) ?? '', date: fromDb(e.date), lines: lines.get(e.id) ?? [],
      version: e.version, last_sent_version: e.lastSentVersion, created_by: e.createdBy, updated_at: e.updatedAt.toISOString(),
    }));
  }
}

const exists = () => ApiError.conflict('This section already has a diary for this date. Open it and add your homework there');
const asLines = (v: unknown) => v as DiaryLine[];
const flat = (l: DiaryLine) => [l.subject_id, l.homework, l.notes, l.deadline];
/** Same homework, whatever the order; jsonb does not keep key order, so fields are compared one by one. */
const same = (a: DiaryLine[], b: DiaryLine[]) => {
  const text = (x: DiaryLine[]) => JSON.stringify(x.map(flat).sort((p, q) => (p[0]! < q[0]! ? -1 : 1)));
  return text(a) === text(b);
};
