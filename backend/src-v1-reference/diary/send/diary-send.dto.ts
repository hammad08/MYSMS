import { IsArray, IsBoolean, IsOptional, IsUUID, Matches } from 'class-validator';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** No recipient, phone or text fields: the server resolves recipients and composes the message itself. */
export class DiarySendPreviewDto {
  @IsUUID() class_id!: string;
  @IsUUID() section_id!: string;
  @Matches(DATE, { message: 'date must be YYYY-MM-DD' }) date!: string;
  /** Optional subset of the section's students (OpenAPI contract); the message is still the section's diary. */
  @IsOptional() @IsArray() @IsUUID('all', { each: true }) student_ids?: string[];
  /** Setting include_secondary_guardians (default false: primary guardian only). */
  @IsOptional() @IsBoolean() include_secondary_guardians?: boolean;
}

export class DiarySendDto extends DiarySendPreviewDto {
  /** Must be literally true. */
  @IsOptional() @IsBoolean() confirm?: boolean;
  @IsOptional() @IsBoolean() resend?: boolean;
}
