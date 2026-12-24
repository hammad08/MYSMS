import { Injectable } from '@nestjs/common';
import { schoolDate, toDb } from '../attendance/dates';
import type { DiaryLine } from '../diary/diary.service';
import type { Tx } from '../tenancy/prisma-client';
import { RequestContext } from '../tenancy/request-context';
import { TeacherScope, TeacherScopeService } from '../tenancy/teacher-scope.service';
import { TenantTx } from '../tenancy/tenant-tx';

interface Room { id: string; name: string; classId: string; className: string; children: string[]; subjects: { id: string; subjectId: string; name: string }[] }

/**
 * What the Home screen says besides attendance (GET /attendance/status): the work that is left today. One request, because the
 * app asks each time Home comes back. A teacher gets only their own classes and subjects, and no numbers about the school.
 */
@Injectable()
export class HomeService {
  constructor(private readonly tx: TenantTx, private readonly ctx: RequestContext, private readonly scope: TeacherScopeService) {}

  /** Replaced in tests. */
  now = (): Date => new Date();

  async summary() {
    const date = schoolDate(this.now()), auth = this.ctx.auth!, scope = await this.scope.resolve(), admin = scope.unrestricted;
    return this.tx.run(async (db) => {
      const year = await db.academicYear.findFirst({ where: { isCurrent: true, deletedAt: null } });
      const rooms = year ? await this.rooms(db, year.id, scope) : [];
      const inYear = !!year && toDb(date) >= year.startDate && toDb(date) <= year.endDate;
      return {
        date,
        diary: inYear ? await this.diary(db, rooms, date) : [],
        marks: admin ? [] : await this.marks(db, rooms),
        school: admin ? await this.school(db, year?.id ?? null, rooms, auth.userId) : null,
      };
    });
  }

  /** The sections of this session with their children and the subjects that the caller teaches in them. */
  private async rooms(db: Tx, yearId: string, scope: TeacherScope): Promise<Room[]> {
    const sections = await db.section.findMany({
      where: { deletedAt: null, class: { deletedAt: null, academicYearId: yearId }, ...(scope.unrestricted ? {} : { id: { in: scope.sectionIds } }) },
      include: { class: { select: { name: true } } }, orderBy: [{ class: { displayOrder: 'asc' } }, { class: { name: 'asc' } }, { name: 'asc' }, { id: 'asc' }],
    });
    const [children, subjects] = await Promise.all([
      db.enrollment.findMany({ where: { sectionId: { in: sections.map((s) => s.id) }, deletedAt: null, student: { deletedAt: null } }, select: { id: true, sectionId: true } }),
      db.classSubject.findMany({
        where: { classId: { in: [...new Set(sections.map((s) => s.classId))] }, deletedAt: null, subject: { deletedAt: null } },
        include: { subject: { select: { name: true } } }, orderBy: [{ displayOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      }),
    ]);
    const teaches = (sectionId: string, subjectId: string) => scope.unrestricted || scope.assignments.some((a) => a.sectionId === sectionId && (a.subjectId === null || a.subjectId === subjectId));
    return sections.map((s) => ({
      id: s.id, name: s.name, classId: s.classId, className: s.class.name, children: children.filter((c) => c.sectionId === s.id).map((c) => c.id),
      subjects: subjects.filter((c) => c.classId === s.classId && teaches(s.id, c.subjectId)).map((c) => ({ id: c.id, subjectId: c.subjectId, name: c.subject.name })),
    }));
  }

  /** Today's diary of each class with children and subjects. */
  private async diary(db: Tx, rooms: Room[], date: string) {
    const open = rooms.filter((r) => r.children.length && r.subjects.length);
    const entries = await db.diaryEntry.findMany({ where: { sectionId: { in: open.map((r) => r.id) }, date: toDb(date), deletedAt: null }, select: { id: true, sectionId: true, version: true } });
    const versions = await db.diaryVersion.findMany({ where: { diaryId: { in: entries.map((e) => e.id) } }, select: { diaryId: true, version: true, lines: true } });
    const written = new Map(entries.map((e) => {
      const lines = (versions.find((v) => v.diaryId === e.id && v.version === e.version)?.lines ?? []) as unknown as DiaryLine[];
      return [e.sectionId, new Set(lines.map((l) => l.subject_id))];
    }));
    return open.map((r) => ({
      section_id: r.id, class_name: r.className, section_name: r.name, subjects: r.subjects.length, written: r.subjects.filter((s) => written.get(r.id)?.has(s.subjectId)).length,
    }));
  }

  /** For each subject the earliest term whose maximum marks are set and that has children without a mark. */
  private async marks(db: Tx, rooms: Room[]) {
    const subjects = [...new Set(rooms.flatMap((r) => r.subjects.map((s) => s.id)))];
    const [max, marks] = await Promise.all([
      db.subjectTermMax.findMany({ where: { classSubjectId: { in: subjects }, deletedAt: null }, select: { classSubjectId: true, termNo: true }, orderBy: { termNo: 'asc' } }),
      db.mark.findMany({ where: { classSubjectId: { in: subjects }, enrollmentId: { in: rooms.flatMap((r) => r.children) }, deletedAt: null }, select: { classSubjectId: true, termNo: true, enrollmentId: true } }),
    ]);
    const has = new Set(marks.map((m) => `${m.classSubjectId}:${m.termNo}:${m.enrollmentId}`));
    return rooms.flatMap((r) => r.subjects.flatMap((s) => {
      for (const { termNo } of max.filter((m) => m.classSubjectId === s.id)) {
        const left = r.children.filter((c) => !has.has(`${s.id}:${termNo}:${c}`)).length;
        if (left) return [{ section_id: r.id, class_name: r.className, section_name: r.name, class_subject_id: s.id, subject_name: s.name, term_no: termNo, left, total: r.children.length }];
      }
      return [];
    }));
  }

  private async school(db: Tx, yearId: string | null, rooms: Room[], userId: string) {
    const inYear = { deletedAt: null, enrollments: { some: { deletedAt: null, ...(yearId ? { academicYearId: yearId } : {}) } } };
    const waiting = { deletedAt: null, status: 'draft', createdBy: { not: userId } };
    const [teachers, students, unreachable, notices, latest] = await Promise.all([
      db.staffProfile.count({ where: { role: 'teacher', deletedAt: null } }),
      db.student.count({ where: inYear }),
      db.student.count({ where: { ...inYear, OR: UNREACHABLE } }),
      db.notice.count({ where: waiting }),
      db.notice.findFirst({ where: waiting, orderBy: { createdAt: 'desc' }, select: { createdByName: true } }),
    ]);
    return {
      has_session: !!yearId, sections: rooms.length, sections_with_subjects: rooms.filter((r) => r.subjects.length).length, teachers, students,
      unreachable_students: unreachable, notices_to_check: notices, notice_from: latest?.createdByName ?? null,
    };
  }
}

/** Nothing is sent to the parent of such a student. */
export const UNREACHABLE = [{ whatsappNumber: null }, { whatsappOptIn: false }];
