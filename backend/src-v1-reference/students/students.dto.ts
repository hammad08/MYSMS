import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const GENDERS = ['male', 'female', 'other'] as const;

export class StudentListQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page: number = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) page_size: number = 50;
  @IsOptional() @IsString() @MaxLength(100) q?: string;
  @IsOptional() @IsUUID() class?: string;
  @IsOptional() @IsUUID() section?: string;
  @IsOptional() @IsString() @MaxLength(50) admission_no?: string;
  @IsOptional() @IsUUID() session?: string;
}

export class EnrollmentCreateDto {
  @IsUUID() session_id!: string;
  @IsUUID() class_id!: string;
  @IsUUID() section_id!: string;
  @IsOptional() @IsString() @MaxLength(20) roll_no?: string;
}

export class GuardianCreateDto {
  @IsString() @MinLength(1) @MaxLength(100) name!: string;
  @IsOptional() @IsString() @MaxLength(50) relation?: string;
  @IsString() @MaxLength(30) whatsapp_e164!: string;
  @IsOptional() @IsBoolean() is_primary?: boolean;
}

export class GuardianUpdateDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(100) name?: string;
  @IsOptional() @IsString() @MaxLength(50) relation?: string;
  @IsOptional() @IsString() @MaxLength(30) whatsapp_e164?: string;
  @IsOptional() @IsBoolean() is_primary?: boolean;
}

export class StudentCreateDto {
  @IsString() @MinLength(1) @MaxLength(50) admission_no!: string;
  @IsString() @MinLength(1) @MaxLength(150) full_name!: string;
  @IsOptional() @Matches(DATE, { message: 'dob must be YYYY-MM-DD' }) dob?: string;
  @IsOptional() @IsIn(GENDERS) gender?: (typeof GENDERS)[number];
  @IsOptional() @IsString() @MaxLength(500) address?: string;
  @IsOptional() @ValidateNested() @Type(() => EnrollmentCreateDto) enrollment?: EnrollmentCreateDto;
  @IsOptional() @IsArray() @ArrayMaxSize(6) @ValidateNested({ each: true }) @Type(() => GuardianCreateDto) guardians?: GuardianCreateDto[];
}

export class StudentUpdateDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(150) full_name?: string;
  @IsOptional() @Matches(DATE, { message: 'dob must be YYYY-MM-DD' }) dob?: string;
  @IsOptional() @IsIn(GENDERS) gender?: (typeof GENDERS)[number];
  @IsOptional() @IsString() @MaxLength(500) address?: string;
  @IsOptional() @IsBoolean() is_active?: boolean;
}
