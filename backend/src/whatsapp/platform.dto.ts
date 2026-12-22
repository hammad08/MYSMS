import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import { trimmed } from '../staff/dto.helpers';
import { TEMPLATE_NAMES } from './templates.registry';

/** Every field optional on PUT; an omitted secret keeps the stored one. Secrets are write-only. */
export class PlatformConfigDto {
  @IsOptional() @trimmed() @Matches(/^\d{5,32}$/, { message: 'phone_number_id must be digits' }) phone_number_id?: string;
  @IsOptional() @trimmed() @Matches(/^\d{5,32}$/, { message: 'waba_id must be digits' }) waba_id?: string;
  @IsOptional() @IsString() @MinLength(10) @MaxLength(1024) access_token?: string;
  @IsOptional() @IsString() @MinLength(8) @MaxLength(256) app_secret?: string;
  @IsOptional() @IsString() @MinLength(8) @MaxLength(256) verify_token?: string;
  @IsOptional() @Matches(/^v\d+\.\d+$/, { message: 'api_version looks like v21.0' }) api_version?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(80) send_rate_per_sec?: number;
}

export class TemplateCreateDto {
  @IsIn(TEMPLATE_NAMES) name!: string;
  @IsIn(['en', 'ur']) language!: 'en' | 'ur';
  @IsOptional() @IsIn(['UTILITY', 'MARKETING', 'AUTHENTICATION']) category?: string;
  @IsOptional() @IsString() @MaxLength(1024) body?: string;
  @IsOptional() @IsString() @MaxLength(60) footer?: string;
  @IsInt() @Min(0) @Max(20) variable_count!: number;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) sample_values?: string[];
}

export class TemplatePatchDto {
  @IsOptional() @IsString() @MaxLength(1024) body?: string;
  @IsOptional() @IsString() @MaxLength(60) footer?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) sample_values?: string[];
  @IsOptional() @IsIn(['draft', 'pending', 'approved', 'rejected', 'paused', 'disabled']) status?: string;
  @IsOptional() @IsString() @MaxLength(500) rejection_reason?: string;
  @IsOptional() @IsString() @MaxLength(100) meta_template_id?: string;
}
