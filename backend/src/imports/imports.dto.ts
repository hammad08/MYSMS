import { IsBoolean, IsIn, IsOptional, IsUUID } from 'class-validator';

export class ImportCommitDto {
  @IsUUID() import_job_id!: string;
  @IsIn(['skip', 'update']) on_existing!: 'skip' | 'update';
  /** false: when any row has an error, nothing is imported. */
  @IsOptional() @IsBoolean() only_valid_rows?: boolean;
}
