import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, MinLength, ValidateNested } from 'class-validator';
import { TermNo } from './errors';

export const DECIMAL_2 = /^\d{1,4}(\.\d{1,2})?$/;
const trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));
const toInt = () => Transform(({ value }) => (typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value));

export class TermsQuery { @IsUUID() sectionId!: string }

export class MaxMarksQuery {
  @IsUUID() classId!: string;
  @IsOptional() @toInt() @IsInt() @IsIn([1, 2, 3]) term?: TermNo;
}

export class MaxMarkItemDto {
  @IsUUID() class_subject_id!: string;
  @IsInt() @IsIn([1, 2, 3]) term_no!: TermNo;
  @IsString() @Matches(DECIMAL_2, { message: 'max_marks must be a decimal string with at most 2 decimals (0.01 to 9999.99)' }) max_marks!: string;
  /** What the person saw before; null when it was not set. Somebody else's change is then not overwritten. */
  @IsOptional() @IsString() @Matches(DECIMAL_2) base?: string | null;
}

export class MaxMarksUpdateDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(300) @ValidateNested({ each: true }) @Type(() => MaxMarkItemDto) items!: MaxMarkItemDto[];
}

export class PublishDto {
  @IsUUID() section_id!: string;
  @IsInt() @IsIn([1, 2, 3]) term_no!: TermNo;
}

export class UnpublishDto extends PublishDto {
  @IsString() @trim() @IsNotEmpty() @MinLength(3) reason!: string;
}
