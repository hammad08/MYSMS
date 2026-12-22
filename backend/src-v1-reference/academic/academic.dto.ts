import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export class PageQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page: number = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) page_size: number = 50;
}

export class SessionCreateDto {
  @IsString() @MinLength(1) @MaxLength(50) name!: string;
  @Matches(DATE, { message: 'start_date must be YYYY-MM-DD' }) start_date!: string;
  @Matches(DATE, { message: 'end_date must be YYYY-MM-DD' }) end_date!: string;
}

export class ClassCreateDto {
  @IsString() @MinLength(1) @MaxLength(50) name!: string;
  @Type(() => Number) @IsInt() @Min(0) @Max(100) level_order!: number;
}

export class SectionCreateDto {
  @IsString() @MinLength(1) @MaxLength(20) name!: string;
}

export class SubjectCreateDto {
  @IsString() @MinLength(1) @MaxLength(100) name!: string;
  @IsOptional() @IsString() @MinLength(1) @MaxLength(30) code?: string;
}

export class ClassSubjectsQuery {
  @IsUUID() session!: string;
}

export class ClassSubjectsUpdateDto {
  @IsArray() @ArrayMaxSize(100) @IsUUID('all', { each: true }) subject_ids!: string[];
}
