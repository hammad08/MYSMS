import { IsBoolean, IsISO8601, IsInt, IsNotEmpty, IsObject, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';
import { PaginationQuery } from '../common/http/pagination';
import { trimmed } from '../staff/dto.helpers';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const name = () => [trimmed(), IsString(), IsNotEmpty(), MaxLength(100)] as const;
const apply = (...d: PropertyDecorator[]) => (t: object, k: string | symbol) => d.forEach((f) => f(t, k));

export class SessionWriteDto {
  /** Chosen by a phone that worked without internet. Sent again, it is not added twice. */
  @IsOptional() @IsUUID() id?: string;
  @apply(...name()) name!: string;
  @Matches(DATE) @IsISO8601({ strict: true }) start_date!: string;
  @Matches(DATE) @IsISO8601({ strict: true }) end_date!: string;
  @IsOptional() @IsBoolean() is_current?: boolean;
}
/** What the person saw before, see assertUnchanged. */
export class WithBase { @IsOptional() @IsObject() base?: Record<string, unknown> }

export class SessionPatchDto extends WithBase {
  @IsOptional() @apply(...name()) name?: string;
  @IsOptional() @Matches(DATE) @IsISO8601({ strict: true }) start_date?: string;
  @IsOptional() @Matches(DATE) @IsISO8601({ strict: true }) end_date?: string;
  @IsOptional() @IsBoolean() is_current?: boolean;
}

const order = () => apply(IsOptional(), IsInt(), Min(0), Max(10000));

export class ClassWriteDto {
  /** Chosen by a phone that worked without internet. Sent again, it is not added twice. */
  @IsOptional() @IsUUID() id?: string;
  @IsUUID() session_id!: string;
  @apply(...name()) name!: string;
  @order() display_order?: number;
}
export class ClassPatchDto extends WithBase {
  @IsOptional() @apply(...name()) name?: string;
  @order() display_order?: number;
}
export class ClassListQuery extends PaginationQuery { @IsOptional() @IsUUID() sessionId?: string }

export class SectionWriteDto {
  /** Chosen by a phone that worked without internet. Sent again, it is not added twice. */
  @IsOptional() @IsUUID() id?: string;
  @IsUUID() class_id!: string;
  @apply(...name()) name!: string;
}
export class SectionPatchDto extends WithBase { @IsOptional() @apply(...name()) name?: string }
export class SectionListQuery extends PaginationQuery { @IsOptional() @IsUUID() classId?: string }

export class SubjectWriteDto {
  /** Chosen by a phone that worked without internet. Sent again, it is not added twice. */
  @IsOptional() @IsUUID() id?: string;
  @apply(...name()) name!: string;
  @order() display_order?: number;
}
export class SubjectPatchDto extends WithBase {
  @IsOptional() @apply(...name()) name?: string;
  @order() display_order?: number;
}

export class ClassSubjectWriteDto {
  /** Chosen by a phone that worked without internet. Sent again, it is not added twice. */
  @IsOptional() @IsUUID() id?: string;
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
