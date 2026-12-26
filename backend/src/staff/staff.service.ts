import { Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { ApiError } from '../common/errors/api-error';
import { assertUnchanged, lockId, removedSince } from '../common/http/changes';
import { paginate, skipTake } from '../common/http/pagination';
import type { Tx } from '../tenancy/prisma-client';
import { RequestContext } from '../tenancy/request-context';
import { TenantTx } from '../tenancy/tenant-tx';
import { AssignmentListQuery, AssignmentPatchDto, AssignmentWriteDto, TeacherCreateDto, TeacherListQuery, TeacherUpdateDto } from './staff.dto';
import { canSend, StaffAccountService, toStaffUser } from './staff-account.service';

const assignmentDto = (a: any) => ({
  id: a.id, user_id: a.staff.authUserId, teacher_name: a.staff.name, section_id: a.sectionId,
  section_label: a.section ? `${a.section.class.name} ${a.section.name}` : null, subject_id: a.subjectId, subject_name: a.subject?.name ?? null,
});
/** For the activity log: ids for the record, names for the people who read it. */
const assignmentNames = (a: any) => { const { teacher_name, section_id, section_label, subject_id, subject_name } = assignmentDto(a); return { teacher_name, section_id, section_label, subject_id, subject_name }; };
const ASSIGN_INCLUDE = { staff: true, section: { include: { class: true } }, subject: true } as const;

/** Teacher CRUD, account lifecycle and teacher_assignments. Admin only (routes enforce it). Every write is audited in the same transaction. */
@Injectable()
export class StaffService {
  constructor(private readonly ctx: RequestContext, private readonly tx: TenantTx, private readonly accounts: StaffAccountService, private readonly audit: AuditService) {}

  private async teacher(db: Tx, authUserId: string) {
    const t = await db.staffProfile.findFirst({ where: { authUserId, role: 'teacher', deletedAt: null } });
    if (!t) throw ApiError.notFound('Teacher not found');
    return t;
  }

  listTeachers(q: TeacherListQuery) {
    return this.tx.run(async (db) => {
      const where = { role: 'teacher', deletedAt: null, ...(q.q ? { OR: [{ name: { contains: q.q, mode: 'insensitive' as const } }, { email: { contains: q.q, mode: 'insensitive' as const } }] } : {}) };
      const [rows, total] = await Promise.all([db.staffProfile.findMany({ where, orderBy: [{ name: 'asc' }, { id: 'asc' }], ...skipTake(q) }), db.staffProfile.count({ where })]);
      return paginate(rows.map(toStaffUser), total, q);
    });
  }

  getTeacher(id: string) { return this.tx.run(async (db) => toStaffUser(await this.teacher(db, id))); }

  createTeacher(dto: TeacherCreateDto) {
    return this.tx.run(async (db) => {
      const schoolId = this.ctx.auth!.schoolId!;
      if (dto.id) {
        await lockId(db, dto.id);
        const sent = await db.staffProfile.findFirst({ where: { authUserId: dto.id } });
        if (sent?.deletedAt || (sent && sent.role !== 'teacher')) throw removedSince();
        if (sent) return toStaffUser(sent);
      }
      const t = await this.accounts.create(db, {
        id: dto.id, schoolId, role: 'teacher', name: dto.name, email: dto.email, phone: dto.phone, preferredLanguage: dto.preferred_language,
        temporaryPassword: dto.temporary_password, canSendResults: dto.can_send_results, canSendDiary: dto.can_send_diary, canSendNotices: dto.can_send_notices,
      });
      await this.audit.log('staff.create', 'staff', t.authUserId, { after: { name: t.name, email: t.email, role: 'teacher', phone: t.phone, ...canSend(t), invite: !dto.temporary_password } });
      return toStaffUser(t);
    });
  }

  updateTeacher(id: string, dto: TeacherUpdateDto) {
    return this.tx.run(async (db) => {
      const cur = await this.teacher(db, id);
      assertUnchanged(dto.base, { name: cur.name, is_active: cur.isActive, ...canSend(cur) }, dto);
      const data = {
        ...(dto.name !== undefined ? { name: dto.name } : {}), ...(dto.phone !== undefined ? { phone: dto.phone } : {}),
        ...(dto.preferred_language !== undefined ? { preferredLanguage: dto.preferred_language } : {}),
        ...(dto.is_active !== undefined ? { isActive: dto.is_active } : {}),
        ...(dto.can_send_results !== undefined ? { canSendResults: dto.can_send_results } : {}), ...(dto.can_send_diary !== undefined ? { canSendDiary: dto.can_send_diary } : {}),
        ...(dto.can_send_notices !== undefined ? { canSendNotices: dto.can_send_notices } : {}),
      };
      if (dto.temporary_password !== undefined) await this.audit.log('staff.password_reset', 'staff', cur.authUserId, { after: { name: cur.name } });
      if (!Object.keys(data).length) {
        if (dto.temporary_password !== undefined) await this.accounts.setPassword(cur.authUserId, dto.temporary_password);
        return toStaffUser(cur);
      }
      const next = await db.staffProfile.update({ where: { id: cur.id }, data });
      // Database first, then the identity provider: if the provider call fails the transaction rolls back and nothing changed.
      if (dto.is_active !== undefined && dto.is_active !== cur.isActive) await this.accounts.setActive(cur.authUserId, dto.is_active);
      const pick = (s: typeof cur) => ({ name: s.name, phone: s.phone, preferred_language: s.preferredLanguage, is_active: s.isActive, ...canSend(s) });
      await this.audit.log(JSON.stringify(canSend(cur)) !== JSON.stringify(canSend(next)) ? 'staff.can_send_change' : 'staff.update', 'staff', cur.authUserId, { before: pick(cur), after: pick(next) });
      if (dto.temporary_password !== undefined) await this.accounts.setPassword(cur.authUserId, dto.temporary_password);
      return toStaffUser(next);
    });
  }

  deleteTeacher(id: string) {
    return this.tx.run(async (db) => {
      const cur = await this.teacher(db, id);
      const now = new Date();
      await db.teacherAssignment.updateMany({ where: { staffId: cur.id, deletedAt: null }, data: { deletedAt: now } });
      await db.staffProfile.update({ where: { id: cur.id }, data: { deletedAt: now, isActive: false, canSendResults: false, canSendDiary: false, canSendNotices: false } });
      await this.accounts.setActive(cur.authUserId, false);
      await this.audit.log('staff.delete', 'staff', cur.authUserId, { before: { name: cur.name, email: cur.email, role: cur.role } });
    });
  }

  // ------------------------------------------------------------------ assignments
  listAssignments(q: AssignmentListQuery) {
    return this.tx.run(async (db) => {
      const where = { deletedAt: null, section: { deletedAt: null }, staff: { deletedAt: null, ...(q.userId ? { authUserId: q.userId } : {}) }, ...(q.sectionId ? { sectionId: q.sectionId } : {}) };
      const [rows, total] = await Promise.all([
        db.teacherAssignment.findMany({ where, include: ASSIGN_INCLUDE, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], ...skipTake(q) }),
        db.teacherAssignment.count({ where }),
      ]);
      return paginate(rows.map(assignmentDto), total, q);
    });
  }

  private async checkTarget(db: Tx, sectionId: string, subjectId: string | null | undefined) {
    const section = await db.section.findFirst({ where: { id: sectionId, deletedAt: null } });
    if (!section) throw ApiError.validation([{ field: 'section_id', code: 'not_found', message: 'Section not found' }]);
    if (subjectId) {
      const cs = await db.classSubject.findFirst({ where: { classId: section.classId, subjectId, deletedAt: null, subject: { deletedAt: null } } });
      if (!cs) throw ApiError.validation([{ field: 'subject_id', code: 'not_in_class', message: 'This subject is not taught in the section\'s class' }]);
    }
  }

  private async withDuplicateCheck<T>(fn: () => Promise<T>): Promise<T> {
    try { return await fn(); } catch (e: any) { if (e?.code === 'P2002') throw ApiError.conflict('This teacher already has this assignment'); throw e; }
  }

  createAssignment(dto: AssignmentWriteDto) {
    return this.tx.run(async (db) => {
      if (dto.id) {
        await lockId(db, dto.id);
        const sent = await db.teacherAssignment.findFirst({ where: { id: dto.id }, include: ASSIGN_INCLUDE });
        if (sent?.deletedAt) throw removedSince();
        if (sent) return assignmentDto(sent);
      }
      const t = await db.staffProfile.findFirst({ where: { authUserId: dto.user_id, role: 'teacher', deletedAt: null, isActive: true } });
      if (!t) throw ApiError.validation([{ field: 'user_id', code: 'not_found', message: 'Active teacher not found' }]);
      await this.checkTarget(db, dto.section_id, dto.subject_id);
      const a = await db.teacherAssignment.findFirst({ where: { staffId: t.id, sectionId: dto.section_id, subjectId: dto.subject_id ?? null, deletedAt: null } });
      if (a) throw ApiError.conflict('This teacher already has this assignment');
      const row = await this.withDuplicateCheck(() => db.teacherAssignment.create({ data: { ...(dto.id ? { id: dto.id } : {}), schoolId: t.schoolId, staffId: t.id, sectionId: dto.section_id, subjectId: dto.subject_id ?? null }, include: ASSIGN_INCLUDE }));
      await this.audit.log('assignment.create', 'teacher_assignment', row.id, { after: { teacher: t.authUserId, ...assignmentNames(row) } });
      return assignmentDto(row);
    });
  }

  updateAssignment(id: string, dto: AssignmentPatchDto) {
    return this.tx.run(async (db) => {
      const cur = await db.teacherAssignment.findFirst({ where: { id, deletedAt: null }, include: ASSIGN_INCLUDE });
      if (!cur) throw ApiError.notFound('Assignment not found');
      const sectionId = dto.section_id ?? cur.sectionId;
      const subjectId = dto.subject_id === undefined ? cur.subjectId : dto.subject_id;
      await this.checkTarget(db, sectionId, subjectId);
      const row = await this.withDuplicateCheck(() => db.teacherAssignment.update({ where: { id }, data: { sectionId, subjectId }, include: ASSIGN_INCLUDE }));
      await this.audit.log('assignment.update', 'teacher_assignment', id, { before: assignmentNames(cur), after: assignmentNames(row) });
      return assignmentDto(row);
    });
  }

  deleteAssignment(id: string) {
    return this.tx.run(async (db) => {
      const cur = await db.teacherAssignment.findFirst({ where: { id, deletedAt: null }, include: ASSIGN_INCLUDE });
      if (!cur) throw ApiError.notFound('Assignment not found');
      await db.teacherAssignment.update({ where: { id }, data: { deletedAt: new Date() } });
      await this.audit.log('assignment.delete', 'teacher_assignment', id, { before: assignmentNames(cur) });
    });
  }
}
