import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsOptional, IsString, IsUUID, Matches, ValidateIf, ValidateNested } from 'class-validator';
import { TermNo } from '../exams/errors';

const toInt = () => Transform(({ value }) => (typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value));

export class MarksQuery {
  @IsUUID() sectionId!: string;
  @toInt() @IsInt() @IsIn([1, 2, 3]) term!: TermNo;
  @IsOptional() @IsUUID() subjectId?: string;
}

const DECIMAL = /^\d{1,6}(\.\d{1,6})?$/;

/** What the cell held when the phone last heard from the server; obtained null = it was empty. */
export class MarkBaseDto {
  @ValidateIf((_o, v) => v !== null) @IsString() @Matches(DECIMAL, { message: 'obtained must be a non-negative decimal string' }) obtained!: string | null;
  @IsBoolean() is_absent!: boolean;
}

export class MarkEntryDto {
  @IsUUID() enrollment_id!: string;
  @IsUUID() class_subject_id!: string;
  /** Decimal string, or null (not entered; clears the cell). With is_absent true it must be null or "0". */
  @ValidateIf((_o, v) => v !== null) @IsString() @Matches(DECIMAL, { message: 'obtained must be a non-negative decimal string' }) obtained!: string | null;
  @IsBoolean() is_absent!: boolean;
  /** With it, the save is refused as stale when the cell holds something else by now, whoever wrote it and whenever. No clock is involved, so a phone may upload days later. */
  @IsOptional() @ValidateNested() @Type(() => MarkBaseDto) base?: MarkBaseDto;
}

export class MarksBulkDto {
  @IsUUID() section_id!: string;
  @IsInt() @IsIn([1, 2, 3]) term_no!: TermNo;
  @IsArray() @ArrayMaxSize(3000) @ValidateNested({ each: true }) @Type(() => MarkEntryDto) entries!: MarkEntryDto[];
}

export class MarkAutosaveDto {
  @IsUUID() section_id!: string;
  @IsInt() @IsIn([1, 2, 3]) term_no!: TermNo;
  @ValidateNested() @Type(() => MarkEntryDto) entry!: MarkEntryDto;
  /** The updated_at of the cell as the phone last saw it. If someone else saved the cell after that, the save is refused as stale. */
  @IsOptional() @IsISO8601() client_updated_at?: string;
}
