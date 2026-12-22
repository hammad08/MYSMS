import { Injectable } from '@nestjs/common';
import { PrismaService } from '../auth/prisma.service';
import { conflict, notFound, validation } from '../auth/errors';
import type { ClassCreateDto, PageQuery, SectionCreateDto, SessionCreateDto, SubjectCreateDto } from './academic.dto';

const day = (d: Date | string) => (d instanceof Date ? d.toISOString().slice(0, 10) : d);
const toSession = (s: any) => ({ id: s.id, name: s.name, start_date: day(s.start_date), end_date: day(s.end_date), is_current: s.is_current });
const toClass = (c: any) => ({ id: c.id, name: c.name, level_order: c.level_order });
const toSection = (s: any) => ({ id: s.id, class_id: s.class_id, name: s.name });
const toSubject = (s: any) => ({ id: s.id, name: s.name, ...(s.code != null ? { code: s.code } : {}) });
const page = (q: PageQuery) => ({ skip: (q.page - 1) * q.page_size, take: q.page_size });
const meta = (q: PageQuery, total: number) => ({ page: q.page, page_size: q.page_size, total });
const isUnique = (e: any) => e?.code === 'P2002';

function parseDate(v: string, field: string): Date {
  const d = new Date(`${v}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) throw validation('Validation failed', [{ field, message: `${field} is not a valid date` }]);
  return d;
}

@Injectable()
export class AcademicService {
  constructor(private readonly prisma: PrismaService) {}

  // ----- sessions -----
  async listSessions(q: PageQuery) {
    const [rows, total] = await Promise.all([
      this.prisma.academicSession.findMany({ orderBy: { start_date: 'desc' }, ...page(q) }),
      this.prisma.academicSession.count(),
    ]);
    return { data: rows.map(toSession), meta: meta(q, total) };
  }

  async createSession(b: SessionCreateDto) {
    const start = parseDate(b.start_date, 'start_date');
    const end = parseDate(b.end_date, 'end_date');
    if (end <= start) throw validation('Validation failed', [{ field: 'end_date', message: 'end_date must be after start_date' }]);
    const name = b.name.trim();
    if (await this.prisma.academicSession.findUnique({ where: { name } })) throw conflict(`Session "${name}" already exists`);
    try {
      return toSession(await this.prisma.academicSession.create({ data: { name, start_date: start, end_date: end, is_current: false } }));
    } catch (e) {
      if (isUnique(e)) throw conflict(`Session "${name}" already exists`);
      throw e;
    }
  }

  /** Exactly one current session: clear all flags and set the target in a single transaction. */
  async setCurrent(id: string) {
    const updated = await this.prisma.$transaction(async (tx: any) => {
      const target = await tx.academicSession.findUnique({ where: { id } });
      if (!target) throw notFound('Session not found');
      await tx.academicSession.updateMany({ where: { is_current: true, NOT: { id } }, data: { is_current: false } });
      return tx.academicSession.update({ where: { id }, data: { is_current: true } });
    });
    return toSession(updated);
  }

  // ----- classes -----
  async listClasses(q: PageQuery) {
    const [rows, total] = await Promise.all([
      this.prisma.class.findMany({ orderBy: [{ level_order: 'asc' }, { name: 'asc' }], ...page(q) }),
      this.prisma.class.count(),
    ]);
    return { data: rows.map(toClass), meta: meta(q, total) };
  }

  async createClass(b: ClassCreateDto) {
    const name = b.name.trim();
    if (await this.prisma.class.findUnique({ where: { name } })) throw conflict(`Class "${name}" already exists`);
    try {
      return toClass(await this.prisma.class.create({ data: { name, level_order: b.level_order } }));
    } catch (e) {
      if (isUnique(e)) throw conflict(`Class "${name}" already exists`);
      throw e;
    }
  }

  // ----- sections -----
  async listSections(classId: string, q: PageQuery) {
    if (!(await this.prisma.class.findUnique({ where: { id: classId } }))) throw notFound('Class not found');
    const where = { class_id: classId };
    const [rows, total] = await Promise.all([
      this.prisma.section.findMany({ where, orderBy: { name: 'asc' }, ...page(q) }),
      this.prisma.section.count({ where }),
    ]);
    return { data: rows.map(toSection), meta: meta(q, total) };
  }

  async createSection(classId: string, b: SectionCreateDto) {
    if (!(await this.prisma.class.findUnique({ where: { id: classId } }))) throw notFound('Class not found');
    const name = b.name.trim();
    const dup = () => conflict(`Section "${name}" already exists in this class`);
    if (await this.prisma.section.findUnique({ where: { class_id_name: { class_id: classId, name } } })) throw dup();
    try {
      return toSection(await this.prisma.section.create({ data: { class_id: classId, name } }));
    } catch (e) {
      if (isUnique(e)) throw dup();
      throw e;
    }
  }

  // ----- subjects -----
  async listSubjects(q: PageQuery) {
    const [rows, total] = await Promise.all([
      this.prisma.subject.findMany({ orderBy: { name: 'asc' }, ...page(q) }),
      this.prisma.subject.count(),
    ]);
    return { data: rows.map(toSubject), meta: meta(q, total) };
  }

  async createSubject(b: SubjectCreateDto) {
    const name = b.name.trim();
    // schema requires a unique non-null code; derive one from the name when the client omits it
    const code = (b.code ?? name).trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'SUBJECT';
    if (await this.prisma.subject.findUnique({ where: { code } })) throw conflict(`Subject code "${code}" already exists`);
    try {
      return toSubject(await this.prisma.subject.create({ data: { name, code } }));
    } catch (e) {
      if (isUnique(e)) throw conflict(`Subject code "${code}" already exists`);
      throw e;
    }
  }

  // ----- class subjects per session -----
  async setClassSubjects(classId: string, sessionId: string, subjectIds: string[]) {
    const ids = [...new Set(subjectIds)];
    if (!(await this.prisma.class.findUnique({ where: { id: classId } }))) throw notFound('Class not found');
    if (!(await this.prisma.academicSession.findUnique({ where: { id: sessionId } }))) throw notFound('Session not found');
    const subjects = ids.length ? await this.prisma.subject.findMany({ where: { id: { in: ids } }, orderBy: { name: 'asc' } }) : [];
    if (subjects.length !== ids.length) {
      const found = new Set(subjects.map((s: any) => s.id));
      throw validation('Validation failed', ids.filter((i) => !found.has(i)).map((i) => ({ field: 'subject_ids', message: `Unknown subject ${i}` })));
    }
    await this.prisma.$transaction(async (tx: any) => {
      await tx.classSubject.deleteMany({ where: { session_id: sessionId, class_id: classId } });
      if (ids.length) await tx.classSubject.createMany({ data: ids.map((subject_id) => ({ session_id: sessionId, class_id: classId, subject_id })) });
    });
    return { session_id: sessionId, class_id: classId, subjects: subjects.map(toSubject) };
  }
}
