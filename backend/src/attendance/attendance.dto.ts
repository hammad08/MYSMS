import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength, registerDecorator, ValidateNested,
} from 'class-validator';
import { PaginationQuery } from '../common/http/pagination';
import { trimmed } from '../staff/dto.helpers';
import { isDate } from './dates';

export const STATUSES = ['present', 'absent', 'late', 'leave'] as const;
export type Status = (typeof STATUSES)[number];
export type Source = 'qr' | 'manual';
/** A phone that was offline for long sends its entries in several requests. */
export const MAX_SYNC = 500;
const MAX_SECTION = 500;

/** A real calendar date, so 2026-02-30 is refused too. */
export const IsDay = () => (target: object, propertyName: string) => registerDecorator({
  name: 'isDay', target: target.constructor, propertyName, validator: { validate: isDate, defaultMessage: () => `${propertyName} must be a date such as 2026-12-22` },
});
/** A moment with its zone (Z or an offset), so the server never has to guess. */
export const IsInstant = () => (target: object, propertyName: string) => registerDecorator({
  name: 'isInstant', target: target.constructor, propertyName,
  validator: {
    validate: (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/.test(v) && isDate(v.slice(0, 10)) && !Number.isNaN(Date.parse(v)),
    defaultMessage: () => `${propertyName} must be a date and time with a zone, such as 2026-12-22T03:10:00Z`,
  },
});

export class ScanDto {
  @IsString() @MaxLength(500) token!: string;
  /** Left out by the gate phone, which serves the whole school. */
  @IsOptional() @IsUUID() section_id?: string;
  @IsDay() date!: string;
  @IsUUID() client_uuid!: string;
  @IsInstant() scanned_at!: string;
}

export class ManualItemDto {
  @IsUUID() student_id!: string;
  @IsIn(STATUSES) status!: Status;
  @IsOptional() @IsUUID() client_uuid?: string;
}
const sameStudent = (e: { student_id?: string }) => e?.student_id;

export class ManualDto {
  @IsUUID() section_id!: string;
  @IsDay() date!: string;
  /** Never empty: saving marks the day as taken. When every child was scanned, use review/confirm. */
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(MAX_SECTION) @ArrayUnique(sameStudent, { message: 'a student may appear only once' }) @ValidateNested({ each: true }) @Type(() => ManualItemDto) entries!: ManualItemDto[];
}

export class SyncItemDto {
  @IsUUID() client_uuid!: string;
  @IsUUID() student_id!: string;
  @IsOptional() @IsUUID() section_id?: string;
  @IsDay() date!: string;
  @IsIn(STATUSES) status!: Status;
  @IsIn(['qr', 'manual']) source!: Source;
  @IsInstant() recorded_at!: string;
  /** The scanned card. The server checks it again, so a card reported lost while the phone was offline is caught. */
  @IsOptional() @IsString() @MaxLength(500) token?: string;
}
export class SyncDto {
  @IsString() @MinLength(1) @MaxLength(100) device_id!: string;
  @IsArray() @ArrayMaxSize(MAX_SYNC) @ValidateNested({ each: true }) @Type(() => SyncItemDto) entries!: SyncItemDto[];
}

export class StatusQuery {
  @IsOptional() @IsDay() date?: string;
}
export class DayQuery {
  @IsUUID() sectionId!: string;
  @IsDay() date!: string;
}
export class DecisionDto {
  @IsUUID() student_id!: string;
  @IsIn(STATUSES) status!: Status;
}
export class ConfirmDto {
  @IsUUID() section_id!: string;
  @IsDay() date!: string;
  @IsArray() @ArrayMaxSize(MAX_SECTION) @ArrayUnique(sameStudent, { message: 'a student may appear only once' }) @ValidateNested({ each: true }) @Type(() => DecisionDto) decisions!: DecisionDto[];
}
export class CorrectDto {
  @IsIn(STATUSES) status!: Status;
  @trimmed() @IsString() @MinLength(3) @MaxLength(500) reason!: string;
  /** The status that the person saw. A correction made without internet arrives late and must not undo one made meanwhile. */
  @IsOptional() @IsIn(STATUSES) base_status?: Status;
}
export class ConflictQuery extends PaginationQuery {
  @IsOptional() @IsUUID() sectionId?: string;
  @IsOptional() @Transform(({ obj }) => (obj.resolved === 'true' ? true : obj.resolved === 'false' ? false : obj.resolved)) @IsBoolean() resolved?: boolean;
}
export class MonthQuery {
  @IsUUID() sectionId!: string;
  @Matches(/^20\d{2}-(0[1-9]|1[0-2])$/, { message: 'month must look like 2026-12' }) month!: string;
}
export class RangeQuery {
  @IsOptional() @IsDay() from?: string;
  @IsOptional() @IsDay() to?: string;
}
