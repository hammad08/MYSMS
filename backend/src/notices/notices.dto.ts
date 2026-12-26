import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsNotEmpty, IsNotEmptyObject, IsObject, IsOptional, IsString, IsUUID, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';
import { IsDay } from '../attendance/attendance.dto';
import { PaginationQuery } from '../common/http/pagination';
import { trimmed } from '../staff/dto.helpers';
import { Lang, LANGS } from '../whatsapp/templates.registry';

export const AUDIENCES = ['all', 'class', 'section', 'student'] as const;
export type AudienceType = (typeof AUDIENCES)[number];
export const NOTICE_STATUSES = ['draft', 'pending_approval', 'approved', 'rejected', 'sent'] as const;
export type NoticeStatus = (typeof NOTICE_STATUSES)[number];
const MAX_TITLE = 100, MAX_BODY = 5000;
/** May be left out, but not sent as null. */
const IfGiven = () => ValidateIf((_, v) => v !== undefined);

/** The same notice in the other language. Parents get the one they prefer. */
export class TranslationDto {
  @IsOptional() @trimmed() @IsString() @IsNotEmpty() @MaxLength(MAX_TITLE) title?: string | null;
  @trimmed() @IsString() @IsNotEmpty() @MaxLength(MAX_BODY) body!: string;
}
export class NoticePatchDto {
  @IfGiven() @trimmed() @IsString() @IsNotEmpty() @MaxLength(MAX_TITLE) title?: string;
  @IfGiven() @trimmed() @IsString() @IsNotEmpty() @MaxLength(MAX_BODY) body?: string;
  @IfGiven() @IsIn(LANGS) language?: Lang;
  @IsOptional() @IsObject() @ValidateNested() @Type(() => TranslationDto) translation?: TranslationDto | null;
  @IfGiven() @IsIn(AUDIENCES) audience_type?: AudienceType;
  @IsOptional() @IsUUID() audience_ref?: string | null;
  @IfGiven() @IsBoolean() as_pdf?: boolean;
}
export class NoticeWriteDto extends NoticePatchDto {
  @trimmed() @IsString() @IsNotEmpty() @MaxLength(MAX_TITLE) declare title: string;
  @trimmed() @IsString() @IsNotEmpty() @MaxLength(MAX_BODY) declare body: string;
  /** Chosen by a phone that worked without internet: the same id again is the same notice. */
  @IsOptional() @IsUUID() id?: string;
}
export class AudienceDto {
  @IsIn(AUDIENCES) audience_type!: AudienceType;
  @IsOptional() @IsUUID() audience_ref?: string | null;
}
/** An empty body means the audience saved with the notice. */
export class NoticePreviewDto {
  @IfGiven() @IsIn(AUDIENCES) audience_type?: AudienceType;
  @IsOptional() @IsUUID() audience_ref?: string | null;
}
export class NoticeSendDto {
  @IfGiven() @IsNotEmptyObject() @ValidateNested() @Type(() => AudienceDto) audience?: AudienceDto;
  @IsInt() @Min(1) confirm_recipient_count!: number;
}
export class NoticeListQuery extends PaginationQuery {
  @IsOptional() @IsIn(NOTICE_STATUSES) status?: NoticeStatus;
  @IsOptional() @Transform(({ obj }) => (obj.mine === 'true' ? true : obj.mine === 'false' ? false : obj.mine)) @IsBoolean() mine?: boolean;
}
export class NoticeHistoryQuery extends PaginationQuery {
  @IsOptional() @IsDay() from?: string;
  @IsOptional() @IsDay() to?: string;
}
