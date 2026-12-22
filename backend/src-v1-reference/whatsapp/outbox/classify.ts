import { WhatsAppSendError } from './outbox.types';

export interface Classified { transient: boolean; code: string; message: string }

const INVALID_NUMBER = new Set([131026, 131021, 131030, 1013]);
const TEMPLATE_NOT_APPROVED = new Set([132001, 132015, 132016, 132007, 132012]);
const TEMPLATE_PARAMS = new Set([132000, 132005, 131009]);
const META_TRANSIENT = new Set([130429, 131056, 80007, 131000, 131016, 2, 4, 17, 32, 613]);

/** Remove the token (if known), bearer strings and long token-looking runs; cap the length. */
export function scrub(msg: string, token?: string): string {
  let m = msg ?? '';
  if (token) m = m.split(token).join('[redacted]');
  m = m.replace(/Bearer\s+\S+/gi, 'Bearer [redacted]').replace(/EAA[A-Za-z0-9]{10,}/g, '[redacted]');
  return m.slice(0, 500);
}

export function classifyError(err: unknown, token?: string): Classified {
  const e = err as Partial<WhatsAppSendError> & { code?: string };
  const message = scrub(err instanceof Error ? err.message : String(err), token);
  const status = e?.httpStatus;
  const meta = e?.metaCode !== undefined ? Number(e.metaCode) : undefined;
  if (meta !== undefined) {
    if (INVALID_NUMBER.has(meta)) return { transient: false, code: 'INVALID_NUMBER', message };
    if (TEMPLATE_NOT_APPROVED.has(meta)) return { transient: false, code: 'TEMPLATE_NOT_APPROVED', message };
    if (TEMPLATE_PARAMS.has(meta)) return { transient: false, code: 'TEMPLATE_PARAMS_INVALID', message };
    if (META_TRANSIENT.has(meta) && (status === undefined || status === 429 || status >= 500)) {
      return { transient: true, code: status === 429 || meta === 130429 ? 'RATE_LIMITED' : 'TRANSIENT_ERROR', message };
    }
  }
  if (status === 429) return { transient: true, code: 'RATE_LIMITED', message };
  if (status !== undefined && status >= 500) return { transient: true, code: 'SERVER_ERROR', message };
  if (status === undefined) return { transient: true, code: 'NETWORK_ERROR', message };
  return { transient: false, code: 'PERMANENT_ERROR', message };
}
