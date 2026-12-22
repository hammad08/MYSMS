import { Type } from 'class-transformer';
import { Allow, ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsOptional, IsString, IsUUID, ValidateNested } from 'class-validator';

export class ConfigQuery {
  @IsUUID() session!: string;
  @IsUUID() class!: string;
  @IsUUID() term!: string;
}

export class SubjectConfigDto {
  @IsUUID() subject_id!: string;
  /** string or number; parsed with decimal.js in the service so errors are reported per row */
  @Allow() max_marks!: unknown;
  @IsOptional() @Allow() pass_marks?: unknown;
}

export class ConfigUpdateDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => SubjectConfigDto)
  subjects!: SubjectConfigDto[];
  @IsOptional() @IsBoolean() confirm?: boolean;
  @IsOptional() @IsBoolean() confirm_marks_exist?: boolean;
}

export class MarksQuery {
  @IsUUID() class!: string;
  @IsUUID() section!: string;
  @IsUUID() subject!: string;
  @IsUUID() term!: string;
}

export class MarkCellDto {
  @IsString() student_id!: string;
  @IsOptional() @Allow() obtained_marks?: unknown;
  @IsOptional() @IsBoolean() is_absent?: boolean;
  /** concurrency token from GET /marks; `update_at` accepted as an alias */
  @IsOptional() @IsString() updated_at?: string | null;
  @IsOptional() @IsString() update_at?: string | null;
}

export class MarksBulkDto {
  @IsUUID() class_id!: string;
  @IsUUID() section_id!: string;
  @IsUUID() subject_id!: string;
  @IsUUID() term_id!: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => MarkCellDto)
  marks!: MarkCellDto[];
}
