import { Injectable } from '@nestjs/common';
import { ApiError } from '../common/errors/api-error';
import { GuardiansService, SectionRecipient } from '../students/guardians.service';
import { StudentAccessService } from '../students/student-access.service';
import type { Tx } from '../tenancy/prisma-client';
import { TeacherScopeService } from '../tenancy/teacher-scope.service';
import type { AudienceType } from './notices.dto';

export interface Audience { type: AudienceType; ref: string | null; /** For the history, such as "Class 5" or "Class 5 A". */ label: string }

const need = (code: string, message: string) => ApiError.validation([{ field: 'audience_ref', code, message }]);

/** Who a notice is for, always within the current session. A teacher may choose only sections, whole classes and children they are assigned to. */
@Injectable()
export class AudienceService {
  constructor(private readonly scope: TeacherScopeService, private readonly access: StudentAccessService, private readonly guardians: GuardiansService) {}

  async check(db: Tx, a: { audience_type?: AudienceType | null; audience_ref?: string | null }): Promise<Audience> {
    const type = a.audience_type, ref = a.audience_ref ?? null, own = await this.scope.sectionIds();
    if (!type) throw ApiError.validation([{ field: 'audience_type', code: 'required', message: 'Choose who gets this notice' }]);
    if (type === 'all') {
      if (ref) throw need('not_allowed', 'A notice for all parents takes no class, section or student');
      if (own) throw ApiError.forbidden('Only an admin can send to all parents');
      return { type, ref: null, label: 'All parents' };
    }
    if (!ref) throw need('required', `Choose the ${type}`);
    const year = await this.year(db);
    if (type === 'student') {
      const s = await this.access.load(db, ref); // 404 and, for a teacher, 403
      if (!(await db.enrollment.findFirst({ where: { studentId: ref, academicYearId: year, deletedAt: null }, select: { id: true } }))) throw need('not_enrolled', 'This student is not in a class this session');
      return { type, ref, label: s.name };
    }
    if (type === 'section') {
      const s = await db.section.findFirst({ where: { id: ref, deletedAt: null }, include: { class: { select: { name: true, academicYearId: true } } } });
      if (!s) throw ApiError.notFound('Section not found');
      await this.scope.assertSection(ref);
      if (s.class.academicYearId !== year) throw need('old_session', 'This section belongs to another session');
      return { type, ref, label: `${s.class.name} ${s.name}` };
    }
    const c = await db.class.findFirst({ where: { id: ref, deletedAt: null }, include: { sections: { where: { deletedAt: null }, select: { id: true } } } });
    if (!c) throw ApiError.notFound('Class not found');
    if (own && !(c.sections.length && c.sections.every((s) => own.includes(s.id)))) throw ApiError.forbidden('You are not assigned to every section of this class');
    if (c.academicYearId !== year) throw need('old_session', 'This class belongs to another session');
    return { type, ref, label: c.name };
  }

  /** The children of the audience by name, which is the order in which a family's message is assigned. */
  async recipients(db: Tx, a: Audience): Promise<SectionRecipient[]> {
    const rows = await this.guardians.listRecipients(db, {
      academicYearId: await this.year(db), ...(a.type === 'section' ? { sectionId: a.ref! } : a.type === 'class' ? { classId: a.ref! } : a.type === 'student' ? { studentId: a.ref! } : {}),
    });
    return rows.sort((x, y) => x.name.localeCompare(y.name) || x.studentId.localeCompare(y.studentId));
  }

  private async year(db: Tx): Promise<string> {
    const id = await this.access.currentYearId(db);
    if (!id) throw ApiError.conflict('The school has no current session. Set one first');
    return id;
  }
}
