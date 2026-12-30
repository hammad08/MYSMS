import { IsBoolean, IsEmail, IsIn, IsObject, IsOptional, IsString, IsUUID, MaxLength, MinLength, ValidateIf } from 'class-validator';
import { PaginationQuery } from '../common/http/pagination';
import { IsPkMobile, lowered, trimmed } from './dto.helpers';

const LANGS = ['en', 'ur'];

export class AdminCreateDto {
  @trimmed() @IsString() @MinLength(1) @MaxLength(120) name!: string;
  @lowered() @IsEmail() @MaxLength(254) email!: string;
  @IsOptional() @IsPkMobile() phone?: string;
  @IsOptional() @IsIn(LANGS) preferred_language?: 'en' | 'ur';
  /** Omitted: the account is created without a password and the person sets one through the identity provider's invite / reset email. */
  @IsOptional() @IsString() @MinLength(10) @MaxLength(72) temporary_password?: string;
}

/** A new password from the platform owner, for an admin who forgot theirs. */
export class AdminUpdateDto {
  @IsString() @MinLength(10) @MaxLength(72) temporary_password!: string;
}

export class TeacherCreateDto extends AdminCreateDto {
  /** Chosen by a phone that worked without internet. Sent again, the account is not made twice. */
  @IsOptional() @IsUUID() id?: string;
  /** What the teacher may send to the parents of their own classes. Each is off unless an admin turns it on. */
  @IsOptional() @IsBoolean() can_send_results?: boolean;
  @IsOptional() @IsBoolean() can_send_diary?: boolean;
  @IsOptional() @IsBoolean() can_send_notices?: boolean;
}

export class TeacherUpdateDto {
  @IsOptional() @IsObject() base?: Record<string, unknown>;
  @IsOptional() @trimmed() @IsString() @MinLength(1) @MaxLength(120) name?: string;
  @IsOptional() @IsPkMobile() phone?: string;
  @IsOptional() @IsIn(LANGS) preferred_language?: 'en' | 'ur';
  @IsOptional() @IsBoolean() is_active?: boolean;
  /** A new password from the admin, for a teacher who forgot theirs. Null is not one. */
  @ValidateIf((o) => o.temporary_password !== undefined) @IsString() @MinLength(10) @MaxLength(72) temporary_password?: string;
  @IsOptional() @IsBoolean() can_send_results?: boolean;
  @IsOptional() @IsBoolean() can_send_diary?: boolean;
  @IsOptional() @IsBoolean() can_send_notices?: boolean;
}

export class TeacherListQuery extends PaginationQuery {
  @IsOptional() @trimmed() @IsString() @MaxLength(100) q?: string;
}

export class AssignmentWriteDto {
  @IsOptional() @IsUUID() id?: string;
  @IsUUID() user_id!: string;
  @IsUUID() section_id!: string;
  @IsOptional() @IsUUID() subject_id?: string | null;
}

export class AssignmentPatchDto {
  @IsOptional() @IsUUID() section_id?: string;
  @IsOptional() @IsUUID() subject_id?: string | null;
}

export class AssignmentListQuery extends PaginationQuery {
  @IsOptional() @IsUUID() userId?: string;
  @IsOptional() @IsUUID() sectionId?: string;
}
