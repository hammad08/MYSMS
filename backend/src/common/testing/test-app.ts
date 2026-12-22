import { INestApplication, Type } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { AppModule } from '../../app.module';
import { SUPABASE_ADMIN_CLIENT, SUPABASE_AUTH_CLIENT } from '../../auth/supabase/auth-client';
import { FakeSupabaseAdminClient, FakeSupabaseAuthClient, FakeSupabaseStore } from '../../auth/testing/fake-supabase';
import { TEST_ISSUER, TEST_JWT_SECRET } from '../../auth/testing/tokens';
import { configureApp } from '../bootstrap';
import { AppConfig, loadConfig } from '../config/config';
import { APP_CONFIG } from '../config/config.module';
import { createTestDb, TestDb } from '../../../test/db/harness';

export const TEST_KEY_A = `k1:${Buffer.alloc(32, 7).toString('base64')}`;
export const TEST_KEY_B = `k2:${Buffer.alloc(32, 9).toString('base64')}`;

export function testEnv(over: Record<string, string> = {}): Record<string, string> {
  return {
    NODE_ENV: 'test', LOG_LEVEL: 'error',
    DATABASE_URL: 'postgresql://app_api:x@127.0.0.1:5432/postgres',
    SUPABASE_URL: 'https://test.supabase.example', SUPABASE_ANON_KEY: 'anon-key-anon-key-anon-key', SUPABASE_SERVICE_KEY: 'service-key-service-key-service',
    SUPABASE_JWT_SECRET: TEST_JWT_SECRET, SUPABASE_JWT_ISSUER: TEST_ISSUER,
    FIELD_ENC_KEY: TEST_KEY_A, FIELD_HASH_KEY: Buffer.alloc(32, 3).toString('base64'),
    ...over,
  };
}

export interface TestApp {
  app: INestApplication;
  http: any; // app.getHttpServer(), for supertest
  db: TestDb;
  cfg: AppConfig;
  supabase: FakeSupabaseStore;
  close(): Promise<void>;
}

/**
 * Full Nest app (real AppModule, real guards, real Prisma) on a PGlite database with every migration applied, reached
 * through pglite-socket, plus fake Supabase clients. `port` must be unique per spec file. `controllers` lets a spec add
 * probe routes. A real Postgres, not a mock, so RLS is really enforced.
 */
export async function createApiTestApp(port: number, opts: { env?: Record<string, string>; controllers?: Type<any>[]; db?: TestDb } = {}): Promise<TestApp> {
  const cfg = loadConfig(testEnv({ DATABASE_URL: `postgresql://app_api:x@127.0.0.1:${port}/postgres`, DATABASE_POOL_MAX: '1', DB_SET_ROLE: 'app_api', ...opts.env }));
  const db = opts.db ?? (await createTestDb());
  const server = new PGLiteSocketServer({ db: db.db, port, host: '127.0.0.1' });
  await server.start();
  const supabase = new FakeSupabaseStore();
  const mod = await Test.createTestingModule({ imports: [AppModule], controllers: opts.controllers ?? [] })
    .overrideProvider(APP_CONFIG).useValue(cfg)
    .overrideProvider(SUPABASE_AUTH_CLIENT).useValue(new FakeSupabaseAuthClient(supabase))
    .overrideProvider(SUPABASE_ADMIN_CLIENT).useValue(new FakeSupabaseAdminClient(supabase))
    .compile();
  const app = mod.createNestApplication({ rawBody: true, logger: false });
  configureApp(app, cfg);
  await app.init();
  return {
    app, http: app.getHttpServer(), db, cfg, supabase,
    async close() { await app.close(); await server.stop(); if (!opts.db) await db.close(); },
  };
}
