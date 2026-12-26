import { ArrayMaxSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsNotEmpty, IsObject, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { Transform } from 'class-transformer';
import { trimmed } from '../staff/dto.helpers';

export class SchoolSettingsUpdateDto {
  @IsOptional() @IsObject() base?: Record<string, unknown>;
  @IsOptional() @trimmed() @IsString() @IsNotEmpty() @MaxLength(150) name?: string;
  @IsOptional() @IsIn(['en', 'ur']) default_language?: 'en' | 'ur';
}

export class AdmissionNumberingDto {
  @IsOptional() @IsObject() base?: Record<string, unknown>;
  /** null or empty = no prefix. */
  @IsOptional() @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value)) @IsString() @MaxLength(10)
  @Matches(/^[A-Za-z0-9/_-]*$/, { message: 'prefix may contain only letters, digits, / _ and -' }) prefix!: string | null;
  @IsBoolean() include_year!: boolean;
  @IsInt() @Min(1) @Max(10) digits!: number;
}

export class AttendanceSettingsDto {
  @IsOptional() @IsObject() base?: Record<string, unknown>;
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'late_cutoff must be HH:MM (24 hour)' }) late_cutoff!: string;
  @IsArray() @ArrayUnique() @ArrayMaxSize(6) @IsInt({ each: true }) @Min(0, { each: true }) @Max(6, { each: true }) weekly_off!: number[];
}
