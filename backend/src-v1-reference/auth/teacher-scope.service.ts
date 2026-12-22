import { Injectable } from '@nestjs/common';
import { PrismaService } from './prisma.service';
import { forbidden } from './errors';
import type { AuthUser } from './auth.types';

export interface ScopeTarget {
  sessionId?: string;
  classId: string;
  sectionId: string;
  subjectId?: string | null;
  permission?: 'can_send_notices' | 'can_send_reports';
}

/**
 * Teacher-assignment scoping. Admin always passes; gate never passes; a teacher passes only when an
 * assignment covers class + section (+ subject, if given) in the given (or current) session.
 * An assignment with subject_id = null covers every subject of that section (class teacher).
 */
@Injectable()
export class TeacherScopeService {
  constructor(private readonly prisma: PrismaService) {}

  async assertAccess(user: AuthUser, t: ScopeTarget): Promise<void> {
    if (user.role === 'admin') return;
    if (user.role !== 'teacher') throw forbidden();
    const where: Record<string, unknown> = {
      teacher: { user_id: user.id },
      class_id: t.classId,
      section_id: t.sectionId,
      session: t.sessionId ? { id: t.sessionId } : { is_current: true },
    };
    if (t.subjectId) where.OR = [{ subject_id: null }, { subject_id: t.subjectId }];
    if (t.permission) where[t.permission] = true;
    const hit = await this.prisma.teacherAssignment.findFirst({ where, select: { id: true } });
    if (!hit) throw forbidden('You are not assigned to this class/section/subject');
  }

  /** Ids of [class, section] pairs the teacher may see (for list filtering). null = unrestricted (admin). */
  async allowedSections(user: AuthUser, sessionId?: string): Promise<{ class_id: string; section_id: string; subject_id: string | null }[] | null> {
    if (user.role === 'admin') return null;
    if (user.role !== 'teacher') return [];
    return this.prisma.teacherAssignment.findMany({
      where: { teacher: { user_id: user.id }, session: sessionId ? { id: sessionId } : { is_current: true } },
      select: { class_id: true, section_id: true, subject_id: true },
    });
  }
}
