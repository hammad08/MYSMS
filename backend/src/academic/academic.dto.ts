import { IsBoolean, IsISO8601, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';
import { PaginationQuery } from '../common/http/pagination';
import { trimmed } from '../staff/dto.helpers';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const name = () => [trimmed(), IsString(), IsNotEmpty(), MaxLength(100)] as const;
const apply = (...d: PropertyDecorator[]) => (t: object, k: string | symbol) => d.forEach((f) => f(t, k));

export class SessionWriteDto {
  @apply(...name()) name!: string;
  @Matches(DATE) @IsISO8601({ strict: true }) start_date!: string;
  @Matches(DATE) @IsISO8601({ strict: true }) end_date!: string;
  @IsOptional() @IsBoolean() is_current?: boolean;
}
export class SessionPatchDto {
  @IsOptional() @apply(...name()) name?: string;
  @IsOptional() @Matches(DATE) @IsISO8601({ strict: true }) start_date?: string;
  @IsOptional() @Matches(DATE) @IsISO8601({ strict: true }) end_date?: string;
  @IsOptional() @IsBoolean() is_current?: boolean;
}

const order = () => apply(IsOptional(), IsInt(), Min(0), Max(10000));

export class ClassWriteDto {
  @IsUUID() session_id!: string;
  @apply(...name()) name!: string;
  @order() display_order?: number;
}
export class ClassPatchDto {
  @IsOptional() @apply(...name()) name?: string;
  @order() display_order?: number;
}
export class ClassListQuery extends PaginationQuery { @IsOptional() @IsUUID() sessionId?: string }

export class SectionWriteDto {
  @IsUUID() class_id!: string;
  @apply(...name()) name!: string;
}
export class SectionPatchDto { @IsOptional() @apply(...name()) name?: string }
export class SectionListQuery extends PaginationQuery { @IsOptional() @IsUUID() classId?: string }

export class SubjectWriteDto {
  @apply(...name()) name!: string;
  @order() display_order?: number;
}
export class SubjectPatchDto {
  @IsOptional() @apply(...name()) name?: string;
  @order() display_order?: number;
}

export class ClassSubjectWriteDto {
  @IsUUID() class_id!: string;
  @IsUUID() subject_id!: string;
  @order() display_order?: number;
}
export class ClassSubjectPatchDto {
  @IsOptional() @IsUUID() class_id?: string;
  @IsOptional() @IsUUID() subject_id?: string;
  @order() display_order?: number;
}
export class ClassSubjectListQuery extends PaginationQuery { @IsOptional() @IsUUID() classId?: string }
