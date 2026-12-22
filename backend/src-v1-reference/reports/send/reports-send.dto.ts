import { ArrayMaxSize, ArrayUnique, IsArray, IsBoolean, IsOptional, IsUUID } from 'class-validator';

/**
 * Deliberately has NO recipient, phone, guardian, marks or result fields: with whitelist + forbidNonWhitelisted
 * any such field is rejected with 422, and the server resolves everything itself.
 */
export class ReportSendPreviewDto {
  /** Optional: the session always comes from the term; if given it must match. */
  @IsOptional() @IsUUID() session_id?: string;
  @IsUUID() class_id!: string;
  @IsUUID() section_id!: string;
  @IsUUID() term_id!: string;
  /** Explicit list (individual or bulk). Omit to mean "every ready student of the section". */
  @IsOptional() @IsArray() @ArrayUnique() @ArrayMaxSize(500) @IsUUID('all', { each: true }) student_ids?: string[];
  @IsOptional() @IsUUID() template_id?: string;
  /** Setting include_secondary_guardians (default false: primary guardian only). */
  @IsOptional() @IsBoolean() include_secondary_guardians?: boolean;
  /** Explicit resend of results already sent; requires student_ids. */
  @IsOptional() @IsBoolean() resend?: boolean;
}

export class ReportSendDto extends ReportSendPreviewDto {
  /** Must be literally true; the confirmation screen sets it. */
  @IsOptional() @IsBoolean() confirm?: boolean;
}
