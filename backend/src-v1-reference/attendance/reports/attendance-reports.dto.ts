import { IsIn, IsOptional, IsUUID, Matches } from 'class-validator';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const FORMATS = ['json', 'csv'] as const;

export class DailyReportQuery {
  @Matches(DATE, { message: 'date must be YYYY-MM-DD' }) date!: string;
  @IsUUID() class!: string;
  @IsUUID() section!: string;
  @IsOptional() @IsIn(FORMATS) format?: 'json' | 'csv';
}

export class MonthlyReportQuery {
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, { message: 'month must be YYYY-MM' }) month!: string;
  @IsUUID() class!: string;
  @IsUUID() section!: string;
  @IsOptional() @IsIn(FORMATS) format?: 'json' | 'csv';
}

export class StudentReportQuery {
  @IsOptional() @Matches(DATE, { message: 'from must be YYYY-MM-DD' }) from?: string;
  @IsOptional() @Matches(DATE, { message: 'to must be YYYY-MM-DD' }) to?: string;
  @IsOptional() @IsIn(FORMATS) format?: 'json' | 'csv';
}
