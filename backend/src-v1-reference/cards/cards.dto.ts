import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

const bool = ({ value }: { value: unknown }) => (value === 'true' || value === true ? true : value === 'false' || value === false ? false : value);

export class CardIssueDto {
  /** Required when the student already has an active card (lost, damaged...). */
  @IsOptional() @IsString() @MinLength(2) @MaxLength(200) reason?: string;
}

export class CardRevokeDto {
  @IsString() @MinLength(2) @MaxLength(200) reason!: string;
}

export class CardPdfQuery {
  @IsOptional() @Transform(bool) @IsBoolean() reissue?: boolean;
  @IsOptional() @IsString() @MinLength(2) @MaxLength(200) reason?: string;
}

export class CardSheetDto {
  @IsUUID() session_id!: string;
  @IsUUID() class_id!: string;
  @IsOptional() @IsUUID() section_id?: string;
  @IsOptional() @IsBoolean() reissue_all?: boolean;
  /** Required when reissue_all revokes existing active cards. */
  @IsOptional() @IsString() @MinLength(2) @MaxLength(200) reason?: string;
}
