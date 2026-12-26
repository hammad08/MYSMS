import { isDeepStrictEqual } from 'util';
import type { Tx } from '../../tenancy/prisma-client';
import { ApiError } from '../errors/api-error';

/**
 * For changes that a phone made without internet. `base` is what the person saw before. Changes to different fields are combined; when
 * somebody else changed the same field meanwhile, nothing is saved and a person has to look. `now` has the names of the API.
 */
export function assertUnchanged(base: Record<string, unknown> | undefined, now: Record<string, unknown>, wanted: object): void {
  if (!base) return;
  const w = wanted as Record<string, unknown>;
  const clash = Object.keys(now).filter((f) => w[f] !== undefined && base[f] !== undefined && !isDeepStrictEqual(base[f], now[f]) && !isDeepStrictEqual(w[f], now[f]));
  if (clash.length) throw new ApiError(409, 'conflict', 'Somebody else changed the same details', clash.map((field) => ({ field, code: 'changed', message: 'Changed meanwhile' })));
}

/** A phone chose `id` and may send the same thing again when it got no answer. Two sendings at once wait for each other. */
export async function lockId(db: Tx, id: string | undefined): Promise<void> {
  if (id) await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${id}, 0))`;
}
export const removedSince = () => ApiError.conflict('This was added and has been removed since');
