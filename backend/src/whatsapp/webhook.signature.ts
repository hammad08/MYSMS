import { createHmac, timingSafeEqual } from 'crypto';

/** Constant-time string comparison (both sides are hashed first, so length does not leak through the compare). */
export function safeEqual(a: string, b: string): boolean {
  const ha = createHmac('sha256', 'cmp').update(a, 'utf8').digest();
  const hb = createHmac('sha256', 'cmp').update(b, 'utf8').digest();
  return timingSafeEqual(ha, hb) && a.length === b.length;
}

/** `sha256=<hex>` of the raw body, as Meta sends in X-Hub-Signature-256. */
export function computeSignature(secret: string, raw: Buffer | string): string {
  return 'sha256=' + createHmac('sha256', secret).update(raw).digest('hex');
}

export function signatureMatches(secret: string, raw: Buffer, header: unknown): boolean {
  if (!header || typeof header !== 'string') return false;
  return safeEqual(computeSignature(secret, raw), header.trim().toLowerCase());
}
