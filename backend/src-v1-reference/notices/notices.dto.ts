import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';

export const AUDIENCE_TYPES = ['all', 'class', 'section', 'student'] as const;
export type AudienceType = (typeof AUDIENCE_TYPES)[number];

/** Template body variable limit on Meta's side is 1024 characters. */
export const MAX_BODY = 1024;

export class NoticeCreateDto {
  @IsString() @MinLength(1) @MaxLength(120) title!: string;
  @IsString() @MinLength(1) @MaxLength(MAX_BODY) body!: string;
  @IsOptional() @IsUUID() template_id?: string;
}

export class AudienceDto {
  @IsIn(AUDIENCE_TYPES) type!: AudienceType;
  @IsOptional() @IsUUID() session_id?: string;
  @IsOptional() @IsUUID() class_id?: string;
  @IsOptional() @IsUUID() section_id?: string;
  @IsOptional() @IsUUID() student_id?: string;
}

/** Deliberately has no recipient/guardian/phone fields: the server resolves the audience itself. */
export class NoticePreviewDto {
  @IsUUID() notice_id!: string;
  @ValidateNested() @Type(() => AudienceDto) audience!: AudienceDto;
  /** Setting include_secondary_guardians (default false: primary guardian only). */
  @IsOptional() @IsBoolean() include_secondary_guardians?: boolean;
}

export class NoticeSendDto extends NoticePreviewDto {
  /** Must be literally true; the confirmation screen sets it. */
  @IsOptional() @IsBoolean() confirm?: boolean;
  @IsOptional() @IsBoolean() resend?: boolean;
}

export class PageQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page: number = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) page_size: number = 25;
}
