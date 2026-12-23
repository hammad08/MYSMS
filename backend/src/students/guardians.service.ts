import { Injectable } from '@nestjs/common';
import { ApiError } from '../common/errors/api-error';
import { maskPhone } from '../common/http/mask';
import { TenantTx } from '../tenancy/tenant-tx';
import type { Tx } from '../tenancy/prisma-client';
import { RequestContext } from '../tenancy/request-context';
import { asConsent, ConsentState, nextConsent, NO_CONSENT, OptInSource } from './consent';
import { GuardianReplaceDto } from './students.dto';
import { StudentAccessService } from './student-access.service';
import { guardianView } from './student.view';
import { writeAudit } from './student-audit';

export interface SectionRecipient {
  studentId: string;
  admissionNo: string;
  name: string;
  rollNo: number | null;
  sectionId: string;
  sectionName: string;
  className: string;
  preferredLanguage: 'en' | 'ur' | null;
  guardianId: string | null;
  /** Full E.164 number: for the send pipeline only. Never log it, return it or put it in an audit row. */
  whatsappE164: string | null;
  whatsappMasked: string;
  optedIn: boolean;
  optedOutByStop: boolean;
  /** opted in, not STOPped, has a number. Messages still need a template and a valid send. */
  eligible: boolean;
}

export interface PrimaryContact { guardianId: string; whatsappE164: string; whatsappMasked: string; optedIn: boolean; optedOutByStop: boolean }

@Injectable()
export class GuardiansService {
  constructor(
    private readonly tx: TenantTx,
    private readonly access: StudentAccessService,
    private readonly ctx: RequestContext,
  ) {}

  // ------------------------------------------------------------------ HTTP-facing

  list(studentId: string) {
    return this.tx.run(async (db) => {
      await this.access.load(db, studentId);
      const rows = await db.guardian.findMany({ where: { studentId, deletedAt: null }, orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }] });
      const role = this.access.role();
      return { data: rows.map((g) => guardianView(g, role)) };
    });
  }

  replace(studentId: string, dto: GuardianReplaceDto) {
    return this.tx.run(async (db) => {
      await this.access.load(db, studentId);
      await db.$queryRaw`SELECT id FROM students WHERE id = ${studentId}::uuid FOR UPDATE`; // serialise concurrent replaces
      const schoolId = this.ctx.auth!.schoolId!;

      const primaries = dto.guardians.filter((g) => g.is_primary).length;
      if (primaries !== 1) {
        throw ApiError.validation([{ field: 'guardians', code: primaries === 0 ? 'primary_required' : 'multiple_primary', message: 'Exactly one guardian must be the primary contact' }]);
      }
      const numbers = dto.guardians.map((g) => g.whatsapp_number);
      if (new Set(numbers).size !== numbers.length) {
        throw ApiError.validation([{ field: 'guardians', code: 'duplicate_number', message: 'Each guardian needs a different WhatsApp number' }]);
      }

      const existing = await db.guardian.findMany({ where: { studentId, deletedAt: null } });
      const stopped = await this.stoppedNumbers(db, numbers);
      const before = existing.map((g) => ({ id: g.id, whatsapp_number_masked: maskPhone(g.whatsappNumber), is_primary: g.isPrimary, whatsapp_opt_in: g.whatsappOptIn }));

      // Plan first (this is where a STOP conflict throws), then write: demote primaries, drop the ones that went, update or add the rest.
      const byNumber = new Map(existing.map((g) => [g.whatsappNumber, g]));
      const plan = dto.guardians.map((g) => {
        const prev = byNumber.get(g.whatsapp_number) ?? null;
        const base: ConsentState | null = prev ? asConsent(prev) : stopped.get(g.whatsapp_number) ?? null;
        return { g, prev, consent: nextConsent(base, g.whatsapp_opt_in, 'admin') };
      });
      const keep = new Set(plan.filter((p) => p.prev).map((p) => p.prev!.id));

      await db.guardian.updateMany({ where: { studentId, deletedAt: null, isPrimary: true }, data: { isPrimary: false } });
      const dropped = existing.filter((g) => !keep.has(g.id)).map((g) => g.id);
      if (dropped.length) await db.guardian.updateMany({ where: { id: { in: dropped } }, data: { deletedAt: new Date() } });
      for (const { g, prev, consent } of plan) {
        const data = { relation: g.relation, name: g.name, whatsappNumber: g.whatsapp_number, isPrimary: g.is_primary, ...consent };
        if (prev) await db.guardian.update({ where: { id: prev.id }, data });
        else await db.guardian.create({ data: { ...data, schoolId, studentId } });
      }
      const rows = await db.guardian.findMany({ where: { studentId, deletedAt: null }, orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }] });
      await this.mirrorPrimary(db, studentId, rows.find((r) => r.isPrimary)!);
      await writeAudit(db, this.ctx, 'student.guardians_replaced', studentId, before,
        rows.map((g) => ({ id: g.id, whatsapp_number_masked: maskPhone(g.whatsappNumber), is_primary: g.isPrimary, whatsapp_opt_in: g.whatsappOptIn })));
      return { data: rows.map((g) => guardianView(g, this.access.role())) };
    });
  }

  // ------------------------------------------------------------------ used by StudentsService (same transaction)

  /** Consent for the number about to be stored: its current state if some guardian already has it, else a STOP on record for it. */
  async consentForNumber(db: Tx, studentId: string | null, number: string): Promise<ConsentState | null> {
    if (studentId) {
      const own = await db.guardian.findFirst({ where: { studentId, whatsappNumber: number, deletedAt: null } });
      if (own) return asConsent(own);
    }
    return (await this.stoppedNumbers(db, [number])).get(number) ?? null;
  }

  async createPrimary(db: Tx, schoolId: string, studentId: string, g: { relation: string; name: string; number: string; consent: ConsentState }) {
    return db.guardian.create({
      data: { schoolId, studentId, relation: g.relation, name: g.name, whatsappNumber: g.number, isPrimary: true, ...g.consent },
    });
  }

  /** Change the number and/or consent of the primary guardian (the student form edits these), then refresh the student's mirror. */
  async updatePrimaryContact(db: Tx, schoolId: string, student: { id: string; fatherName: string; guardianName: string | null }, change: { number?: string; optIn?: boolean }) {
    const primary = await db.guardian.findFirst({ where: { studentId: student.id, isPrimary: true, deletedAt: null } });
    const number = change.number ?? primary?.whatsappNumber;
    if (!number) return;
    const numberChanged = !!primary && primary.whatsappNumber !== number;
    // Consent belongs to a person's number: a new number starts unconsented unless staff tick the box in the same edit.
    const want = change.optIn ?? (numberChanged ? false : primary?.whatsappOptIn ?? false);
    const prev = numberChanged || !primary ? await this.consentForNumber(db, student.id, number) : asConsent(primary);
    const consent = nextConsent(prev, want, 'admin');
    if (primary) {
      const row = await db.guardian.update({ where: { id: primary.id }, data: { whatsappNumber: number, ...consent } });
      await this.mirrorPrimary(db, student.id, row);
    } else {
      const row = await this.createPrimary(db, schoolId, student.id, {
        relation: student.guardianName ? 'guardian' : 'father', name: student.guardianName ?? student.fatherName, number, consent,
      });
      await this.mirrorPrimary(db, student.id, row);
    }
  }

  /** Copies the primary guardian's number and consent onto the student row (the design keeps them on students too). */
  async mirrorPrimary(db: Tx, studentId: string, row: { whatsappNumber: string } & Record<string, any>) {
    const p = { whatsappNumber: row.whatsappNumber, ...asConsent(row) };
    await db.student.update({
      where: { id: studentId },
      data: {
        whatsappNumber: p.whatsappNumber, whatsappOptIn: p.whatsappOptIn, optedInAt: p.optedInAt, optInSource: p.optInSource,
        optedOutAt: p.optedOutAt, optOutSource: p.optOutSource,
      },
    });
  }

  /** number -> STOP consent state, for numbers that ever replied STOP to this school, also when no guardian has them now. */
  async stoppedNumbers(db: Tx, numbers: string[]): Promise<Map<string, ConsentState>> {
    const rows = await db.whatsappStop.findMany({ where: { whatsappNumber: { in: numbers } } });
    return new Map(rows.map((r) => [r.whatsappNumber, { ...NO_CONSENT, optedOutAt: r.stoppedAt, optOutSource: 'stop_reply' }]));
  }

  /**
   * "school number" of those that replied STOP. Asked again whenever messages are sent: a STOP that arrives while a student with this
   * number is being saved finds no row of that student to switch off.
   */
  private async stops(db: Tx, of: { schoolId: string; number: string | null }[]): Promise<Set<string>> {
    const rows = await db.whatsappStop.findMany({ where: { whatsappNumber: { in: [...new Set(of.flatMap((x) => x.number ?? []))] }, schoolId: { in: [...new Set(of.map((x) => x.schoolId))] } } });
    return new Set(rows.map((r) => `${r.schoolId} ${r.whatsappNumber}`));
  }

  // ------------------------------------------------------------------ for other tasks (messaging, attendance)

  /**
   * One row per active student of a section with the primary guardian's number, consent and masked number. For the send
   * pipeline (results, diary, notices). Pass the caller's transaction (tenant, or system with an explicit schoolId).
   * Does not check teacher scope: the calling route must (TeacherScopeService.assertSection).
   */
  listSectionRecipients(db: Tx, sectionId: string, opts: { academicYearId?: string; schoolId?: string } = {}): Promise<SectionRecipient[]> {
    return this.listRecipients(db, { sectionId, ...opts });
  }

  /** As listSectionRecipients, for a section, a class, one student or, with only a session, the whole school. */
  async listRecipients(db: Tx, who: { sectionId?: string; classId?: string; studentId?: string; academicYearId?: string; schoolId?: string }): Promise<SectionRecipient[]> {
    const classSections = who.classId ? await db.section.findMany({ where: { classId: who.classId, deletedAt: null }, select: { id: true } }) : null;
    const enrollments = await db.enrollment.findMany({
      where: {
        deletedAt: null, student: { deletedAt: null },
        ...(who.sectionId ? { sectionId: who.sectionId } : {}), ...(classSections ? { sectionId: { in: classSections.map((x) => x.id) } } : {}), ...(who.studentId ? { studentId: who.studentId } : {}),
        ...(who.academicYearId ? { academicYearId: who.academicYearId } : {}), ...(who.schoolId ? { schoolId: who.schoolId } : {}),
      },
      include: { student: { include: { guardians: { where: { isPrimary: true, deletedAt: null }, take: 1 } } } },
    });
    const sections = new Map((await db.section.findMany({ where: { id: { in: [...new Set(enrollments.map((e) => e.sectionId))] } }, include: { class: { select: { name: true } } } })).map((x) => [x.id, x]));
    const stops = await this.stops(db, enrollments.map((e) => ({ schoolId: e.schoolId, number: e.student.guardians[0]?.whatsappNumber ?? e.student.whatsappNumber })));
    return enrollments
      .map((e) => {
        const g = e.student.guardians[0] ?? null;
        const number = g?.whatsappNumber ?? e.student.whatsappNumber ?? null;
        const optedIn = g ? g.whatsappOptIn : e.student.whatsappOptIn;
        const stop = (g ? g.optOutSource : e.student.optOutSource) === 'stop_reply' || stops.has(`${e.schoolId} ${number}`);
        return {
          studentId: e.student.id, admissionNo: e.student.admissionNo, name: e.student.name, rollNo: e.rollNo,
          sectionId: e.sectionId, sectionName: sections.get(e.sectionId)!.name, className: sections.get(e.sectionId)!.class.name,
          preferredLanguage: (e.student.preferredLanguage as 'en' | 'ur' | null) ?? null,
          guardianId: g?.id ?? null, whatsappE164: number, whatsappMasked: maskPhone(number), optedIn, optedOutByStop: stop,
          eligible: !!number && optedIn && !stop,
        } satisfies SectionRecipient;
      })
      .sort((a, b) => (a.rollNo ?? Infinity) - (b.rollNo ?? Infinity) || a.name.localeCompare(b.name));
  }

  /** The primary contacts (full number, for sending) by student id. A student without a guardian, or deleted, is absent. */
  async getPrimaryContacts(db: Tx, studentIds: string[]): Promise<Map<string, PrimaryContact>> {
    const rows = await db.guardian.findMany({ where: { studentId: { in: studentIds }, isPrimary: true, deletedAt: null, student: { deletedAt: null } } });
    const stops = await this.stops(db, rows.map((g) => ({ schoolId: g.schoolId, number: g.whatsappNumber })));
    return new Map(rows.map((g) => [g.studentId, {
      guardianId: g.id, whatsappE164: g.whatsappNumber, whatsappMasked: maskPhone(g.whatsappNumber), optedIn: g.whatsappOptIn, optedOutByStop: g.optOutSource === 'stop_reply' || stops.has(`${g.schoolId} ${g.whatsappNumber}`),
    }]));
  }

  /**
   * STOP handling hook (for the WhatsApp webhook task, run in a SystemTx): remembers the number for every school that has or had
   * it or wrote to it, and opts it out on every guardian and student row that carries it, deleted ones too because they can be
   * restored. Returns how many guardians changed. Does not log the number.
   */
  async recordOptOutByNumber(db: Tx, e164: string): Promise<number> {
    const now = new Date();
    await db.$executeRaw`
      INSERT INTO whatsapp_stops (school_id, whatsapp_number, stopped_at)
      SELECT school_id, ${e164}, ${now} FROM (
        SELECT school_id FROM guardians WHERE whatsapp_number = ${e164}
        UNION SELECT school_id FROM students WHERE whatsapp_number = ${e164}
        UNION SELECT school_id FROM messages WHERE recipient_e164 = ${e164}) s
      ON CONFLICT DO NOTHING`;
    // An opt-out by the admin becomes a STOP, which staff cannot take back.
    const where = { whatsappNumber: e164, OR: [{ optOutSource: null }, { optOutSource: { not: 'stop_reply' } }] };
    const changes = { whatsappOptIn: false, optedOutAt: now, optOutSource: 'stop_reply' };
    const g = await db.guardian.updateMany({ where, data: changes });
    await db.student.updateMany({ where, data: changes });
    return g.count;
  }
}

export type { OptInSource };
