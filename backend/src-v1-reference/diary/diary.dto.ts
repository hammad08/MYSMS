import { IsIn, IsOptional, IsString, IsUUID, Matches } from 'class-validator';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATE_MSG = 'must be YYYY-MM-DD';

export const CREATE_STATUSES = ['draft', 'published'] as const;
export type CreateStatus = (typeof CREATE_STATUSES)[number];

// Text lengths are enforced in the service after control characters are stripped.
export class DiaryListQuery {
  @IsUUID() class!: string;
  @IsUUID() section!: string;
  @Matches(DATE, { message: `date ${DATE_MSG}` }) date!: string;
  /** Admin only; ignored for teachers. */
  @IsOptional() @IsIn(['true', 'false']) include_archived?: string;
}

export class DiaryCreateDto {
  @IsUUID() class_id!: string;
  @IsUUID() section_id!: string;
  @Matches(DATE, { message: `date ${DATE_MSG}` }) date!: string;
  @IsUUID() subject_id!: string;
  @IsString() homework!: string;
  @IsOptional() @IsString() title?: string;
  @IsOptional() @IsString() notes?: string;
  @IsOptional() @Matches(DATE, { message: `due_date ${DATE_MSG}` }) due_date?: string;
  @IsOptional() @IsIn(CREATE_STATUSES) status?: CreateStatus;
}

/** null clears title/notes/due_date. The entry's class, section and date cannot be changed. */
export class DiaryUpdateDto {
  @IsOptional() @IsUUID() subject_id?: string;
  @IsOptional() @IsString() homework?: string;
  @IsOptional() @IsString() title?: string | null;
  @IsOptional() @IsString() notes?: string | null;
  @IsOptional() @Matches(DATE, { message: `due_date ${DATE_MSG}` }) due_date?: string | null;
}

export class DiaryPublishDto {
  @IsUUID() class_id!: string;
  @IsUUID() section_id!: string;
  @Matches(DATE, { message: `date ${DATE_MSG}` }) date!: string;
}
