import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { AdmissionNumberService } from '../admissions/admission-number.service';
import { FieldEncryptionService } from '../common/crypto/field-encryption.service';
import { HashService } from '../common/crypto/hash.service';
import { ApiError } from '../common/errors/api-error';
import { paginate, skipTake } from '../common/http/pagination';
import { maskPhone } from '../common/http/mask';
import type { Tx } from '../tenancy/prisma-client';
import { RequestContext } from '../tenancy/request-context';
import { TeacherScopeService } from '../tenancy/teacher-scope.service';
import { TenantTx } from '../tenancy/tenant-tx';
import { ConsentState, nextConsent } from './consent';
import { GuardiansService } from './guardians.service';
import { UNREACHABLE } from '../home/home.service';
import { StudentAccessService } from './student-access.service';
import { auditRow, writeAudit } from './student-audit';
import { EnrollmentView, studentView, summaryView } from './student.view';
import { StudentBaseDto, StudentCreateDto, StudentListQuery, StudentPatchDto } from './students.dto';

export const CNIC_AAD = 'students.father_cnic';

const fieldErr = (field: string, code: string, message: string) => ApiError.validation([{ field, code, message }]);
const dupAdmission = () => new ApiError(409, 'duplicate', 'This admission number is already in use (numbers of deleted students stay reserved)', [{ field: 'admission_no', code: 'number_taken', message: 'Already in use' }]);

@Injectable()
export class StudentsService {
  constructor(
    private readonly tx: TenantTx,
    private readonly access: StudentAccessService,
    private readonly guardians: GuardiansService,
    private readonly numbers: AdmissionNumberService,
    private readonly enc: FieldEncryptionService,
    private readonly hash: HashService,
    private readonly scope: TeacherScopeService,
    private readonly ctx: RequestContext,
  ) {}

  // ------------------------------------------------------------------ list

  list(q: StudentListQuery) {
    return this.tx.run(async (db) => {
      const role = this.access.role();
      const scopeIds = await this.scope.sectionIds(); // null for admin
      if (role === 'teacher' && q.deleted) throw ApiError.forbidden();
      if (scopeIds && scopeIds.length === 0) return paginate([], 0, q);

      const yearId = q.sessionId ?? (await this.access.currentYearId(db));
      const sectionIds = await this.sectionFilter(db, q, scopeIds);
      if (sectionIds && sectionIds.length === 0) return paginate([], 0, q);

      const text = q.q?.trim();
      const where: any = {
        deletedAt: q.deleted ? { not: null } : null,
        enrollments: { some: { deletedAt: null, ...(yearId ? { academicYearId: yearId } : {}), ...(sectionIds ? { sectionId: { in: sectionIds } } : {}) } },
        ...(q.admissionNo ? { admissionNo: { contains: q.admissionNo, mode: 'insensitive' } } : {}),
        ...(q.unreachable ? { AND: [{ OR: UNREACHABLE }] } : {}),
        ...(text ? {
          OR: [
            { name: { contains: text, mode: 'insensitive' } },
            { admissionNo: { contains: text, mode: 'insensitive' } },
            ...(/^\d{1,9}$/.test(text) ? [{ enrollments: { some: { rollNo: Number(text), deletedAt: null, ...(yearId ? { academicYearId: yearId } : {}) } } }] : []),
          ],
        } : {}),
      };
      const [rows, total] = await Promise.all([
        db.student.findMany({ where, orderBy: [{ name: 'asc' }, { id: 'asc' }], ...skipTake(q) }),
        db.student.count({ where }),
      ]);
      const enr = await this.enrollmentsFor(db, rows.map((r) => r.id), yearId);
      return paginate(rows.map((s) => summaryView(s, enr.get(s.id) ?? null)), total, q);
    });
  }

  /** Sections the query may touch: the section filter, the class filter and (for teachers) their assignments, intersected. null = no restriction. */
  private async sectionFilter(db: Tx, q: StudentListQuery, scopeIds: string[] | null): Promise<string[] | null> {
    let ids: string[] | null = scopeIds;
    const intersect = (a: string[]) => { ids = ids ? ids.filter((x) => a.includes(x)) : a; };
    if (q.sectionId) intersect([q.sectionId]);
    if (q.classId) intersect((await db.section.findMany({ where: { classId: q.classId, deletedAt: null }, select: { id: true } })).map((s) => s.id));
    return ids;
  }

  // ------------------------------------------------------------------ read

  get(id: string) {
    return this.tx.run(async (db) => {
      const role = this.access.role();
      const s = await this.access.load(db, id);
      return this.detail(db, s, role);
    });
  }

  family(id: string) {
    return this.tx.run(async (db) => {
      const s = await this.access.load(db, id);
      const yearId = await this.access.currentYearId(db);
      const familyId = this.familyId(s);
      let members: { id: string }[] = [s];
      if (s.fatherCnicHash) members = await db.student.findMany({ where: { fatherCnicHash: s.fatherCnicHash, deletedAt: null }, orderBy: { name: 'asc' } });
      else if (s.whatsappNumber) members = await db.student.findMany({ where: { whatsappNumber: s.whatsappNumber, fatherCnicHash: null, deletedAt: null }, orderBy: { name: 'asc' } });
      const enr = await this.enrollmentsFor(db, members.map((m) => m.id), yearId);
      return { family_id: familyId, members: (members as any[]).map((m) => summaryView(m, enr.get(m.id) ?? null)) };
    });
  }

  // ------------------------------------------------------------------ create

  create(dto: StudentCreateDto) {
    return this.tx.run(async (db) => {
      const schoolId = this.ctx.auth!.schoolId!;
      if (dto.id) {
        // Two sendings of the same student at once wait for each other.
        await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${dto.id}, 0))`;
        const sent = await db.student.findFirst({ where: { id: dto.id } });
        if (sent?.deletedAt) throw ApiError.conflict('This student was added and has been removed since');
        if (sent) return this.detail(db, sent, 'admin');
      }
      const dob = this.parseDob(dto.date_of_birth);
      const { section, year } = await this.resolveSection(db, dto.section_id, dto.session_id);
      const hash = this.hash.cnicHash(dto.father_cnic);
      if (!hash) throw fieldErr('father_cnic', 'invalid_cnic', 'father_cnic must be 13 digits');
      this.assertDiscount(dto.monthly_fee, dto.fee_discount);
      await this.assertNewStudent(db, dto.name, dob, hash);
      await this.assertRollFree(db, section.id, dto.roll_no, null);

      let admissionNo = dto.admission_no?.trim() || '';
      if (admissionNo) {
        if (await db.student.findFirst({ where: { admissionNo }, select: { id: true } })) throw dupAdmission();
        await this.numbers.noteManual(db, schoolId, admissionNo);
      } else {
        admissionNo = await this.numbers.generate(db, schoolId, year.startDate.getUTCFullYear());
      }

      const consent = nextConsent(await this.guardians.consentForNumber(db, null, dto.whatsapp_number), dto.whatsapp_opt_in ?? false, 'admin');
      const student = await db.student.create({ data: { ...(dto.id ? { id: dto.id } : {}), ...this.newStudent(schoolId, admissionNo, dto, consent) } });
      await db.enrollment.create({ data: {
        ...(dto.id ? { id: dto.id } : {}), // the phone knows it then too, and can enter marks before the student has arrived here
        schoolId, studentId: student.id, academicYearId: year.id, sectionId: section.id, rollNo: dto.roll_no ?? null,
      } });
      await this.guardians.createPrimary(db, schoolId, student.id, {
        relation: student.guardianName ? 'guardian' : 'father', name: student.guardianName ?? student.fatherName, number: dto.whatsapp_number, consent,
      });
      await writeAudit(db, this.ctx, 'student.created', student.id, null, this.auditShape(student, section.id));
      return this.detail(db, student, 'admin');
    });
  }

  /**
   * Adds many students in the caller's transaction, all to sections of one session (Excel import). The caller has checked every row
   * by the rules of create() after lockForImport(), so this only writes. Few statements, because 3000 students must fit in one transaction.
   */
  async createMany(db: Tx, year: { id: string; startDate: Date }, dtos: StudentCreateDto[]): Promise<void> {
    if (!dtos.length) return;
    const schoolId = this.ctx.auth!.schoolId!;
    const typed = dtos.flatMap((d) => d.admission_no || []);
    const generated = await this.numbers.reserveMany(db, schoolId, year.startDate.getUTCFullYear(), typed, dtos.length - typed.length);
    const stopped = await this.guardians.stoppedNumbers(db, [...new Set(dtos.map((d) => d.whatsapp_number))]);
    const rows = dtos.map((dto) => {
      const consent = nextConsent(stopped.get(dto.whatsapp_number) ?? null, dto.whatsapp_opt_in ?? false, 'import');
      return { dto, consent, student: { id: randomUUID(), ...this.newStudent(schoolId, dto.admission_no || generated.shift()!, dto, consent) } };
    });
    for (let i = 0; i < rows.length; i += 500) {
      const part = rows.slice(i, i + 500);
      await db.student.createMany({ data: part.map((r) => r.student) });
      await db.enrollment.createMany({ data: part.map(({ dto, student }) => ({ schoolId, studentId: student.id, academicYearId: year.id, sectionId: dto.section_id, rollNo: dto.roll_no ?? null })) });
      await db.guardian.createMany({ data: part.map(({ student: s, consent }) => ({
        schoolId, studentId: s.id, relation: s.guardianName ? 'guardian' : 'father', name: s.guardianName ?? s.fatherName, whatsappNumber: s.whatsappNumber, isPrimary: true, ...consent,
      })) });
      await db.auditLog.createMany({ data: part.map(({ dto, student }) => auditRow(this.ctx, 'student.created', student.id, null, this.auditShape(student, dto.section_id))) });
    }
  }

  /** Nobody can add a student to this school until the caller's transaction ends (see assertNewStudent). */
  async lockForImport(db: Tx): Promise<void> {
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`students:${this.ctx.auth!.schoolId!}`}, 0))`;
  }

  // ------------------------------------------------------------------ update

  update(id: string, dto: StudentPatchDto) {
    return this.tx.run(async (db) => {
      const schoolId = this.ctx.auth!.schoolId!;
      await db.$queryRaw`SELECT id FROM students WHERE id = ${id}::uuid FOR UPDATE`;
      const before = await this.access.load(db, id); // after the lock, so that a change made meanwhile is seen
      const beforeEnr = (await this.enrollmentsFor(db, [id], await this.access.currentYearId(db))).get(id) ?? null;
      if (dto.base) this.assertUnchanged(dto, dto.base, before, beforeEnr);
      const data: Record<string, unknown> = {};

      if (dto.admission_no !== undefined && dto.admission_no !== before.admissionNo) {
        if (await db.student.findFirst({ where: { admissionNo: dto.admission_no, id: { not: id } }, select: { id: true } })) throw dupAdmission();
        await this.numbers.noteManual(db, schoolId, dto.admission_no);
        data.admissionNo = dto.admission_no;
      }
      if (dto.name !== undefined) data.name = dto.name;
      if (dto.gender !== undefined) data.gender = dto.gender;
      if (dto.date_of_birth !== undefined) data.dateOfBirth = this.parseDob(dto.date_of_birth);
      if (dto.father_name !== undefined) data.fatherName = dto.father_name;
      if (dto.guardian_name !== undefined) data.guardianName = dto.guardian_name || null;
      if (dto.address !== undefined) data.address = dto.address;
      if (dto.preferred_language !== undefined) data.preferredLanguage = dto.preferred_language;
      if (dto.monthly_fee !== undefined || dto.fee_discount !== undefined) {
        // Read under the row lock: somebody else may have changed the other of the two since `before`.
        const now = await db.student.findFirstOrThrow({ where: { id }, select: { monthlyFee: true, feeDiscount: true } });
        data.monthlyFee = dto.monthly_fee !== undefined ? dto.monthly_fee : now.monthlyFee;
        data.feeDiscount = dto.fee_discount ?? now.feeDiscount;
        this.assertDiscount(data.monthlyFee as number | null, data.feeDiscount as number);
      }
      if (dto.father_cnic !== undefined) {
        const hash = this.hash.cnicHash(dto.father_cnic);
        if (!hash) throw fieldErr('father_cnic', 'invalid_cnic', 'father_cnic must be 13 digits');
        data.fatherCnicEnc = this.enc.encrypt(this.hash.normalizeCnic(dto.father_cnic)!, CNIC_AAD);
        data.fatherCnicHash = hash; // siblings are linked by this value, so changing it re-links them
      }

      // enrollment: section move and roll number
      if (dto.section_id !== undefined || dto.roll_no !== undefined) {
        const targetSectionId = dto.section_id ?? beforeEnr?.section_id;
        if (!targetSectionId) throw fieldErr('section_id', 'required', 'The student has no section; send section_id');
        const { section, year } = await this.resolveSection(db, targetSectionId, undefined);
        const enr = await db.enrollment.findFirst({ where: { studentId: id, academicYearId: year.id, deletedAt: null } });
        const rollNo = dto.roll_no !== undefined ? dto.roll_no : (enr && enr.sectionId === section.id ? enr.rollNo : null);
        await this.assertRollFree(db, section.id, rollNo ?? undefined, enr?.id ?? null);
        if (enr) await db.enrollment.update({ where: { id: enr.id }, data: { sectionId: section.id, rollNo } });
        else await db.enrollment.create({ data: { schoolId, studentId: id, academicYearId: year.id, sectionId: section.id, rollNo } });
      }

      if (Object.keys(data).length) await db.student.update({ where: { id }, data });
      if (dto.whatsapp_number !== undefined || dto.whatsapp_opt_in !== undefined) {
        const cur = await db.student.findFirstOrThrow({ where: { id } });
        await this.guardians.updatePrimaryContact(db, schoolId, cur, {
          number: dto.whatsapp_number !== undefined && dto.whatsapp_number !== before.whatsappNumber ? dto.whatsapp_number : undefined,
          optIn: dto.whatsapp_opt_in,
        });
      }

      const after = await db.student.findFirstOrThrow({ where: { id } });
      const afterEnr = (await this.enrollmentsFor(db, [id], await this.access.currentYearId(db))).get(id) ?? null;
      await writeAudit(db, this.ctx, 'student.updated', id, this.auditShape(before, beforeEnr?.section_id), this.auditShape(after, afterEnr?.section_id));
      if (before.whatsappOptIn !== after.whatsappOptIn) {
        await writeAudit(db, this.ctx, 'student.whatsapp_opt_in_changed', id,
          { whatsapp_opt_in: before.whatsappOptIn }, { whatsapp_opt_in: after.whatsappOptIn, opt_in_source: after.optInSource, opt_out_source: after.optOutSource });
      }
      return this.detail(db, after, 'admin');
    });
  }

  /**
   * Changes to different fields are combined; for the same field a person has to look. A fee and its discount are one thing, and so are
   * a section and the roll number in it.
   */
  private assertUnchanged(dto: StudentPatchDto, base: StudentBaseDto, s: any, e: EnrollmentView | null) {
    const cnicHash = dto.father_cnic === undefined ? null : this.hash.cnicHash(dto.father_cnic);
    const now: Record<keyof StudentBaseDto, unknown> = {
      admission_no: s.admissionNo, name: s.name, gender: s.gender, date_of_birth: s.dateOfBirth.toISOString().slice(0, 10), section_id: e?.section_id ?? null, roll_no: e?.roll_no ?? null,
      father_name: s.fatherName, family_id: this.familyId(s), guardian_name: s.guardianName ?? null, whatsapp_number: s.whatsappNumber ?? null, whatsapp_opt_in: s.whatsappOptIn,
      preferred_language: s.preferredLanguage ?? null, address: s.address, monthly_fee: s.monthlyFee ?? null, fee_discount: s.feeDiscount,
    };
    const wanted: Record<string, unknown> = { ...dto, guardian_name: dto.guardian_name || null, family_id: cnicHash && this.familyId({ fatherCnicHash: cnicHash, whatsappNumber: null }) };
    const changed = (Object.keys(now) as (keyof StudentBaseDto)[]).filter((f) => base[f] !== undefined && base[f] !== now[f] && !(f in dto || f === 'family_id' ? wanted[f] === now[f] : false));
    const about = (fields: string[], sent: string[]) => (sent.some((f) => (dto as Record<string, unknown>)[f] !== undefined) ? fields.filter((f) => (changed as string[]).includes(f)) : []);
    const alone = ['admission_no', 'name', 'gender', 'date_of_birth', 'father_name', 'guardian_name', 'whatsapp_number', 'whatsapp_opt_in', 'preferred_language', 'address'];
    const clash = [
      ...alone.flatMap((f) => about([f], [f])), ...about(['family_id'], ['father_cnic']),
      ...about(['section_id', 'roll_no'], ['section_id', 'roll_no']), ...about(['monthly_fee', 'fee_discount'], ['monthly_fee', 'fee_discount']),
    ];
    if (clash.length) throw new ApiError(409, 'conflict', 'Somebody else changed the same details', clash.map((f) => ({ field: f === 'family_id' ? 'father_cnic' : f, code: 'changed', message: 'Changed meanwhile' })));
  }

  // ------------------------------------------------------------------ delete / restore

  async remove(id: string): Promise<void> {
    await this.tx.run(async (db) => {
      const s = await this.access.load(db, id); // admin only route; also 404 for unknown or already deleted
      await db.student.update({ where: { id }, data: { deletedAt: new Date() } });
      await writeAudit(db, this.ctx, 'student.deleted', id, this.auditShape(s, undefined), null); // counter and number stay reserved
    });
  }

  restore(id: string) {
    return this.tx.run(async (db) => {
      const s = await this.access.load(db, id, { deleted: true });
      const restored = await db.student.update({ where: { id }, data: { deletedAt: null } });
      await writeAudit(db, this.ctx, 'student.restored', id, null, this.auditShape(s, undefined));
      return this.detail(db, restored, 'admin');
    });
  }

  // ------------------------------------------------------------------ helpers

  /** Opaque family key: from the CNIC hash, else from the number. HMAC of an HMAC, so it cannot be reversed or matched to the stored hash. */
  familyId(s: { fatherCnicHash: string | null; whatsappNumber: string | null }): string | null {
    if (s.fatherCnicHash) return this.hash.hmac('family', s.fatherCnicHash).slice(0, 32);
    if (s.whatsappNumber) return this.hash.hmac('family-number', s.whatsappNumber).slice(0, 32);
    return null;
  }

  private async detail(db: Tx, s: any, role: 'admin' | 'teacher') { return (await this.details(db, [s], role))[0]; }

  /** Whole records, with two reads for all of them. */
  private async details(db: Tx, students: any[], role: 'admin' | 'teacher') {
    const enr = await this.enrollmentsFor(db, students.map((s) => s.id), await this.access.currentYearId(db));
    return students.map((s) => {
      let cnicPlain: string | null = null;
      if (role === 'admin' && s.fatherCnicEnc) {
        try { cnicPlain = this.enc.decrypt(s.fatherCnicEnc, CNIC_AAD); } catch { cnicPlain = null; } // an unreadable value shows as no CNIC, never as an error with details
      }
      return studentView(s, enr.get(s.id) ?? null, role, { cnicPlain, familyId: role === 'admin' ? this.familyId(s) : null });
    });
  }

  /** Every student of a section, as one may see them on their own page: for a phone that keeps the class for when there is no internet. */
  async ofSection(db: Tx, sectionId: string) {
    if (!(await db.section.findFirst({ where: { id: sectionId, deletedAt: null }, select: { id: true } }))) throw ApiError.notFound('Section not found');
    const role = this.access.role();
    if (role === 'teacher' && !(await this.scope.sectionIds())?.includes(sectionId)) throw ApiError.forbidden('You are not assigned to this section');
    const rows = await db.enrollment.findMany({ where: { sectionId, deletedAt: null, student: { deletedAt: null } }, include: { student: true }, orderBy: [{ rollNo: 'asc' }, { studentId: 'asc' }] });
    return this.details(db, rows.map((r) => r.student), role);
  }

  /** The enrollment to show per student: the one in `yearId` when given and present, else the most recent. */
  private async enrollmentsFor(db: Tx, studentIds: string[], yearId: string | null): Promise<Map<string, EnrollmentView>> {
    const out = new Map<string, EnrollmentView>();
    if (!studentIds.length) return out;
    const rows = await db.enrollment.findMany({ where: { studentId: { in: studentIds }, deletedAt: null } });
    const sections = await db.section.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.sectionId))] } }, include: { class: true } });
    const years = await db.academicYear.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.academicYearId))] } }, select: { id: true, startDate: true } });
    const secById = new Map(sections.map((s) => [s.id, s]));
    const start = new Map(years.map((y) => [y.id, y.startDate.getTime()]));
    const best = new Map<string, (typeof rows)[number]>();
    for (const r of rows) {
      const cur = best.get(r.studentId);
      const rank = (e: typeof r) => (e.academicYearId === yearId ? Number.MAX_SAFE_INTEGER : start.get(e.academicYearId) ?? 0);
      if (!cur || rank(r) > rank(cur)) best.set(r.studentId, r);
    }
    for (const [sid, r] of best) {
      const sec = secById.get(r.sectionId);
      out.set(sid, {
        id: r.id, session_id: r.academicYearId, class_id: sec?.classId ?? '', class_name: sec?.class.name ?? '',
        section_id: r.sectionId, section_name: sec?.name ?? '', roll_no: r.rollNo,
      });
    }
    return out;
  }

  private async resolveSection(db: Tx, sectionId: string, sessionId: string | undefined) {
    const section = await db.section.findFirst({ where: { id: sectionId, deletedAt: null, class: { deletedAt: null } }, include: { class: { include: { academicYear: true } } } });
    if (!section) throw fieldErr('section_id', 'not_found', 'Section not found');
    const year = section.class.academicYear;
    if (sessionId && sessionId !== year.id) throw fieldErr('session_id', 'mismatch', 'The section belongs to a different academic session');
    return { section, year };
  }

  /**
   * The same name, birth date and father's CNIC is the same child: added twice by two people, or sent again after the first answer
   * got lost. Both would get every message. The locks make two requests at the same moment wait for each other, and wait for an Excel import.
   */
  private async assertNewStudent(db: Tx, name: string, dateOfBirth: Date, fatherCnicHash: string) {
    await db.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtextextended(${`students:${this.ctx.auth!.schoolId!}`}, 0))`;
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${fatherCnicHash}, 0))`;
    const same = await db.student.findFirst({ where: { name: { equals: name, mode: 'insensitive' }, dateOfBirth, fatherCnicHash, deletedAt: null }, select: { admissionNo: true } });
    if (same) throw new ApiError(409, 'duplicate', `This student is already in the list, with admission number ${same.admissionNo}`, [{ field: 'name', code: 'student_exists', message: 'Same name, date of birth and father' }]);
  }

  private async assertRollFree(db: Tx, sectionId: string, rollNo: number | undefined | null, ownEnrollmentId: string | null) {
    if (rollNo == null) return;
    const clash = await db.enrollment.findFirst({ where: { sectionId, rollNo, deletedAt: null, ...(ownEnrollmentId ? { id: { not: ownEnrollmentId } } : {}) }, select: { id: true } });
    if (clash) throw new ApiError(409, 'duplicate', `Roll number ${rollNo} is already used in this section`, [{ field: 'roll_no', code: 'roll_no_taken', message: 'Already in use' }]);
  }

  private assertDiscount(fee: number | null | undefined, discount: number | undefined) {
    if ((discount ?? 0) > (fee ?? 0)) throw fieldErr('fee_discount', 'discount_over_fee', 'The discount is more than the monthly fee');
  }

  private newStudent(schoolId: string, admissionNo: string, dto: StudentCreateDto, consent: ConsentState) {
    return {
      schoolId, admissionNo, name: dto.name, gender: dto.gender, dateOfBirth: this.parseDob(dto.date_of_birth), address: dto.address ?? '', fatherName: dto.father_name,
      guardianName: dto.guardian_name || null,
      fatherCnicEnc: this.enc.encrypt(this.hash.normalizeCnic(dto.father_cnic)!, CNIC_AAD), fatherCnicHash: this.hash.cnicHash(dto.father_cnic),
      whatsappNumber: dto.whatsapp_number, preferredLanguage: dto.preferred_language ?? null, monthlyFee: dto.monthly_fee ?? null, feeDiscount: dto.fee_discount ?? 0, ...consent,
    };
  }

  private parseDob(v: string): Date {
    const d = new Date(`${v}T00:00:00.000Z`);
    if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) throw fieldErr('date_of_birth', 'invalid_date', 'date_of_birth is not a real date');
    if (d.getTime() > Date.now()) throw fieldErr('date_of_birth', 'in_future', 'date_of_birth cannot be in the future');
    return d;
  }

  /** What goes to the audit log: no CNIC in any form, number masked. */
  private auditShape(s: any, sectionId: string | undefined | null) {
    return {
      admission_no: s.admissionNo, name: s.name, gender: s.gender, section_id: sectionId ?? undefined,
      whatsapp_number_masked: maskPhone(s.whatsappNumber), whatsapp_opt_in: s.whatsappOptIn, preferred_language: s.preferredLanguage ?? null,
      has_father_cnic: !!s.fatherCnicHash, monthly_fee: s.monthlyFee ?? null, fee_discount: s.feeDiscount,
    };
  }
}
