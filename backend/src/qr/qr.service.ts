import { Injectable } from '@nestjs/common';
import { createHash, KeyObject, randomUUID } from 'crypto';
import * as QRCode from 'qrcode';
import { AdmissionNumberService } from '../admissions/admission-number.service';
import { AuditService } from '../audit/audit.service';
import { ApiError } from '../common/errors/api-error';
import { FieldEncryptionService } from '../common/crypto';
import { StudentAccessService } from '../students/student-access.service';
import { EnrollmentView, summaryView } from '../students/student.view';
import type { Tx } from '../tenancy/prisma-client';
import { RequestContext } from '../tenancy/request-context';
import { TeacherScopeService } from '../tenancy/teacher-scope.service';
import { TenantTx } from '../tenancy/tenant-tx';
import { hasValidSignature, newKeyPair, parseToken, privateKeyOf, publicKeyOf, signToken } from './qr-token';

const AAD = 'school_qr_keys.private_key';
export type QrReason = 'bad_signature' | 'wrong_school' | 'old_version' | 'unknown_student' | 'student_removed';
export type QrCheck = { ok: true; studentId: string } | { ok: false; reason: QrReason; studentId?: string };

/** Current enrollment of a student with class and section names, or null. */
export async function currentEnrollment(db: Tx, studentId: string): Promise<EnrollmentView | null> {
  const e = await db.enrollment.findFirst({ where: { studentId, deletedAt: null, academicYearId: { in: (await db.academicYear.findMany({ where: { isCurrent: true, deletedAt: null }, select: { id: true } })).map((y) => y.id) } } });
  if (!e) return null;
  const s = await db.section.findFirst({ where: { id: e.sectionId }, include: { class: true } });
  return s && { id: e.id, session_id: e.academicYearId, class_id: s.classId, class_name: s.class.name, section_id: s.id, section_name: s.name, roll_no: e.rollNo };
}

@Injectable()
export class QrService {
  constructor(
    private readonly tx: TenantTx, private readonly ctx: RequestContext, private readonly enc: FieldEncryptionService, private readonly audit: AuditService,
    private readonly access: StudentAccessService, private readonly scope: TeacherScopeService, private readonly numbers: AdmissionNumberService,
  ) {}

  private get schoolId() { return this.ctx.auth!.schoolId!; }

  /** The school's key row, made on first use. Two first requests at once still end with one key: the loser reads the winner's. */
  private async key(db: Tx) {
    const cur = await db.schoolQrKey.findFirst({ where: { schoolId: this.schoolId } });
    if (cur) return cur;
    const k = newKeyPair();
    await db.schoolQrKey.createMany({ data: [{ schoolId: this.schoolId, publicKey: k.publicKey, privateKeyEnc: this.enc.encrypt(k.privateKey, AAD) }], skipDuplicates: true });
    return (await db.schoolQrKey.findFirst({ where: { schoolId: this.schoolId } }))!;
  }

  /** Signs cards for students of the caller's school. */
  async signer(db: Tx): Promise<(s: { id: string; qrVersion: number }) => string> {
    const row = await this.key(db);
    const key: KeyObject = privateKeyOf({ publicKey: row.publicKey, privateKey: this.enc.decrypt(row.privateKeyEnc, AAD) });
    return (s) => signToken({ schoolId: this.schoolId, studentId: s.id, version: s.qrVersion }, key);
  }

  /** Checks many cards with one read of the key and the students. The answer order follows the tokens. */
  async check(db: Tx, tokens: string[]): Promise<QrCheck[]> {
    if (!tokens.length) return [];
    const parsed = tokens.map(parseToken);
    const pub = publicKeyOf((await this.key(db)).publicKey);
    const signed = parsed.map((t): QrReason | null => (!t ? 'bad_signature' : t.schoolId !== this.schoolId ? 'wrong_school' : hasValidSignature(t, pub) ? null : 'bad_signature'));
    const ids = [...new Set(parsed.flatMap((t, i) => (t && !signed[i] ? [t.studentId] : [])))];
    const students = new Map((await db.student.findMany({ where: { id: { in: ids } }, select: { id: true, qrVersion: true, deletedAt: true } })).map((s) => [s.id, s]));
    return parsed.map((t, i) => {
      if (!t || signed[i]) return { ok: false, reason: signed[i] ?? 'bad_signature' };
      const s = students.get(t.studentId);
      if (!s) return { ok: false, reason: 'unknown_student' };
      if (s.deletedAt) return { ok: false, reason: 'student_removed' };
      if (s.qrVersion !== t.version) return { ok: false, reason: 'old_version', studentId: s.id };
      return { ok: true, studentId: s.id };
    });
  }

  // ---------------------------------------------------------------- HTTP
  publicKey() {
    return this.tx.run(async (db) => {
      const k = await this.key(db);
      return { school_id: this.schoolId, algorithm: 'Ed25519' as const, key_id: createHash('sha256').update(Buffer.from(k.publicKey, 'base64')).digest('hex').slice(0, 16), public_key: k.publicKey };
    });
  }

  verify(token: string) {
    return this.tx.run(async (db) => {
      const [r] = await this.check(db, [token]);
      if (!r.ok) {
        // A teacher learns that a card is out of date only for a student they may see.
        if (r.studentId) await this.access.assertTeacherMaySee(db, r.studentId);
        return { valid: false, reason: r.reason, student: null };
      }
      await this.access.assertTeacherMaySee(db, r.studentId);
      return { valid: true, reason: null, student: summaryView(await db.student.findFirst({ where: { id: r.studentId } }), await currentEnrollment(db, r.studentId)) };
    });
  }

  card(studentId: string) { return this.tx.run(async (db) => this.view(db, await this.access.load(db, studentId))); }

  /**
   * What an admin's phone needs to add students and print their cards without internet: admission numbers that nobody else gets, and ids
   * with a card already signed for each. The phone never has a key. A card works only once its student has been added.
   */
  reserve(numbers: number, cards: number) {
    return this.tx.run(async (db) => {
      const year = await db.academicYear.findFirst({ where: { isCurrent: true, deletedAt: null } });
      if (!year) throw ApiError.conflict('There is no current session');
      const sign = await this.signer(db);
      return {
        session_id: year.id,
        numbers: numbers ? await this.numbers.reserveMany(db, this.schoolId, year.startDate.getUTCFullYear(), [], numbers) : [],
        cards: Array.from({ length: cards }, () => { const id = randomUUID(); return { student_id: id, token: sign({ id, qrVersion: 1 }) }; }),
      };
    });
  }

  /** The cards of a section as text, and the one that each student gets when theirs is lost, so that both can be printed without internet. */
  sectionTokens(sectionId: string) {
    return this.tx.run(async (db) => {
      if (!(await db.section.findFirst({ where: { id: sectionId, deletedAt: null }, select: { id: true } }))) throw ApiError.notFound('Section not found');
      const rows = await db.enrollment.findMany({ where: { sectionId, deletedAt: null, student: { deletedAt: null } }, include: { student: { select: { id: true, qrVersion: true } } } });
      const sign = await this.signer(db);
      return { data: rows.map(({ student: s }) => ({ student_id: s.id, qr_version: s.qrVersion, token: sign(s), next_token: sign({ id: s.id, qrVersion: s.qrVersion + 1 }) })) };
    });
  }

  /**
   * Lost card: the version goes up, so every card printed before stops working at once. A phone that printed the new card without
   * internet names its version, so that sending this twice does not make that card useless.
   */
  regenerate(studentId: string, version?: number) {
    return this.tx.run(async (db) => {
      await db.$queryRaw`SELECT id FROM students WHERE id = ${studentId}::uuid FOR UPDATE`;
      const cur = await this.access.load(db, studentId);
      if (version !== undefined) {
        if (cur.qrVersion === version) return this.view(db, cur);
        if (cur.qrVersion !== version - 1) throw ApiError.conflict('The card was replaced by somebody else meanwhile. Print it again');
      }
      const next = await db.student.update({ where: { id: studentId }, data: { qrVersion: { increment: 1 } } });
      await this.audit.log('student.qr_regenerate', 'student', studentId, { before: { qr_version: cur.qrVersion }, after: { qr_version: next.qrVersion } });
      return this.view(db, next);
    });
  }

  private async view(db: Tx, s: { id: string; name: string; admissionNo: string; qrVersion: number }) {
    const token = (await this.signer(db))(s), e = await currentEnrollment(db, s.id);
    const png = await QRCode.toBuffer(token, { errorCorrectionLevel: 'M', margin: 4, scale: 8 });
    return {
      student_id: s.id, student_name: s.name, admission_no: s.admissionNo, class_name: e?.class_name ?? '', section_name: e?.section_name ?? '',
      qr_version: s.qrVersion, token, png_base64: png.toString('base64'),
    };
  }

  /** Data for a section's sheet of cards, in roll order. */
  /** Of the whole section, or of one of its students. */
  sectionCards(sectionId: string, studentId?: string) {
    return this.tx.run(async (db) => {
      const sec = await db.section.findFirst({ where: { id: sectionId, deletedAt: null }, include: { class: true } });
      if (!sec) throw ApiError.notFound('Section not found');
      await this.scope.assertSection(sectionId);
      const school = await db.school.findFirst({ where: { id: this.schoolId }, include: { settings: { select: { defaultLanguage: true } } } });
      const rows = await db.enrollment.findMany({ where: { sectionId, ...(studentId ? { studentId } : {}), deletedAt: null, student: { deletedAt: null } }, include: { student: true } });
      if (studentId && !rows.length) throw ApiError.notFound('Student not found in this section');
      rows.sort((a, b) => (a.rollNo ?? Infinity) - (b.rollNo ?? Infinity) || a.student.name.localeCompare(b.student.name));
      const sign = await this.signer(db);
      return {
        school: school!.name, lang: school!.settings?.defaultLanguage === 'ur' ? ('ur' as const) : ('en' as const), className: sec.class.name, sectionName: sec.name,
        cards: rows.map((r) => ({ name: r.student.name, rollNo: r.rollNo, admissionNo: r.student.admissionNo, token: sign(r.student) })),
      };
    });
  }
}
