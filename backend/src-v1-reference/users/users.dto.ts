import { Type } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsBoolean, IsEmail, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateNested,
} from 'class-validator';

const ROLES = ['admin', 'teacher', 'gate'] as const;
const PHONE = /^\+?[0-9]{7,15}$/;

export class UserCreateDto {
  @IsString() @MinLength(1) @MaxLength(120) name!: string;
  @IsOptional() @IsEmail() @MaxLength(200) email?: string;
  @IsOptional() @Matches(PHONE, { message: 'phone must be 7-15 digits, optional leading +' }) phone?: string;
  @IsIn(ROLES) role!: (typeof ROLES)[number];
  @IsString() @MinLength(8) @MaxLength(200) password!: string;
  @IsOptional() @IsString() @MaxLength(50) employee_no?: string;
}

export class UserUpdateDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(120) name?: string;
  @IsOptional() @IsEmail() @MaxLength(200) email?: string;
  @IsOptional() @Matches(PHONE, { message: 'phone must be 7-15 digits, optional leading +' }) phone?: string;
  @IsOptional() @IsIn(ROLES) role?: (typeof ROLES)[number];
  @IsOptional() @IsBoolean() is_active?: boolean;
}

export class ListUsersQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page: number = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) page_size: number = 50;
  @IsOptional() @IsIn(ROLES) role?: (typeof ROLES)[number];
  @IsOptional() @IsString() @MaxLength(100) q?: string;
}

export class AssignmentDto {
  @IsUUID() session_id!: string;
  @IsUUID() class_id!: string;
  @IsUUID() section_id!: string;
  @IsOptional() @IsUUID() subject_id?: string | null;
  @IsOptional() @IsBoolean() can_send_notices?: boolean;
  @IsOptional() @IsBoolean() can_send_reports?: boolean;
}

export class AssignmentListDto {
  @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => AssignmentDto) items!: AssignmentDto[];
}
