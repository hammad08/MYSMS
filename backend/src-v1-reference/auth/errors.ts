import { HttpException, HttpStatus } from '@nestjs/common';

export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'RATE_LIMITED';

export class ApiError extends HttpException {
  constructor(status: HttpStatus, public readonly code: ErrorCode, message: string, fields?: { field: string; message: string; code?: string }[]) {
    super({ code, message, ...(fields ? { fields } : {}) }, status);
  }
}

export const unauthorized = (m = 'Invalid or expired credentials') => new ApiError(HttpStatus.UNAUTHORIZED, 'UNAUTHORIZED', m);
export const forbidden = (m = 'Not permitted') => new ApiError(HttpStatus.FORBIDDEN, 'FORBIDDEN', m);
export const notFound = (m = 'Not found') => new ApiError(HttpStatus.NOT_FOUND, 'NOT_FOUND', m);
export const conflict = (m: string) => new ApiError(HttpStatus.CONFLICT, 'CONFLICT', m);
export const validation = (m: string, fields?: { field: string; message: string }[]) =>
  new ApiError(HttpStatus.UNPROCESSABLE_ENTITY, 'VALIDATION_ERROR', m, fields);
export const rateLimited = (m: string) => new ApiError(HttpStatus.TOO_MANY_REQUESTS, 'RATE_LIMITED', m);
