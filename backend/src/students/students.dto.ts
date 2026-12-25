import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min,
  ValidateIf, ValidateNested,
} from 'class-validator';
import { PaginationQuery } from '../common/http/pagination';
import { normalizePhone } from './phone';

const toE164 = () => Transform(({ value }) => (typeof value === 'string' ? normalizePhone(value) ?? value : value));
const trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));
/** Optional in a PATCH: undefined skips validation, null does not (for fields that cannot be cleared). */
const patchOnly = () => ValidateIf((_o, v) => v !== undefined);

export const CNIC_RE = /^\d{5}-?\d{7}-?\d$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/** Whole rupees. The columns have the same limit. */
export const MAX_FEE = 9_999_999;
const PHONE_MSG = 'Enter a valid WhatsApp number (for example 03001234567 or +923001234567)';

export class StudentListQuery extends PaginationQuery {
  /** Name, admission number or roll number. */
  @IsOptional() @IsString() @MaxLength(100) @trim() q?: string;
  @IsOptional() @IsUUID() classId?: string;
  @IsOptional() @IsUUID() sectionId?: string;
  @IsOptional() @IsString() @MaxLength(50) @trim() admissionNo?: string;
  @IsOptional() @IsUUID() sessionId?: string;
  /** Only students whose parent gets no messages: no number, or the parent has not agreed. */
  @IsOptional() @Transform(({ value }) => (value === 'true' ? true : value === 'false' ? false : value)) @IsBoolean() unreachable?: boolean;
  /** Admin only: list soft-deleted students (to restore them). */
  @IsOptional() @Transform(({ value }) => (value === 'true' ? true : value === 'false' ? false : value)) @IsBoolean() deleted?: boolean;
}

export class StudentCreateDto {
  /** Chosen by a phone that added the student without internet. Sending the same student again then changes nothing. */
  @IsOptional() @IsUUID() id?: string;
  /** Blank or omitted: generated atomically in the school's format. */
  @IsOptional() @IsString() @MaxLength(50) @trim() admission_no?: string;
  @IsString() @IsNotEmpty() @MaxLength(120) @trim() name!: string;
  @IsIn(['M', 'F']) gender!: 'M' | 'F';
  @Matches(DATE_RE, { message: 'date_of_birth must be a date as YYYY-MM-DD' }) @IsISO8601({ strict: true }) date_of_birth!: string;
  @IsUUID() section_id!: string;
  @IsOptional() @IsUUID() session_id?: string;
  @IsOptional() @IsInt() @Min(1) roll_no?: number;
  @IsString() @IsNotEmpty() @MaxLength(120) @trim() father_name!: string;
  @Matches(CNIC_RE, { message: 'father_cnic must be 13 digits, for example 35202-1234567-1' }) father_cnic!: string;
  @IsOptional() @IsString() @MaxLength(120) @trim() guardian_name?: string;
  @toE164() @Matches(/^\+[1-9]\d{7,14}$/, { message: PHONE_MSG }) whatsapp_number!: string;
  /** Never pre-ticked: absent means false. */
  @IsOptional() @IsBoolean() whatsapp_opt_in?: boolean;
  @IsOptional() @IsIn(['en', 'ur']) preferred_language?: 'en' | 'ur';
  @IsString() @MaxLength(500) @trim() address!: string;
  @IsOptional() @IsInt() @Min(0) @Max(MAX_FEE) monthly_fee?: number;
  /** Rupees off the monthly fee, at most all of it. Absent means 0. */
  @IsOptional() @IsInt() @Min(0) @Max(MAX_FEE) fee_discount?: number;
}

/**
 * What the person saw before the change, for a phone that sends it later. A field is refused only when the school has something else by
 * then, and not already the new value. Compared as text, never stored.
 */
export class StudentBaseDto {
  @IsOptional() @IsString() @MaxLength(50) admission_no?: string;
  @IsOptional() @IsString() @MaxLength(120) name?: string;
  @IsOptional() @IsIn(['M', 'F']) gender?: string;
  @IsOptional() @IsString() @MaxLength(10) date_of_birth?: string;
  @IsOptional() @IsUUID() section_id?: string | null;
  @IsOptional() @IsInt() roll_no?: number | null;
  @IsOptional() @IsString() @MaxLength(120) father_name?: string;
  /** Stands for father_cnic, which is never shown: it changes with it. */
  @IsOptional() @IsString() @MaxLength(64) family_id?: string | null;
  @IsOptional() @IsString() @MaxLength(120) guardian_name?: string | null;
  @IsOptional() @IsString() @MaxLength(20) whatsapp_number?: string | null;
  @IsOptional() @IsBoolean() whatsapp_opt_in?: boolean;
  @IsOptional() @IsIn(['en', 'ur']) preferred_language?: string | null;
  @IsOptional() @IsString() @MaxLength(500) address?: string;
  @IsOptional() @IsInt() monthly_fee?: number | null;
  @IsOptional() @IsInt() fee_discount?: number;
}

export class StudentReserveDto {
  /** Admission numbers of the current session. Those that are not used leave a gap. */
  @IsInt() @Min(0) @Max(50) numbers!: number;
  @IsInt() @Min(0) @Max(500) cards!: number;
}

export class StudentPatchDto {
  @IsOptional() @ValidateNested() @Type(() => StudentBaseDto) base?: StudentBaseDto;
  @patchOnly() @IsString() @IsNotEmpty() @MaxLength(50) @trim() admission_no?: string;
  @patchOnly() @IsString() @IsNotEmpty() @MaxLength(120) @trim() name?: string;
  @patchOnly() @IsIn(['M', 'F']) gender?: 'M' | 'F';
  @patchOnly() @Matches(DATE_RE, { message: 'date_of_birth must be a date as YYYY-MM-DD' }) @IsISO8601({ strict: true }) date_of_birth?: string;
  @patchOnly() @IsUUID() section_id?: string;
  @IsOptional() @IsInt() @Min(1) roll_no?: number | null;
  @patchOnly() @IsString() @IsNotEmpty() @MaxLength(120) @trim() father_name?: string;
  @patchOnly() @Matches(CNIC_RE, { message: 'father_cnic must be 13 digits, for example 35202-1234567-1' }) father_cnic?: string;
  @IsOptional() @IsString() @MaxLength(120) @trim() guardian_name?: string | null;
  @patchOnly() @toE164() @Matches(/^\+[1-9]\d{7,14}$/, { message: PHONE_MSG }) whatsapp_number?: string;
  @patchOnly() @IsBoolean() whatsapp_opt_in?: boolean;
  @IsOptional() @IsIn(['en', 'ur']) preferred_language?: 'en' | 'ur' | null;
  @patchOnly() @IsString() @MaxLength(500) @trim() address?: string;
  @IsOptional() @IsInt() @Min(0) @Max(MAX_FEE) monthly_fee?: number | null;
  @patchOnly() @IsInt() @Min(0) @Max(MAX_FEE) fee_discount?: number;
}

export class GuardianWriteDto {
  @IsIn(['father', 'mother', 'guardian', 'other']) relation!: 'father' | 'mother' | 'guardian' | 'other';
  @IsString() @IsNotEmpty() @MaxLength(120) @trim() name!: string;
  @toE164() @Matches(/^\+[1-9]\d{7,14}$/, { message: PHONE_MSG }) whatsapp_number!: string;
  @IsBoolean() is_primary!: boolean;
  @IsBoolean() whatsapp_opt_in!: boolean;
}

export class GuardianReplaceDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(5) @ValidateNested({ each: true }) @Type(() => GuardianWriteDto) guardians!: GuardianWriteDto[];
}
