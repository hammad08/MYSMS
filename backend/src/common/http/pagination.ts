import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

export const DEFAULT_PAGE_SIZE = 50;
export const MAX_PAGE_SIZE = 200;

/** Extend (or spread into) a list endpoint's query DTO. */
export class PaginationQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page: number = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(MAX_PAGE_SIZE) page_size: number = DEFAULT_PAGE_SIZE;
}

export interface Pagination { page: number; page_size: number; total: number; total_pages: number }
export interface Page<T> { data: T[]; pagination: Pagination }

/** Prisma-style skip/take for a validated PaginationQuery. */
export function skipTake(q: Pick<PaginationQuery, 'page' | 'page_size'>): { skip: number; take: number } {
  return { skip: (q.page - 1) * q.page_size, take: q.page_size };
}

export function paginate<T>(data: T[], total: number, q: Pick<PaginationQuery, 'page' | 'page_size'>): Page<T> {
  return { data, pagination: { page: q.page, page_size: q.page_size, total, total_pages: Math.ceil(total / q.page_size) } };
}
