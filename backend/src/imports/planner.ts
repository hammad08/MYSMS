import type { Tx } from '../tenancy/prisma-client';
import type { StudentPatchDto } from '../students/students.dto';
import { COLUMN, Field } from './columns';
import { checkRow, CheckedRow, RawRow, RowError, SectionOption } from './rows';

export type OnExisting = 'skip' | 'update';
interface Current { sectionId: string; rollNo: number | null }
interface Known {
  id: string; admissionNo: string; name: string; gender: string; dateOfBirth: Date; address: string; fatherName: string; guardianName: string | null;
  fatherCnicHash: string | null; whatsappNumber: string | null; whatsappOptIn: boolean; preferredLanguage: string | null; monthlyFee: number | null; feeDiscount: number; deletedAt: Date | null;
}
export interface PlannedRow extends CheckedRow {
  cnicHash: string | null;
  section?: SectionOption;
  /** The student of the school this row is about; undefined for a new one. */
  existing?: Known;
  current?: Current;
}

export interface PlanTools {
  yearId: string;
  cnicHash(cnic: string): string | null;
  /** The numbers of these that replied STOP. */
  stopped(db: Tx, numbers: string[]): Promise<Set<string>>;
}

const nameKey = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();
const identity = (name: string, dob: string, hash: string) => `${nameKey(name)}|${dob}|${hash}`;
const day = (d: Date) => d.toISOString().slice(0, 10);
const place = (sectionId: string, roll: number) => `${sectionId}|${roll}`;
const groups = <T>(rows: T[], by: (r: T) => string | null | undefined) => {
  const m = new Map<string, T[]>();
  for (const r of rows) { const k = by(r); if (k) m.set(k, [...(m.get(k) ?? []), r]); }
  return m;
};

/** The sections of a session that students can be put in. */
export async function sectionsOf(db: Tx, yearId: string): Promise<SectionOption[]> {
  const rows = await db.section.findMany({
    where: { deletedAt: null, class: { deletedAt: null, academicYearId: yearId } }, include: { class: { select: { name: true } } },
    orderBy: [{ class: { displayOrder: 'asc' } }, { class: { name: 'asc' } }, { name: 'asc' }],
  });
  return rows.map((s) => ({ id: s.id, name: s.name, className: s.class.name }));
}

/**
 * Checks all rows against each other and against the school, by the rules for adding one student by hand (StudentsService.create):
 * the same name, birth date and father's CNIC is the same child, admission numbers are never used twice, and a number that replied
 * STOP cannot be given permission. Reads only, so the preview and the import ask the same question.
 */
export async function planRows(db: Tx, raw: RawRow[], mode: OnExisting, tools: PlanTools): Promise<PlannedRow[]> {
  const sections = await sectionsOf(db, tools.yearId), byId = new Map(sections.map((s) => [s.id, s]));
  const rows: PlannedRow[] = raw.map((r) => {
    const c = checkRow(r, sections);
    return { ...c, cnicHash: c.dto.father_cnic ? tools.cnicHash(c.dto.father_cnic) : null, section: byId.get(c.dto.section_id) };
  });
  const fail = (r: PlannedRow, f: Field, code: string, message: string, detail: string | null = null) => {
    const column = COLUMN[f].title;
    if (!r.errors.some((e) => e.column === column)) r.errors.push({ row: r.raw.row, column, code, message, detail });
  };
  const others = (all: PlannedRow[], self: PlannedRow) => {
    const n = all.filter((x) => x !== self).map((x) => x.raw.row), first = n.slice(0, 3).join(', ');
    return { text: `row ${first}${n.length > 3 ? ' and more' : ''}`, rows: `${first}${n.length > 3 ? ' …' : ''}` };
  };

  // ---- which rows are about a student the school already has
  const hashes = [...new Set(rows.flatMap((r) => r.cnicHash ?? []))], numbers = [...new Set(rows.flatMap((r) => r.dto.admission_no ?? []))];
  const known: Known[] = await db.student.findMany({ where: { OR: [{ admissionNo: { in: numbers } }, { fatherCnicHash: { in: hashes }, deletedAt: null }] }, orderBy: { createdAt: 'asc' } });
  const byNumber = new Map(known.map((s) => [s.admissionNo, s]));
  const byIdentity = new Map<string, Known>();
  for (const s of known) if (!s.deletedAt && s.fatherCnicHash) { const k = identity(s.name, day(s.dateOfBirth), s.fatherCnicHash); if (!byIdentity.has(k)) byIdentity.set(k, s); }
  const identityOf = (r: PlannedRow) => (r.dto.name && r.dto.date_of_birth && r.cnicHash ? identity(r.dto.name, r.dto.date_of_birth, r.cnicHash) : null);

  for (const r of rows) {
    const id = identityOf(r), same = id ? byIdentity.get(id) : undefined, holder = r.dto.admission_no ? byNumber.get(r.dto.admission_no) : undefined;
    if (!holder) {
      if (same && r.dto.admission_no) fail(r, 'admission_no', 'student_exists', `This student is already in the list, with admission number ${same.admissionNo}`, same.admissionNo);
      else r.existing = same;
      continue;
    }
    if (holder.deletedAt) { fail(r, 'admission_no', 'number_reserved', 'This admission number belonged to a removed student and cannot be used again'); continue; }
    if (!id) continue; // the row has other errors, which come first
    // One of the three may have been corrected in the file. With less in common it is somebody else, who must not be overwritten.
    const alike = [nameKey(holder.name) === nameKey(r.dto.name), day(holder.dateOfBirth) === r.dto.date_of_birth, holder.fatherCnicHash === r.cnicHash].filter(Boolean).length;
    if (alike < 2) fail(r, 'admission_no', 'number_taken', `This admission number belongs to another student, ${holder.name}`, holder.name);
    else if (same && same.id !== holder.id) fail(r, 'name', 'student_exists', `This student is already in the list, with admission number ${same.admissionNo}`, same.admissionNo);
    else r.existing = holder;
  }

  // ---- rows against each other
  for (const all of groups(rows, identityOf).values()) for (const r of all.slice(1)) fail(r, 'name', 'twice_in_file', `The same student is also in row ${all[0].raw.row}`, `${all[0].raw.row}`);
  for (const all of groups(rows, (r) => r.existing?.id).values()) for (const r of all.slice(1)) fail(r, 'name', 'twice_in_file', `The same student is also in row ${all[0].raw.row}`, `${all[0].raw.row}`);
  for (const all of groups(rows, (r) => r.dto.admission_no).values()) if (all.length > 1) for (const r of all) { const o = others(all, r); fail(r, 'admission_no', 'twice_in_file', `This admission number is also in ${o.text}`, o.rows); }
  for (const all of groups(rows, (r) => (r.section && r.dto.roll_no ? place(r.section.id, r.dto.roll_no) : null)).values()) if (all.length > 1) for (const r of all) { const o = others(all, r); fail(r, 'roll_no', 'twice_in_file', `This roll number is also in ${o.text}, in the same section`, o.rows); }

  // ---- permission
  const stopped = await tools.stopped(db, [...new Set(rows.flatMap((r) => (r.dto.whatsapp_opt_in ? r.dto.whatsapp_number ?? [] : [])))]);
  for (const r of rows) {
    const already = r.existing?.whatsappOptIn && r.existing.whatsappNumber === r.dto.whatsapp_number;
    if (r.dto.whatsapp_opt_in && !already && stopped.has(r.dto.whatsapp_number)) fail(r, 'whatsapp_opt_in', 'opted_out', 'This parent replied STOP, and only the parent can allow messages again. Write No');
  }

  // ---- fees. An empty cell keeps what the student has, so the two may come from different places.
  for (const r of rows) {
    if (r.existing && mode === 'skip') continue;
    const discount = r.dto.fee_discount ?? r.existing?.feeDiscount ?? 0;
    if (discount > (r.dto.monthly_fee ?? r.existing?.monthlyFee ?? 0) && !r.errors.some((e) => e.column === COLUMN.monthly_fee.title)) fail(r, 'fee_discount', 'discount_over_fee', 'The discount is more than the monthly fee');
  }

  // ---- roll numbers in use. A student who moves away in this file frees theirs, but not when their own row has an error.
  const enrolled = await db.enrollment.findMany({ where: { academicYearId: tools.yearId, deletedAt: null, OR: [{ rollNo: { not: null } }, { studentId: { in: rows.flatMap((r) => r.existing?.id ?? []) } }] }, select: { studentId: true, sectionId: true, rollNo: true } });
  const current = new Map(enrolled.map((e) => [e.studentId, e]));
  const holderOf = new Map(enrolled.filter((e) => e.rollNo !== null).map((e) => [place(e.sectionId, e.rollNo!), e.studentId]));
  for (const r of rows) if (r.existing) r.current = current.get(r.existing.id);
  for (let again = true; again;) {
    again = false;
    const leaving = new Set(mode === 'skip' ? [] : rows.filter((r) => r.existing && !r.errors.length && leavesRoll(r)).map((r) => r.existing!.id));
    for (const r of rows) {
      if (r.errors.length || !r.dto.roll_no || (r.existing && mode === 'skip')) continue;
      const holder = holderOf.get(place(r.section!.id, r.dto.roll_no));
      if (holder && holder !== r.existing?.id && !leaving.has(holder)) { fail(r, 'roll_no', 'roll_no_taken', 'Another student of this section already has this roll number'); again = true; }
    }
  }
  return rows;
}

const moves = (r: PlannedRow) => r.current?.sectionId !== r.section!.id;
/** The student gives up the roll number they have now: another number, or another section. */
export const leavesRoll = (r: PlannedRow): boolean => r.current?.rollNo != null && (moves(r) || (r.dto.roll_no !== undefined && r.dto.roll_no !== r.current.rollNo));

/** What the row changes on a student the school already has; null when nothing. An empty cell never clears anything. */
export function changesOf(r: PlannedRow): StudentPatchDto | null {
  const s = r.existing!, d = r.dto, p: StudentPatchDto = {};
  if (d.name !== s.name) p.name = d.name;
  if (d.gender !== s.gender) p.gender = d.gender;
  if (d.date_of_birth !== day(s.dateOfBirth)) p.date_of_birth = d.date_of_birth;
  if (d.father_name !== s.fatherName) p.father_name = d.father_name;
  if (r.cnicHash !== s.fatherCnicHash) p.father_cnic = d.father_cnic;
  if (d.guardian_name && d.guardian_name !== s.guardianName) p.guardian_name = d.guardian_name;
  if (d.address && d.address !== s.address) p.address = d.address;
  if (d.preferred_language && d.preferred_language !== s.preferredLanguage) p.preferred_language = d.preferred_language;
  if (d.monthly_fee !== undefined && d.monthly_fee !== s.monthlyFee) p.monthly_fee = d.monthly_fee;
  if (d.fee_discount !== undefined && d.fee_discount !== s.feeDiscount) p.fee_discount = d.fee_discount;
  if (moves(r)) p.section_id = d.section_id;
  if (d.roll_no !== undefined && (moves(r) || d.roll_no !== r.current?.rollNo)) p.roll_no = d.roll_no;
  if (d.whatsapp_number !== s.whatsappNumber) { p.whatsapp_number = d.whatsapp_number; if (d.whatsapp_opt_in !== undefined) p.whatsapp_opt_in = d.whatsapp_opt_in; }
  else if (d.whatsapp_opt_in !== undefined && d.whatsapp_opt_in !== s.whatsappOptIn) p.whatsapp_opt_in = d.whatsapp_opt_in;
  return Object.keys(p).length ? p : null;
}

export type { RowError };
