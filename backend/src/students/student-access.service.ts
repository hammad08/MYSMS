import { Injectable } from '@nestjs/common';
import { ApiError } from '../common/errors/api-error';
import { RequestContext } from '../tenancy/request-context';
import { TeacherScopeService } from '../tenancy/teacher-scope.service';
import type { Tx } from '../tenancy/prisma-client';
import type { ViewRole } from './student.view';

/** Who the caller is and which students they may open. Admins: every student of the school. Teachers: students enrolled in an assigned section. */
@Injectable()
export class StudentAccessService {
  constructor(private readonly scope: TeacherScopeService, private readonly ctx: RequestContext) {}

  role(): ViewRole {
    const r = this.ctx.auth?.role;
    if (r !== 'admin' && r !== 'teacher') throw ApiError.forbidden();
    return r;
  }

  async currentYearId(tx: Tx): Promise<string | null> {
    const y = await tx.academicYear.findFirst({ where: { isCurrent: true, deletedAt: null }, select: { id: true } });
    return y?.id ?? null;
  }

  /** The student, or 404. A teacher gets 403 for a student outside their sections (current session when there is one). */
  async load(tx: Tx, id: string, opts: { deleted?: boolean } = {}) {
    const student = await tx.student.findFirst({ where: { id, deletedAt: opts.deleted ? { not: null } : null } });
    if (!student) throw ApiError.notFound('Student not found');
    if (this.role() === 'teacher') await this.assertTeacherMaySee(tx, id);
    return student;
  }

  async assertTeacherMaySee(tx: Tx, studentId: string): Promise<void> {
    const sectionIds = await this.scope.sectionIds();
    if (sectionIds === null) return;
    if (sectionIds.length === 0) throw ApiError.forbidden('You are not assigned to this student\'s section');
    const year = await this.currentYearId(tx);
    const e = await tx.enrollment.findFirst({
      where: { studentId, deletedAt: null, sectionId: { in: sectionIds }, ...(year ? { academicYearId: year } : {}) }, select: { id: true },
    });
    if (!e) throw ApiError.forbidden('You are not assigned to this student\'s section');
  }
}
