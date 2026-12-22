import { Transform } from 'class-transformer';
import { IsIn, IsInt } from 'class-validator';
import { TermNo } from '../exams/errors';

export class TermQuery {
  @Transform(({ value }) => (typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value)) @IsInt() @IsIn([1, 2, 3]) term!: TermNo;
}
