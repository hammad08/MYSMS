import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsISO8601, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength, ValidateNested } from 'class-validator';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const STATUSES = ['present', 'absent', 'late', 'leave'] as const;
export type Status = (typeof STATUSES)[number];
export const MAX_BATCH = 500;

export class ScanDto {
  @IsString() @MinLength(1) @MaxLength(256) token!: string;
  @IsUUID() client_event_id!: string;
  @IsISO8601({ strict: true }) scanned_at!: string;
  @IsOptional() @IsUUID() device_id?: string;
}

export class ScanBatchDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(MAX_BATCH) @ValidateNested({ each: true }) @Type(() => ScanDto) scans!: ScanDto[];
}

export class ManualEntryDto {
  @IsUUID() student_id!: string;
  @IsIn(STATUSES) status!: Status;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class ManualAttendanceDto {
  @Matches(DATE, { message: 'date must be YYYY-MM-DD' }) date!: string;
  @IsUUID() class_id!: string;
  @IsUUID() section_id!: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => ManualEntryDto) entries!: ManualEntryDto[];
}

export class CloseDayDto {
  @Matches(DATE, { message: 'date must be YYYY-MM-DD' }) date!: string;
  @IsUUID() class_id!: string;
  @IsUUID() section_id!: string;
  /** Teacher's choices for individual unscanned students; everyone else unscanned becomes absent. */
  @IsOptional() @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => ManualEntryDto) entries?: ManualEntryDto[];
}

export class CorrectionDto {
  @IsIn(STATUSES) status!: Status;
  @IsString() @MinLength(3) @MaxLength(500) reason!: string;
}

export class SectionDateQuery {
  @IsOptional() @IsUUID() class?: string;
  @IsOptional() @IsUUID() section?: string;
  @IsOptional() @Matches(DATE, { message: 'date must be YYYY-MM-DD' }) date?: string;
}
