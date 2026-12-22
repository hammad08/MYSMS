import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../auth/prisma.service';
import { TeacherScopeService } from '../auth/teacher-scope.service';
import type { AuthUser } from '../auth/auth.types';
import { conflict, forbidden, notFound, validation } from '../auth/errors';
import { normalizePhone } from './phone';
import { parseCsv } from './csv';
import { STORAGE_SERVICE, StorageService } from './storage.service';
import { EnrollmentCreateDto, GuardianCreateDto, GuardianUpdateDto, StudentCreateDto, StudentListQuery, StudentUpdateDto } from './students.dto';

export const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
export const MAX_CSV_BYTES = 5 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 5000;
export interface UploadedFileLike { buffer: Buffer; size: number; mimetype?: string; originalname?: string }
type FieldErr = { field: string; message: string };

const PHOTO_TYPES: Record<string, { mime: string; ext: string; match: (b: Buffer) => boolean }> = {
  jpeg: { mime: 'image/jpeg', ext: 'jpg', match: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  png: { mime: 'image/png', ext: 'png', match: (b) => b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  webp: { mime: 'image/webp', ext: 'webp', match: (b) => b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP' },
};

const parseDate = (s: string): Date | null => {
  const d = new Date(`${s}T00:00:00.000Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s ? null : d;
};
const isUniqueViolation = (e: unknown) => typeof e === 'object' && e !== null && (e as { code?: string }).code === 'P2002';

@Injectable()
export class StudentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: TeacherScopeService,
    @Inject(STORAGE_SERVICE) private readonly storage: StorageService,
  ) {}

  // ---------- mapping ----------
  private toEnrollment(e: any) {
    return { id: e.id, student_id: e.student_id, session_id: e.session_id, class_id: e.class_id, section_id: e.section_id, ...(e.roll_no ? { roll_no: e.roll_no } : {}) };
  }
  private toGuardian(g: any) {
    return { id: g.id, student_id: g.student_id, name: g.name, relation: g.relation, whatsapp_e164: g.whatsapp_e164, is_primary: g.is_primary };
  }
  private toStudent(s: any) {
    const enr = s.enrollments?.[0];
    return {
      id: s.id,
      admission_no: s.admission_no,
      full_name: s.full_name,
      ...(s.dob ? { dob: s.dob.toISOString().slice(0, 10) } : {}),
      ...(s.gender ? { gender: s.gender } : {}),
      ...(s.photo_url ? { photo_url: s.photo_url } : {}),
      ...(s.address ? { address: s.address } : {}),
      is_active: s.is_active,
      ...(enr ? { enrollment: this.toEnrollment(enr) } : {}),
      ...(s.guardians ? { guardians: [...s.guardians].sort((a: any, b: any) => Number(b.is_primary) - Number(a.is_primary)).map((g: any) => this.toGuardian(g)) } : {}),
    };
  }

  // ---------- helpers ----------
  private include(enrollmentWhere: object) {
    return { guardians: true, enrollments: { where: enrollmentWhere, take: 1 } } as const;
  }
  private normalizeGuardians(list: GuardianCreateDto[], prefix: string, errors: FieldErr[]) {
    const out = list.map((g, i) => {
      const e164 = normalizePhone(g.whatsapp_e164);
      if (!e164) errors.push({ field: `${prefix}.${i}.whatsapp_e164`, message: 'Invalid phone number; expected E.164 or a local number such as 03001234567' });
      return { name: g.name.trim(), relation: g.relation?.trim() || 'guardian', whatsapp_e164: e164 ?? '', is_primary: g.is_primary === true };
    });
    if (out.filter((g) => g.is_primary).length > 1) errors.push({ field: prefix, message: 'Only one guardian can be primary' });
    if (out.length && !out.some((g) => g.is_primary)) out[0].is_primary = true;
    return out;
  }
  private async resolveEnrollment(e: EnrollmentCreateDto, prefix: string, errors: FieldErr[]) {
    const [session, section] = await Promise.all([
      this.prisma.academicSession.findUnique({ where: { id: e.session_id }, select: { id: true } }),
      this.prisma.section.findUnique({ where: { id: e.section_id }, select: { id: true, class_id: true } }),
    ]);
    if (!session) errors.push({ field: `${prefix}session_id`, message: 'Session does not exist' });
    if (!section) errors.push({ field: `${prefix}section_id`, message: 'Section does not exist' });
    else if (section.class_id !== e.class_id) errors.push({ field: `${prefix}section_id`, message: 'Section does not belong to the given class' });
  }
  private async assertAdmissionFree(admissionNo: string) {
    const hit = await this.prisma.student.findUnique({ where: { admission_no: admissionNo }, select: { id: true } });
    if (hit) throw conflict(`Admission number ${admissionNo} already exists`);
  }

  /** Teachers may only reach a student enrolled (current session) in a class/section they are assigned to. */
  private async assertVisible(user: AuthUser, studentId: string) {
    const s = await this.prisma.student.findUnique({ where: { id: studentId }, select: { id: true } });
    if (!s) throw notFound('Student not found');
    if (user.role === 'admin') return;
    const enr = await this.prisma.enrollment.findFirst({ where: { student_id: studentId, session: { is_current: true } }, select: { class_id: true, section_id: true, session_id: true } });
    if (!enr) throw forbidden('You are not assigned to this student');
    await this.scope.assertAccess(user, { classId: enr.class_id, sectionId: enr.section_id, sessionId: enr.session_id });
  }

  // ---------- students ----------
  async list(user: AuthUser, q: StudentListQuery) {
    const page = q.page ?? 1;
    const pageSize = q.page_size ?? 50;
    const teacher = user.role === 'teacher';
    if (!teacher && user.role !== 'admin') throw forbidden();

    const enr: Record<string, unknown> = {};
    if (teacher) {
      enr.session = { is_current: true }; // teachers are always limited to the current session
      const pairs = await this.scope.allowedSections(user);
      if (!pairs || pairs.length === 0) return { data: [], meta: { page, page_size: pageSize, total: 0 } };
      const seen = new Set<string>();
      enr.OR = pairs.filter((p) => !seen.has(`${p.class_id}/${p.section_id}`) && seen.add(`${p.class_id}/${p.section_id}`)).map((p) => ({ class_id: p.class_id, section_id: p.section_id }));
    } else if (q.session) enr.session_id = q.session;
    else if (q.class || q.section) enr.session = { is_current: true };
    if (q.class) enr.class_id = q.class;
    if (q.section) enr.section_id = q.section;

    const where: Record<string, unknown> = {};
    if (teacher) where.is_active = true;
    if (Object.keys(enr).length) where.enrollments = { some: enr };
    const name = q.q?.trim();
    if (name) where.full_name = { contains: name, mode: 'insensitive' };
    const adm = q.admission_no?.trim();
    if (adm) where.admission_no = { contains: adm, mode: 'insensitive' };

    const enrWhere = teacher ? { session: { is_current: true } } : q.session ? { session_id: q.session } : { session: { is_current: true } };
    const [total, rows] = await Promise.all([
      this.prisma.student.count({ where }),
      this.prisma.student.findMany({ where, include: this.include(enrWhere), orderBy: [{ full_name: 'asc' }, { id: 'asc' }], skip: (page - 1) * pageSize, take: pageSize }),
    ]);
    return { data: rows.map((r: any) => this.toStudent(r)), meta: { page, page_size: pageSize, total } };
  }

  async get(user: AuthUser, id: string) {
    await this.assertVisible(user, id);
    return this.load(id);
  }

  private async load(id: string) {
    const row = await this.prisma.student.findUnique({ where: { id }, include: this.include({ session: { is_current: true } }) });
    if (!row) throw notFound('Student not found');
    return this.toStudent(row);
  }

  async create(dto: StudentCreateDto) {
    const errors: FieldErr[] = [];
    const admissionNo = dto.admission_no.trim();
    if (!admissionNo) errors.push({ field: 'admission_no', message: 'admission_no must not be blank' });
    let dob: Date | undefined;
    if (dto.dob) { dob = parseDate(dto.dob) ?? undefined; if (!dob) errors.push({ field: 'dob', message: 'dob is not a valid date' }); }
    const guardians = dto.guardians ? this.normalizeGuardians(dto.guardians, 'guardians', errors) : [];
    if (dto.enrollment) await this.resolveEnrollment(dto.enrollment, 'enrollment.', errors);
    if (errors.length) throw validation('Validation failed', errors);
    await this.assertAdmissionFree(admissionNo);
    try {
      const row = await this.prisma.student.create({
        data: {
          admission_no: admissionNo,
          full_name: dto.full_name.trim(),
          dob,
          gender: dto.gender,
          address: dto.address,
          ...(guardians.length ? { guardians: { create: guardians } } : {}),
          ...(dto.enrollment ? { enrollments: { create: { session_id: dto.enrollment.session_id, class_id: dto.enrollment.class_id, section_id: dto.enrollment.section_id, roll_no: dto.enrollment.roll_no } } } : {}),
        },
        include: { guardians: true, enrollments: true },
      });
      return this.toStudent(row);
    } catch (e) {
      if (isUniqueViolation(e)) throw conflict(`Admission number ${admissionNo} already exists`);
      throw e;
    }
  }

  async update(id: string, dto: StudentUpdateDto) {
    const existing = await this.prisma.student.findUnique({ where: { id }, select: { id: true } });
    if (!existing) throw notFound('Student not found');
    let dob: Date | undefined;
    if (dto.dob !== undefined) {
      dob = parseDate(dto.dob) ?? undefined;
      if (!dob) throw validation('Validation failed', [{ field: 'dob', message: 'dob is not a valid date' }]);
    }
    await this.prisma.student.update({
      where: { id },
      data: { full_name: dto.full_name?.trim(), dob, gender: dto.gender, address: dto.address, is_active: dto.is_active },
    });
    return this.load(id);
  }

  async enroll(id: string, dto: EnrollmentCreateDto) {
    const student = await this.prisma.student.findUnique({ where: { id }, select: { id: true } });
    if (!student) throw notFound('Student not found');
    const errors: FieldErr[] = [];
    await this.resolveEnrollment(dto, '', errors);
    if (errors.length) throw validation('Validation failed', errors);
    const dup = await this.prisma.enrollment.findUnique({ where: { student_id_session_id: { student_id: id, session_id: dto.session_id } }, select: { id: true } });
    if (dup) throw conflict('Student is already enrolled in this session');
    try {
      const row = await this.prisma.enrollment.create({ data: { student_id: id, session_id: dto.session_id, class_id: dto.class_id, section_id: dto.section_id, roll_no: dto.roll_no } });
      return this.toEnrollment(row);
    } catch (e) {
      if (isUniqueViolation(e)) throw conflict('Student is already enrolled in this session');
      throw e;
    }
  }

  // ---------- photo ----------
  async uploadPhoto(id: string, file?: UploadedFileLike) {
    const bad = (message: string) => validation('Validation failed', [{ field: 'file', message }]);
    if (!file || !file.buffer?.length) throw bad('file is required');
    if (file.size > MAX_PHOTO_BYTES || file.buffer.length > MAX_PHOTO_BYTES) throw bad('Photo must be 2 MB or smaller');
    const kind = Object.values(PHOTO_TYPES).find((t) => t.match(file.buffer));
    // The declared type is only a cross-check; the real type comes from the file's own bytes.
    if (!kind || (file.mimetype && file.mimetype !== kind.mime)) throw bad('Photo must be a JPEG, PNG or WebP image');
    const student = await this.prisma.student.findUnique({ where: { id }, select: { id: true, photo_url: true } });
    if (!student) throw notFound('Student not found');
    const saved = await this.storage.save({ buffer: file.buffer, extension: kind.ext, folder: 'students' }); // name is generated, never the client's
    await this.prisma.student.update({ where: { id }, data: { photo_url: saved.url } });
    if (student.photo_url) await this.storage.remove(student.photo_url).catch(() => undefined);
    return this.load(id);
  }

  // ---------- guardians ----------
  async listGuardians(user: AuthUser, id: string) {
    await this.assertVisible(user, id);
    const rows = await this.prisma.guardian.findMany({ where: { student_id: id }, orderBy: [{ is_primary: 'desc' }, { name: 'asc' }] });
    return rows.map((g: any) => this.toGuardian(g));
  }

  async createGuardian(id: string, dto: GuardianCreateDto) {
    const student = await this.prisma.student.findUnique({ where: { id }, select: { id: true } });
    if (!student) throw notFound('Student not found');
    const e164 = normalizePhone(dto.whatsapp_e164);
    if (!e164) throw validation('Validation failed', [{ field: 'whatsapp_e164', message: 'Invalid phone number; expected E.164 or a local number such as 03001234567' }]);
    const row = await this.prisma.$transaction(async (tx: any) => {
      const count = await tx.guardian.count({ where: { student_id: id } });
      const primary = count === 0 || dto.is_primary === true;
      if (primary && count > 0) await tx.guardian.updateMany({ where: { student_id: id, is_primary: true }, data: { is_primary: false } });
      return tx.guardian.create({ data: { student_id: id, name: dto.name.trim(), relation: dto.relation?.trim() || 'guardian', whatsapp_e164: e164, is_primary: primary } });
    });
    return this.toGuardian(row);
  }

  async updateGuardian(id: string, guardianId: string, dto: GuardianUpdateDto) {
    const g = await this.prisma.guardian.findFirst({ where: { id: guardianId, student_id: id } });
    if (!g) throw notFound('Guardian not found');
    const errors: FieldErr[] = [];
    let e164: string | undefined;
    if (dto.whatsapp_e164 !== undefined) {
      e164 = normalizePhone(dto.whatsapp_e164) ?? undefined;
      if (!e164) errors.push({ field: 'whatsapp_e164', message: 'Invalid phone number; expected E.164 or a local number such as 03001234567' });
    }
    if (dto.is_primary === false && g.is_primary) errors.push({ field: 'is_primary', message: 'A student must have one primary guardian; mark another guardian as primary instead' });
    if (errors.length) throw validation('Validation failed', errors);
    const row = await this.prisma.$transaction(async (tx: any) => {
      if (dto.is_primary === true && !g.is_primary) await tx.guardian.updateMany({ where: { student_id: id, id: { not: guardianId } }, data: { is_primary: false } });
      return tx.guardian.update({ where: { id: guardianId }, data: { name: dto.name?.trim(), relation: dto.relation?.trim(), whatsapp_e164: e164, is_primary: dto.is_primary } });
    });
    return this.toGuardian(row);
  }

  // ---------- CSV import ----------
  async importCsv(file: UploadedFileLike | undefined, dryRun: boolean) {
    const bad = (message: string) => validation('Validation failed', [{ field: 'file', message }]);
    if (!file || !file.buffer?.length) throw bad('file is required');
    if (file.size > MAX_CSV_BYTES || file.buffer.length > MAX_CSV_BYTES) throw bad('CSV must be 5 MB or smaller');
    const table = parseCsv(file.buffer.toString('utf8'));
    if (!table.length) throw bad('CSV is empty');
    const header = table[0].map((h) => h.trim().toLowerCase());
    const missing = ['admission_no', 'full_name'].filter((c) => !header.includes(c));
    if (missing.length) throw validation('Validation failed', missing.map((c) => ({ field: 'file', message: `Missing required column: ${c}` })));
    const body = table.slice(1);
    if (body.length > MAX_IMPORT_ROWS) throw bad(`At most ${MAX_IMPORT_ROWS} rows per import`);

    const [classes, sessions] = await Promise.all([
      this.prisma.class.findMany({ include: { sections: true } }),
      this.prisma.academicSession.findMany(),
    ]);
    const current = sessions.find((s: any) => s.is_current);
    const wanted = body.map((r) => (r[header.indexOf('admission_no')] ?? '').trim()).filter(Boolean);
    const existing = new Set((await this.prisma.student.findMany({ where: { admission_no: { in: wanted } }, select: { admission_no: true } })).map((s: any) => s.admission_no));
    const seen = new Set<string>();

    const errors: { row: number; message: string }[] = [];
    let created = 0;
    for (let i = 0; i < body.length; i++) {
      const cells = body[i];
      if (cells.every((c) => !c.trim())) continue;
      const rowNo = i + 2; // header is row 1
      const get = (name: string) => { const idx = header.indexOf(name); return idx < 0 ? '' : (cells[idx] ?? '').trim(); };
      const problems: string[] = [];

      const admissionNo = get('admission_no');
      const fullName = get('full_name');
      if (!admissionNo) problems.push('admission_no is required');
      else if (admissionNo.length > 50) problems.push('admission_no is too long');
      else if (existing.has(admissionNo)) problems.push(`admission_no ${admissionNo} already exists`);
      else if (seen.has(admissionNo)) problems.push(`admission_no ${admissionNo} is duplicated in this file`);
      if (!fullName) problems.push('full_name is required');
      else if (fullName.length > 150) problems.push('full_name is too long');

      let dob: Date | undefined;
      if (get('dob')) { dob = parseDate(get('dob')) ?? undefined; if (!dob) problems.push('dob must be a valid YYYY-MM-DD date'); }
      const gender = get('gender').toLowerCase();
      if (gender && !['male', 'female', 'other'].includes(gender)) problems.push('gender must be male, female or other');

      let guardian: { name: string; relation: string; whatsapp_e164: string; is_primary: boolean } | undefined;
      const gName = get('guardian_name');
      const gPhone = get('guardian_whatsapp');
      if (gName || gPhone) {
        if (!gName) problems.push('guardian_name is required when guardian_whatsapp is given');
        const e164 = gPhone ? normalizePhone(gPhone) : null;
        if (!gPhone) problems.push('guardian_whatsapp is required when guardian_name is given');
        else if (!e164) problems.push('guardian_whatsapp is not a valid phone number');
        if (gName && e164) guardian = { name: gName, relation: get('guardian_relation') || 'guardian', whatsapp_e164: e164, is_primary: true };
      }

      let enrollment: { session_id: string; class_id: string; section_id: string; roll_no?: string } | undefined;
      const cName = get('class');
      const sName = get('section');
      if (cName || sName) {
        const cls = classes.find((c: any) => c.name.toLowerCase() === cName.toLowerCase());
        const sec = cls?.sections.find((s: any) => s.name.toLowerCase() === sName.toLowerCase());
        const sessName = get('session');
        const sess = sessName ? sessions.find((s: any) => s.name.toLowerCase() === sessName.toLowerCase()) : current;
        if (!cName || !sName) problems.push('class and section must be given together');
        else if (!cls) problems.push(`class "${cName}" does not exist`);
        else if (!sec) problems.push(`section "${sName}" does not exist in class "${cName}"`);
        if (!sess) problems.push(sessName ? `session "${sessName}" does not exist` : 'no current session; give a session column');
        if (cls && sec && sess) enrollment = { session_id: sess.id, class_id: cls.id, section_id: sec.id, roll_no: get('roll_no') || undefined };
      }

      if (problems.length) { errors.push({ row: rowNo, message: problems.join('; ') }); continue; }
      seen.add(admissionNo);
      if (dryRun) { created++; continue; }
      try {
        await this.prisma.$transaction(async (tx: any) => {
          await tx.student.create({
            data: {
              admission_no: admissionNo, full_name: fullName, dob, gender: (gender || undefined) as never, address: get('address') || undefined,
              ...(guardian ? { guardians: { create: [guardian] } } : {}),
              ...(enrollment ? { enrollments: { create: enrollment } } : {}),
            },
          });
        });
        created++;
      } catch (e) {
        errors.push({ row: rowNo, message: isUniqueViolation(e) ? `admission_no ${admissionNo} already exists` : 'Row could not be saved' });
      }
    }
    return { created, updated: 0, rejected: errors.length, errors };
  }
}
