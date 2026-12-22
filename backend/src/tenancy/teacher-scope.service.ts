import { Injectable } from '@nestjs/common';
import { ApiError } from '../common/errors/api-error';
import { RequestContext } from './request-context';
import { TenantTx } from './tenant-tx';

export interface TeacherAssignmentRef { id: string; sectionId: string; subjectId: string | null }
export interface TeacherScope {
  /** admin: no restriction. teacher: restricted to the lists below. */
  unrestricted: boolean;
  staffId: string | null;
  assignments: TeacherAssignmentRef[];
  sectionIds: string[];
}

/**
 * Resolves which sections (and subjects) the caller may touch. Admins are unrestricted; a teacher gets only rows of
 * teacher_assignments linked to their own active staff profile. A teacher with no profile or no assignments gets nothing.
 * subject_id null means the whole section. Cached per request.
 */
@Injectable()
export class TeacherScopeService {
  constructor(private readonly tx: TenantTx, private readonly ctx: RequestContext) {}

  async resolve(): Promise<TeacherScope> {
    const auth = this.ctx.auth;
    if (!auth) throw ApiError.unauthenticated();
    if (auth.role === 'admin') return { unrestricted: true, staffId: null, assignments: [], sectionIds: [] };
    if (auth.role !== 'teacher') throw ApiError.forbidden();
    const cache = this.ctx.store()!.cache;
    const hit = cache.get('teacherScope') as TeacherScope | undefined;
    if (hit) return hit;
    const scope = await this.tx.run(async (db) => {
      const staff = await db.staffProfile.findFirst({ where: { authUserId: auth.userId, role: 'teacher', isActive: true, deletedAt: null }, select: { id: true } });
      if (!staff) return { unrestricted: false, staffId: null, assignments: [], sectionIds: [] } as TeacherScope;
      const rows = await db.teacherAssignment.findMany({ where: { staffId: staff.id, deletedAt: null, section: { deletedAt: null } }, select: { id: true, sectionId: true, subjectId: true } });
      return { unrestricted: false, staffId: staff.id, assignments: rows, sectionIds: [...new Set(rows.map((r) => r.sectionId))] } as TeacherScope;
    });
    cache.set('teacherScope', scope);
    return scope;
  }

  /** Section ids for list filtering, or null when unrestricted. */
  async sectionIds(): Promise<string[] | null> {
    const s = await this.resolve();
    return s.unrestricted ? null : s.sectionIds;
  }

  /** 403 unless the caller may work on this section (and subject, if given). A whole-section assignment covers every subject. */
  async assertSection(sectionId: string, subjectId?: string | null): Promise<void> {
    const s = await this.resolve();
    if (s.unrestricted) return;
    const ok = s.assignments.some((a) => a.sectionId === sectionId && (!subjectId || a.subjectId === null || a.subjectId === subjectId));
    if (!ok) throw ApiError.forbidden('You are not assigned to this section');
  }
}
