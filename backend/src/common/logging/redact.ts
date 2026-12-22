/** Log redaction. Tokens, phone numbers and CNICs must never reach a log line. */

const SECRET_KEY = /pass(word)?|token|secret|authorization|api[_-]?key|apikey|cookie|cnic|phone|mobile|whatsapp|credential|service[_-]?key|private/i;
const JWT = /eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*/g;
const BEARER = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi;
const CNIC = /(?<![\w-])\d{5}-\d{7}-\d(?![\w-])|(?<![\w-])\d{13}(?![\w-])/g;
const PHONE = /(?<![\w-])(?:\+\d[\d\s-]{7,}\d|0\d{2,3}[\s-]?\d{7,8}|92\d{10})(?![\w-])/g;
const ENC = /enc:v1:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+:[A-Za-z0-9_-]*/g;

export function redactString(s: string): string {
  return s
    .replace(ENC, '[ENCRYPTED]')
    .replace(JWT, '[TOKEN]')
    .replace(BEARER, '$1 [TOKEN]')
    .replace(CNIC, '[CNIC]')
    .replace(PHONE, (m) => `***${m.replace(/\D/g, '').slice(-4)}`);
}

export function redact(value: unknown, depth = 0): unknown {
  if (value == null) return value;
  if (typeof value === 'string') return redactString(value);
  if (typeof value !== 'object') return value;
  if (depth > 6) return '[DEPTH]';
  if (value instanceof Error) return { name: value.name, message: redactString(value.message), stack: value.stack ? redactString(value.stack) : undefined };
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = SECRET_KEY.test(k) && v != null ? '[REDACTED]' : redact(v, depth + 1);
  return out;
}
