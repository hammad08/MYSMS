import { maskCnic } from '../common/http/mask';
import { maskPhone } from './phone';

export type ViewRole = 'admin' | 'teacher';

export interface EnrollmentView {
  id: string; session_id: string; class_id: string; class_name: string; section_id: string; section_name: string; roll_no: number | null;
}

const iso = (d: Date) => d.toISOString();
const dateOnly = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Student detail. Teachers never get CNIC fields, family_id, the fee or the full number; the CNIC is shown only as the masked contract
 * form (admin), and the encrypted value or hash never leave the service.
 */
export function studentView(s: any, enrollment: EnrollmentView | null, role: ViewRole, extras: { cnicPlain?: string | null; familyId?: string | null }) {
  const base: Record<string, unknown> = {
    id: s.id,
    admission_no: s.admissionNo,
    name: s.name,
    gender: s.gender,
    date_of_birth: dateOnly(s.dateOfBirth),
    enrollment,
    father_name: s.fatherName,
    guardian_name: s.guardianName ?? null,
    address: s.address,
    whatsapp_number_masked: s.whatsappNumber ? maskPhone(s.whatsappNumber) : '',
    whatsapp_opt_in: s.whatsappOptIn,
    opted_in_at: s.optedInAt ? iso(s.optedInAt) : null,
    opted_out_by_stop: s.optOutSource === 'stop_reply',
    preferred_language: s.preferredLanguage ?? null,
    qr_version: s.qrVersion,
    created_at: iso(s.createdAt),
    updated_at: iso(s.updatedAt),
  };
  if (s.deletedAt) base.deleted_at = iso(s.deletedAt);
  if (role === 'admin') {
    base.whatsapp_number = s.whatsappNumber ?? null;
    base.father_cnic_masked = extras.cnicPlain ? maskCnic(extras.cnicPlain) : null;
    base.family_id = extras.familyId ?? null;
    base.monthly_fee = s.monthlyFee ?? null;
    base.fee_discount = s.feeDiscount;
  } else {
    base.whatsapp_number = null;
  }
  return base;
}

export function summaryView(s: any, e: EnrollmentView | null) {
  return {
    id: s.id,
    admission_no: s.admissionNo,
    name: s.name,
    ...(s.fatherName === undefined ? {} : { father_name: s.fatherName }),
    class_name: e?.class_name ?? '',
    section_name: e?.section_name ?? '',
    section_id: e?.section_id ?? '',
    roll_no: e?.roll_no ?? null,
    whatsapp_opt_in: s.whatsappOptIn,
    whatsapp_number_masked: s.whatsappNumber ? maskPhone(s.whatsappNumber) : '',
  };
}

export function guardianView(g: any, role: ViewRole) {
  return {
    id: g.id,
    relation: g.relation,
    name: g.name,
    whatsapp_number: role === 'admin' ? g.whatsappNumber : null,
    whatsapp_number_masked: maskPhone(g.whatsappNumber),
    is_primary: g.isPrimary,
    whatsapp_opt_in: g.whatsappOptIn,
    opted_out_by_stop: g.optOutSource === 'stop_reply',
  };
}
