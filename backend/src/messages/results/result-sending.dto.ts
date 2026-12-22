import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsOptional, IsUUID } from 'class-validator';
import { TERMS, TermNo } from '../../exams/errors';

export class ResultPreviewDto {
  @IsUUID() session_id!: string;
  @IsUUID() section_id!: string;
  @Type(() => Number) @IsIn(TERMS) term_no!: TermNo;
}
export class ResultSendDto extends ResultPreviewDto {
  /** Left out or null: every child whose result is ready. */
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @ArrayUnique() @IsUUID(undefined, { each: true }) student_ids?: string[] | null;
  @IsBoolean() confirm_lock!: boolean;
}
