import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import { ApiError, ErrorCode } from './api-error';

const BY_STATUS: Record<number, ErrorCode> = {
  400: 'validation_failed', 401: 'unauthenticated', 403: 'forbidden', 404: 'not_found', 405: 'not_found', 409: 'conflict',
  413: 'validation_failed', 415: 'validation_failed', 422: 'validation_failed', 423: 'locked', 429: 'rate_limited', 502: 'upstream_error', 503: 'upstream_error',
};

/** Every non-2xx response has the same envelope. Internals (stack, SQL, messages of unknown errors) never reach the client. */
@Catch()
export class ErrorEnvelopeFilter implements ExceptionFilter {
  private readonly log = new Logger('Errors');

  catch(exception: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const res = http.getResponse();
    const req = http.getRequest();
    const requestId: string = req?.requestId ?? 'unknown';
    const { status, code, message, details } = this.describe(exception);
    if (status >= 500) this.log.error(`${req?.method} ${String(req?.originalUrl ?? '').split('?')[0]} -> ${status} request_id=${requestId} ${exception instanceof Error ? `${exception.name}: ${exception.message}` : ''}`, exception instanceof Error ? exception.stack : undefined);
    if (res.headersSent) return;
    if (status === 401 && !res.getHeader('WWW-Authenticate')) res.setHeader('WWW-Authenticate', 'Bearer');
    res.status(status).json({ error: { code, message, details, request_id: requestId } });
  }

  private describe(e: unknown): { status: number; code: ErrorCode; message: string; details: unknown[] } {
    if (e instanceof ApiError) return { status: e.getStatus(), code: e.code, message: e.message, details: e.details };
    if (e instanceof HttpException) {
      const status = e.getStatus();
      const code = BY_STATUS[status] ?? (status >= 500 ? 'internal_error' : 'unprocessable');
      const body = e.getResponse();
      let message = typeof body === 'string' ? body : (body as any)?.message ?? e.message;
      if (Array.isArray(message)) message = message.join('; ');
      if (status === 429) message = 'Too many requests, try again later';
      if (status === 404 && /^Cannot [A-Z]+ /.test(String(message))) message = 'Not found';
      return { status, code, message: String(message), details: [] };
    }
    const anyE = e as any;
    // body-parser errors (malformed JSON, too large) carry status and a type.
    if (anyE && typeof anyE.status === 'number' && anyE.status >= 400 && anyE.status < 500 && typeof anyE.type === 'string') {
      return { status: anyE.status, code: BY_STATUS[anyE.status] ?? 'unprocessable', message: anyE.status === 413 ? 'Request body too large' : 'Malformed request body', details: [] };
    }
    // Prisma / Postgres
    const pgCode = anyE?.code ?? anyE?.meta?.code ?? anyE?.cause?.originalCode;
    if (pgCode === 'P2002' || pgCode === '23505') return { status: 409, code: 'duplicate', message: 'A record with these values already exists', details: [] };
    if (pgCode === 'P2025') return { status: 404, code: 'not_found', message: 'Not found', details: [] };
    if (pgCode === 'P2003' || pgCode === '23503') return { status: 409, code: 'conflict', message: 'The record is referenced by, or refers to, a record that does not exist', details: [] };
    if (pgCode === '42501' || /row-level security/i.test(String(anyE?.message ?? ''))) return { status: 403, code: 'forbidden', message: 'You do not have access to this resource', details: [] };
    return { status: 500, code: 'internal_error', message: 'Internal server error', details: [] };
  }
}
