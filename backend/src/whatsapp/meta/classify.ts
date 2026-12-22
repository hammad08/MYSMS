import { redactString } from '../../common/logging/redact';
import { FailureCode, MetaApiError } from './meta-client';

const INVALID_NUMBER = new Set([131026, 131021, 131030, 1013, 133010]);
const TEMPLATE_NOT_APPROVED = new Set([132001, 132015, 132016, 132007, 132012]);
const TEMPLATE_PARAMS = new Set([132000, 132005, 132008, 131008, 131009, 100]);
const AUTH = new Set([190, 102, 10, 200, 368, 131031]);
const RATE_LIMIT = new Set([130429, 80007, 4, 17, 32, 613, 131056]);
const SERVER = new Set([131000, 131016, 1, 2, 131057]);
const NOT_DELIVERED = new Set([131049, 131048, 131053]);

/** Removes the token, bearer strings, token-looking runs and phone numbers, then caps the length. */
export function scrub(msg: unknown, token?: string): string {
  let m = typeof msg === 'string' ? msg : msg instanceof Error ? msg.message : String(msg ?? '');
  if (token) m = m.split(token).join('[redacted]');
  m = m.replace(/EAA[A-Za-z0-9]{10,}/g, '[redacted]');
  return redactString(m).slice(0, 500);
}

/** Turns a Graph API error response (or a network failure) into a MetaApiError carrying the retry decision. */
export function parseGraphError(httpStatus: number | undefined, body: any, token?: string, retryAfterHeader?: string | null): MetaApiError {
  const err = body?.error;
  const metaCode = err?.code !== undefined ? Number(err.code) : undefined;
  const message = scrub(err?.error_data?.details ?? err?.message ?? (httpStatus ? `HTTP ${httpStatus}` : 'network error'), token);
  const retryAfter = retryAfterHeader ? Number(retryAfterHeader) : NaN;
  const retryAfterMs = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter, 3600) * 1000 : undefined;
  const mk = (code: FailureCode, retryable: boolean) => new MetaApiError(message, code, retryable, httpStatus, metaCode, retryAfterMs);

  if (httpStatus === undefined) return mk('NETWORK_ERROR', true);
  if (metaCode !== undefined) {
    if (INVALID_NUMBER.has(metaCode)) return mk('INVALID_NUMBER', false);
    if (TEMPLATE_NOT_APPROVED.has(metaCode)) return mk('TEMPLATE_NOT_APPROVED', false);
    if (AUTH.has(metaCode) || httpStatus === 401) return mk('AUTH_ERROR', false);
    if (RATE_LIMIT.has(metaCode)) return mk('RATE_LIMITED', true);
    if (SERVER.has(metaCode) && httpStatus >= 500) return mk('SERVER_ERROR', true);
    if (NOT_DELIVERED.has(metaCode)) return mk('NOT_DELIVERED', false);
    if (TEMPLATE_PARAMS.has(metaCode)) return mk('TEMPLATE_PARAMS_INVALID', false);
  }
  if (httpStatus === 429) return mk('RATE_LIMITED', true);
  if (httpStatus >= 500) return mk('SERVER_ERROR', true);
  if (httpStatus === 401 || httpStatus === 403) return mk('AUTH_ERROR', false);
  return mk('PERMANENT_ERROR', false);
}
