import { HttpException } from '@nestjs/common';

export type ErrorCode =
  | 'validation_failed' | 'unauthenticated' | 'invalid_credentials' | 'forbidden' | 'not_found' | 'conflict' | 'duplicate'
  | 'locked' | 'incomplete_results' | 'rate_limited' | 'unprocessable' | 'upstream_error' | 'internal_error';

export interface FieldError { field: string; code: string; message: string }

/** Domain error. The filter turns it into {error:{code,message,details,request_id}}. */
export class ApiError extends HttpException {
  constructor(
    status: number,
    readonly code: ErrorCode,
    message: string,
    readonly details: unknown[] = [],
  ) {
    super({ code, message }, status);
  }
  static unauthenticated(message = 'Authentication required') { return new ApiError(401, 'unauthenticated', message); }
  static invalidCredentials() { return new ApiError(401, 'invalid_credentials', 'Invalid email or password'); }
  static forbidden(message = 'You do not have access to this resource') { return new ApiError(403, 'forbidden', message); }
  static notFound(message = 'Not found') { return new ApiError(404, 'not_found', message); }
  static conflict(message: string, details: unknown[] = []) { return new ApiError(409, 'conflict', message, details); }
  static validation(details: FieldError[], message = 'Validation failed') { return new ApiError(422, 'validation_failed', message, details); }
  static upstream(message = 'Upstream service unavailable') { return new ApiError(502, 'upstream_error', message); }
}
