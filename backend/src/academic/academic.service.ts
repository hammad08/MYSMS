import { assertUnchanged, lockId, removedSince } from '../common/http/changes';
import { Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { ApiError } from '../common/errors/api-error';
import { paginate, PaginationQuery, skipTake } from '../common/http/pagination';
import type { Tx } from '../tenancy/prisma-client';
import { RequestContext } from '../tenancy/request-context';
import { TeacherScopeService } from '../tenancy/teacher-scope.service';
import { TenantTx } from '../tenancy/tenant-tx';
import * as D from './academic.dto';

const day = (d: Date) => d.toISOString().slice(0, 10);
const toDate = (s: string) => new Date(`${s}T00:00:00.000Z`);
const sessionDto = (s: any) => ({ id: s.id, name: s.name, start_date: day(s.startDate), end_date: day(s.endDate), is_current: s.isCurrent });
const classDto = (c: any) => ({ id: c.id, session_id: c.academicYearId, name: c.name, display_order: c.displayOrder });
const sectionDto = (s: any) => ({ id: s.id, class_id: s.classId, class_name: s.class.name, name: s.name, student_count: null as number | null });
const subjectDto = (s: any) => ({ id: s.id, name: s.name, display_order: s.displayOrder });
const csDto = (c: any) => ({ id: c.id, class_id: c.classId, subject_id: c.subjectId, subject_name: c.subject.name, display_order: c.displayOrder });
const alive = { deletedAt: null } as const;

/**
 * Sessions (academic years), classes, sections, subjects and class_subjects. Admin writes; teachers read only, and a teacher's
 * section and class lists are limited to their assignments (TeacherScopeService). Every write is audited in its transaction.
 */
@Injectable()
export class AcademicService {
  constructor(private readonly tx: TenantTx, private readonly ctx: RequestContext, private readonly scope: TeacherScopeService, private readonly audit: AuditService) {}

  private get schoolId() { return this.ctx.auth!.schoolId!; }

  /** Rows still in use by something outside this task (students, marks...). Looks only at tables and columns that exist. */
  private async inUse(db: Tx, table: 'enrollments', column: 'section_id', id: string): Promise<boolean> {
    // table and column are compile-time constants (see the signature), so inlining them is safe.
    const cols = await db.$queryRawUnsafe<{ column_name: string }[]>(`SELECT column_name::text AS column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = '${table}' AND column_name IN ('${column}', 'deleted_at')`);
    if (!cols.some((c) => c.column_name === column)) return false;
    const where = cols.some((c) => c.column_name === 'deleted_at') ? 'AND deleted_at IS NULL' : '';
    const r = await db.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*)::bigint AS n FROM ${table} WHERE ${column} = $1::uuid ${where}`, id);
    return Number(r[0].n) > 0;
  }

  // ---------------------------------------------------------------- sessions
  listSessions(q: PaginationQuery) {
    return this.tx.run(async (db) => {
      const [rows, total] = await Promise.all([db.academicYear.findMany({ where: alive, orderBy: [{ startDate: 'desc' }, { id: 'asc' }], ...skipTake(q) }), db.academicYear.count({ where: alive })]);
      return paginate(rows.map(sessionDto), total, q);
    });
  }
  getSession(id: string) { return this.tx.run(async (db) => sessionDto(await this.must(await db.academicYear.findFirst({ where: { id, ...alive } }), 'Session'))); }

  createSession(dto: D.SessionWriteDto) {
    return this.tx.run(async (db) => {
      const sent = await this.sent(db, dto.id, (id) => db.academicYear.findFirst({ where: { id } }));
      if (sent) return sessionDto(sent);
      this.checkDates(dto.start_date, dto.end_date);
      const hasCurrent = (await db.academicYear.count({ where: { isCurrent: true, ...alive } })) > 0;
      const makeCurrent = dto.is_current === true || (dto.is_current === undefined && !hasCurrent);
      if (makeCurrent) await db.academicYear.updateMany({ where: { isCurrent: true, ...alive }, data: { isCurrent: false } });
      const row = await db.academicYear.create({ data: { ...(dto.id ? { id: dto.id } : {}), schoolId: this.schoolId, name: dto.name, startDate: toDate(dto.start_date), endDate: toDate(dto.end_date), isCurrent: makeCurrent } });
      await this.audit.log('session.create', 'session', row.id, { after: sessionDto(row) });
      return sessionDto(row);
    });
  }

  updateSession(id: string, dto: D.SessionPatchDto) {
    return this.tx.run(async (db) => {
      const cur = await this.must(await db.academicYear.findFirst({ where: { id, ...alive } }), 'Session');
      assertUnchanged(dto.base, sessionDto(cur), dto);
      this.checkDates(dto.start_date ?? day(cur.startDate), dto.end_date ?? day(cur.endDate));
      if (dto.is_current === false && cur.isCurrent) throw ApiError.conflict('Make another session current instead; one session must stay current');
      if (dto.is_current === true && !cur.isCurrent) await db.academicYear.updateMany({ where: { isCurrent: true, ...alive }, data: { isCurrent: false } });
      const row = await db.academicYear.update({ where: { id }, data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}), ...(dto.start_date ? { startDate: toDate(dto.start_date) } : {}), ...(dto.end_date ? { endDate: toDate(dto.end_date) } : {}),
        ...(dto.is_current === true ? { isCurrent: true } : {}),
      } });
      await this.audit.log(dto.is_current === true && !cur.isCurrent ? 'session.set_current' : 'session.update', 'session', id, { before: sessionDto(cur), after: sessionDto(row) });
      return sessionDto(row);
    });
  }

  deleteSession(id: string) {
    return this.tx.run(async (db) => {
      const cur = await this.must(await db.academicYear.findFirst({ where: { id, ...alive } }), 'Session');
      if (cur.isCurrent) throw ApiError.conflict('The current session cannot be deleted');
      if ((await db.class.count({ where: { academicYearId: id, ...alive } })) > 0) throw ApiError.conflict('Delete or move this session\'s classes first');
      await db.academicYear.update({ where: { id }, data: { deletedAt: new Date() } });
      await this.audit.log('session.delete', 'session', id, { before: sessionDto(cur) });
    });
  }

  // ---------------------------------------------------------------- classes
  private async classIdsInScope(): Promise<string[] | null> {
    const ids = await this.scope.sectionIds();
    if (ids === null) return null;
    return this.tx.run(async (db) => [...new Set((await db.section.findMany({ where: { id: { in: ids }, ...alive }, select: { classId: true } })).map((s) => s.classId))]);
  }

  async listClasses(q: D.ClassListQuery) {
    const classIds = await this.classIdsInScope();
    return this.tx.run(async (db) => {
      const where = { ...alive, ...(q.sessionId ? { academicYearId: q.sessionId } : {}), ...(classIds ? { id: { in: classIds } } : {}) };
      const [rows, total] = await Promise.all([db.class.findMany({ where, orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }, { id: 'asc' }], ...skipTake(q) }), db.class.count({ where })]);
      return paginate(rows.map(classDto), total, q);
    });
  }

  async getClass(id: string) {
    const classIds = await this.classIdsInScope();
    if (classIds && !classIds.includes(id)) throw ApiError.forbidden('You are not assigned to this class');
    return this.tx.run(async (db) => classDto(await this.must(await db.class.findFirst({ where: { id, ...alive } }), 'Class')));
  }

  createClass(dto: D.ClassWriteDto) {
    return this.tx.run(async (db) => {
      const sent = await this.sent(db, dto.id, (id) => db.class.findFirst({ where: { id } }));
      if (sent) return classDto(sent);
      await this.must(await db.academicYear.findFirst({ where: { id: dto.session_id, ...alive } }), 'Session', 'session_id');
      const row = await db.class.create({ data: { ...(dto.id ? { id: dto.id } : {}), schoolId: this.schoolId, academicYearId: dto.session_id, name: dto.name, displayOrder: dto.display_order ?? 0 } });
      await this.audit.log('class.create', 'class', row.id, { after: classDto(row) });
      return classDto(row);
    });
  }

  updateClass(id: string, dto: D.ClassPatchDto) {
    return this.tx.run(async (db) => {
      const cur = await this.must(await db.class.findFirst({ where: { id, ...alive } }), 'Class');
      assertUnchanged(dto.base, classDto(cur), dto);
      const row = await db.class.update({ where: { id }, data: { ...(dto.name !== undefined ? { name: dto.name } : {}), ...(dto.display_order !== undefined ? { displayOrder: dto.display_order } : {}) } });
      await this.audit.log('class.update', 'class', id, { before: classDto(cur), after: classDto(row) });
      return classDto(row);
    });
  }

  deleteClass(id: string) {
    return this.tx.run(async (db) => {
      const cur = await this.must(await db.class.findFirst({ where: { id, ...alive } }), 'Class');
      if ((await db.section.count({ where: { classId: id, ...alive } })) > 0) throw ApiError.conflict('Delete this class\'s sections first');
      const now = new Date();
      await db.classSubject.updateMany({ where: { classId: id, ...alive }, data: { deletedAt: now } });
      await db.class.update({ where: { id }, data: { deletedAt: now } });
      await this.audit.log('class.delete', 'class', id, { before: classDto(cur) });
    });
  }

  // ---------------------------------------------------------------- sections
  async listSections(q: D.SectionListQuery) {
    const ids = await this.scope.sectionIds();
    return this.tx.run(async (db) => {
      const where = { ...alive, class: alive, ...(q.classId ? { classId: q.classId } : {}), ...(ids ? { id: { in: ids } } : {}) };
      const [rows, total] = await Promise.all([
        db.section.findMany({ where, include: { class: true }, orderBy: [{ class: { displayOrder: 'asc' } }, { class: { name: 'asc' } }, { name: 'asc' }, { id: 'asc' }], ...skipTake(q) }),
        db.section.count({ where }),
      ]);
      return paginate(rows.map(sectionDto), total, q);
    });
  }

  async getSection(id: string) {
    await this.scope.assertSection(id);
    return this.tx.run(async (db) => sectionDto(await this.must(await db.section.findFirst({ where: { id, ...alive }, include: { class: true } }), 'Section')));
  }

  createSection(dto: D.SectionWriteDto) {
    return this.tx.run(async (db) => {
      const sent = await this.sent(db, dto.id, (id) => db.section.findFirst({ where: { id }, include: { class: true } }));
      if (sent) return sectionDto(sent);
      await this.must(await db.class.findFirst({ where: { id: dto.class_id, ...alive } }), 'Class', 'class_id');
      const row = await db.section.create({ data: { ...(dto.id ? { id: dto.id } : {}), schoolId: this.schoolId, classId: dto.class_id, name: dto.name }, include: { class: true } });
      await this.audit.log('section.create', 'section', row.id, { after: sectionDto(row) });
      return sectionDto(row);
    });
  }

  updateSection(id: string, dto: D.SectionPatchDto) {
    return this.tx.run(async (db) => {
      const cur = await this.must(await db.section.findFirst({ where: { id, ...alive }, include: { class: true } }), 'Section');
      assertUnchanged(dto.base, sectionDto(cur), dto);
      const row = await db.section.update({ where: { id }, data: dto.name !== undefined ? { name: dto.name } : {}, include: { class: true } });
      await this.audit.log('section.update', 'section', id, { before: sectionDto(cur), after: sectionDto(row) });
      return sectionDto(row);
    });
  }

  deleteSection(id: string) {
    return this.tx.run(async (db) => {
      const cur = await this.must(await db.section.findFirst({ where: { id, ...alive }, include: { class: true } }), 'Section');
      if (await this.inUse(db, 'enrollments', 'section_id', id)) throw ApiError.conflict('Students are still enrolled in this section');
      const now = new Date();
      await db.teacherAssignment.updateMany({ where: { sectionId: id, ...alive }, data: { deletedAt: now } });
      await db.section.update({ where: { id }, data: { deletedAt: now } });
      await this.audit.log('section.delete', 'section', id, { before: sectionDto(cur) });
    });
  }

  // ---------------------------------------------------------------- subjects
  listSubjects(q: PaginationQuery) {
    return this.tx.run(async (db) => {
      const [rows, total] = await Promise.all([db.subject.findMany({ where: alive, orderBy: [{ displayOrder: 'asc' }, { name: 'asc' }, { id: 'asc' }], ...skipTake(q) }), db.subject.count({ where: alive })]);
      return paginate(rows.map(subjectDto), total, q);
    });
  }
  getSubject(id: string) { return this.tx.run(async (db) => subjectDto(await this.must(await db.subject.findFirst({ where: { id, ...alive } }), 'Subject'))); }

  createSubject(dto: D.SubjectWriteDto) {
    return this.tx.run(async (db) => {
      const sent = await this.sent(db, dto.id, (id) => db.subject.findFirst({ where: { id } }));
      if (sent) return subjectDto(sent);
      const row = await db.subject.create({ data: { ...(dto.id ? { id: dto.id } : {}), schoolId: this.schoolId, name: dto.name, displayOrder: dto.display_order ?? 0 } });
      await this.audit.log('subject.create', 'subject', row.id, { after: subjectDto(row) });
      return subjectDto(row);
    });
  }

  updateSubject(id: string, dto: D.SubjectPatchDto) {
    return this.tx.run(async (db) => {
      const cur = await this.must(await db.subject.findFirst({ where: { id, ...alive } }), 'Subject');
      assertUnchanged(dto.base, subjectDto(cur), dto);
      const row = await db.subject.update({ where: { id }, data: { ...(dto.name !== undefined ? { name: dto.name } : {}), ...(dto.display_order !== undefined ? { displayOrder: dto.display_order } : {}) } });
      await this.audit.log('subject.update', 'subject', id, { before: subjectDto(cur), after: subjectDto(row) });
      return subjectDto(row);
    });
  }

  deleteSubject(id: string) {
    return this.tx.run(async (db) => {
      const cur = await this.must(await db.subject.findFirst({ where: { id, ...alive } }), 'Subject');
      if ((await db.classSubject.count({ where: { subjectId: id, ...alive } })) > 0) throw ApiError.conflict('Remove this subject from its classes first');
      await db.teacherAssignment.updateMany({ where: { subjectId: id, ...alive }, data: { deletedAt: new Date() } });
      await db.subject.update({ where: { id }, data: { deletedAt: new Date() } });
      await this.audit.log('subject.delete', 'subject', id, { before: subjectDto(cur) });
    });
  }

  // ---------------------------------------------------------------- class subjects
  async listClassSubjects(q: D.ClassSubjectListQuery) {
    const classIds = await this.classIdsInScope();
    return this.tx.run(async (db) => {
      const where = { ...alive, subject: alive, ...(q.classId ? { classId: q.classId } : {}), ...(classIds ? { classId: q.classId ? (classIds.includes(q.classId) ? q.classId : '00000000-0000-0000-0000-000000000000') : { in: classIds } } : {}) };
      const [rows, total] = await Promise.all([
        db.classSubject.findMany({ where, include: { subject: true }, orderBy: [{ displayOrder: 'asc' }, { subject: { name: 'asc' } }, { id: 'asc' }], ...skipTake(q) }),
        db.classSubject.count({ where }),
      ]);
      return paginate(rows.map(csDto), total, q);
    });
  }

  async getClassSubject(id: string) {
    const classIds = await this.classIdsInScope();
    return this.tx.run(async (db) => {
      const row = await this.must(await db.classSubject.findFirst({ where: { id, ...alive }, include: { subject: true } }), 'Class subject');
      if (classIds && !classIds.includes(row.classId)) throw ApiError.forbidden('You are not assigned to this class');
      return csDto(row);
    });
  }

  createClassSubject(dto: D.ClassSubjectWriteDto) {
    return this.tx.run(async (db) => {
      const sent = await this.sent(db, dto.id, (id) => db.classSubject.findFirst({ where: { id }, include: { subject: true } }));
      if (sent) return csDto(sent);
      await this.must(await db.class.findFirst({ where: { id: dto.class_id, ...alive } }), 'Class', 'class_id');
      await this.must(await db.subject.findFirst({ where: { id: dto.subject_id, ...alive } }), 'Subject', 'subject_id');
      await this.noDuplicateCs(db, dto.class_id, dto.subject_id);
      const row = await db.classSubject.create({ data: { ...(dto.id ? { id: dto.id } : {}), schoolId: this.schoolId, classId: dto.class_id, subjectId: dto.subject_id, displayOrder: dto.display_order ?? 0 }, include: { subject: true } });
      await this.audit.log('class_subject.create', 'class_subject', row.id, { after: csDto(row) });
      return csDto(row);
    });
  }

  updateClassSubject(id: string, dto: D.ClassSubjectPatchDto) {
    return this.tx.run(async (db) => {
      const cur = await this.must(await db.classSubject.findFirst({ where: { id, ...alive }, include: { subject: true } }), 'Class subject');
      const classId = dto.class_id ?? cur.classId; const subjectId = dto.subject_id ?? cur.subjectId;
      if (classId !== cur.classId) await this.must(await db.class.findFirst({ where: { id: classId, ...alive } }), 'Class', 'class_id');
      if (subjectId !== cur.subjectId) await this.must(await db.subject.findFirst({ where: { id: subjectId, ...alive } }), 'Subject', 'subject_id');
      if (classId !== cur.classId || subjectId !== cur.subjectId) await this.noDuplicateCs(db, classId, subjectId, id);
      const row = await db.classSubject.update({ where: { id }, data: { classId, subjectId, ...(dto.display_order !== undefined ? { displayOrder: dto.display_order } : {}) }, include: { subject: true } });
      await this.audit.log('class_subject.update', 'class_subject', id, { before: csDto(cur), after: csDto(row) });
      return csDto(row);
    });
  }

  deleteClassSubject(id: string) {
    return this.tx.run(async (db) => {
      const cur = await this.must(await db.classSubject.findFirst({ where: { id, ...alive }, include: { subject: true } }), 'Class subject');
      await db.classSubject.update({ where: { id }, data: { deletedAt: new Date() } });
      await this.audit.log('class_subject.delete', 'class_subject', id, { before: csDto(cur) });
    });
  }

  private async noDuplicateCs(db: Tx, classId: string, subjectId: string, except?: string) {
    const dup = await db.classSubject.findFirst({ where: { classId, subjectId, ...alive, ...(except ? { id: { not: except } } : {}) } });
    if (dup) throw ApiError.conflict('This subject is already in the class');
  }

  /** What a phone sent before with this id. */
  private async sent<T extends { deletedAt: Date | null }>(db: Tx, id: string | undefined, find: (id: string) => Promise<T | null>): Promise<T | null> {
    if (!id) return null;
    await lockId(db, id);
    const row = await find(id);
    if (row?.deletedAt) throw removedSince();
    return row;
  }

  /** 404 for a missing row, or a 422 on the named body field when a reference points at something that does not exist. */
  private must<T>(row: T | null, what: string, field?: string): T {
    if (row) return row;
    if (field) throw ApiError.validation([{ field, code: 'not_found', message: `${what} not found` }]);
    throw ApiError.notFound(`${what} not found`);
  }

  private checkDates(start: string, end: string) {
    if (toDate(end) <= toDate(start)) throw ApiError.validation([{ field: 'end_date', code: 'range', message: 'end_date must be after start_date' }]);
  }
}
