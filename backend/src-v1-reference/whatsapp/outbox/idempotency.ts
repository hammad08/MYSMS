import { createHash } from 'crypto';
import type { BatchKind } from './outbox.types';

/** sha256(kind|contentId|studentId|guardianId|termOrDate). Deterministic: same input, same key. */
export function idempotencyKey(kind: BatchKind, contentId: string, studentId: string, guardianId: string, termOrDate = ''): string {
  return createHash('sha256').update([kind, contentId, studentId, guardianId, termOrDate].join('|')).digest('hex');
}

/** Explicit resend: a new key derived from the original key and a resend counter (1, 2, ...). */
export function resendKey(rootKey: string, n: number): string {
  return createHash('sha256').update(`${rootKey}|resend|${n}`).digest('hex');
}
