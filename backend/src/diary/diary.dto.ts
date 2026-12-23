import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsInt, IsOptional, IsString, IsUUID, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';
import { IsDay } from '../attendance/attendance.dto';
import { PaginationQuery } from '../common/http/pagination';
import { trimmed } from '../staff/dto.helpers';

const MAX_LINES = 40;

export class DiaryLineDto {
  @IsUUID() subject_id!: string;
  @trimmed() @IsString() @MinLength(1) @MaxLength(2000) homework!: string;
  @IsOptional() @trimmed() @IsString() @MaxLength(1000) notes?: string | null;
  @IsOptional() @IsDay() deadline?: string | null;
}
const oneEach = [(l: { subject_id?: string }) => l?.subject_id, { message: 'a subject may appear only once' }] as const;

export class DiaryCreateDto {
  @IsUUID() section_id!: string;
  @IsDay() date!: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(MAX_LINES) @ArrayUnique(...oneEach) @ValidateNested({ each: true }) @Type(() => DiaryLineDto) lines!: DiaryLineDto[];
}
export class DiaryPatchDto {
  /** May be empty when a subject teacher removes the only line of theirs and other subjects remain. */
  @IsArray() @ArrayMaxSize(MAX_LINES) @ArrayUnique(...oneEach) @ValidateNested({ each: true }) @Type(() => DiaryLineDto) lines!: DiaryLineDto[];
  /** The version being edited. When given, the edit is refused if someone else changed the diary in between. */
  @IsOptional() @IsInt() @Min(1) base_version?: number;
}
export class DiarySendDto {
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @ArrayUnique() @IsUUID(undefined, { each: true }) student_ids?: string[] | null;
  /** The version the sender has read. When given, nothing is sent if someone changed the diary in between. */
  @IsOptional() @IsInt() @Min(1) version?: number;
}
export class DiaryListQuery extends PaginationQuery {
  @IsOptional() @IsUUID() sectionId?: string;
  @IsOptional() @IsDay() date?: string;
  @IsOptional() @IsDay() from?: string;
  @IsOptional() @IsDay() to?: string;
}
