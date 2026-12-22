import { existsSync } from 'fs';
import { dirname, join } from 'path';
import type { Prisma, PrismaClient } from '../../prisma/generated/client';

export type { Prisma, PrismaClient };
/** The client handed to callbacks of TenantTx / SystemTx. */
export type Tx = Prisma.TransactionClient;

/**
 * The generated client lives in backend/prisma/generated/client (not in src), so its position relative to this file differs
 * between ts-node/jest (src/tenancy) and the compiled build (dist/tenancy). Walk up until it is found.
 */
export function loadPrismaClientModule(): { PrismaClient: new (opts: unknown) => PrismaClient } {
  let dir = __dirname;
  for (let i = 0; i < 6; i++) {
    const candidate = join(dir, 'prisma', 'generated', 'client');
    if (existsSync(join(candidate, 'index.js'))) return require(candidate);
    dir = dirname(dir);
  }
  throw new Error('Prisma client not generated: run `npm run prisma:generate:v2`');
}
