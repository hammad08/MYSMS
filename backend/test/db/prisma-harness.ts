/**
 * Prisma client (engineType "client" + adapter-pg) talking to a PGlite instance over pglite-socket.
 * Requires `npm run prisma:generate:v2` first. Each call to scoped() is one transaction with
 * SET LOCAL ROLE app_api and the tenant settings, the same shape the API uses per request.
 */
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { AppRole, TestDb } from './harness';

export async function createPrismaHarness(t: TestDb, port: number) {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { PrismaClient } = require('../../prisma/generated/client');
  const server = new PGLiteSocketServer({ db: t.db, port, host: '127.0.0.1' });
  await server.start();
  const pool = new pg.Pool({ host: '127.0.0.1', port, user: 'app_api', password: 'x', database: 'postgres', max: 1 });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
  return {
    prisma,
    scoped(schoolId: string | null, role: AppRole | null, fn: (tx: any) => Promise<any>): Promise<any> {
      return prisma.$transaction(async (tx: any) => {
        await tx.$executeRawUnsafe('SET LOCAL ROLE app_api');
        if (schoolId !== null) await tx.$executeRaw`SELECT set_config('app.school_id', ${schoolId}, true)`;
        if (role !== null) await tx.$executeRaw`SELECT set_config('app.role', ${role}, true)`;
        return fn(tx);
      });
    },
    async close() { await prisma.$disconnect(); await pool.end(); await server.stop(); },
  };
}
