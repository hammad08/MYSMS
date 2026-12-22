import 'reflect-metadata';
import * as fs from 'fs';
import * as path from 'path';

/** Several agents edit app.module.ts; a module imported at the top but missing from imports[] silently loses its routes. */
function moduleFiles(dir: string, out: string[] = []): string[] {
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, f.name);
    if (f.isDirectory()) moduleFiles(p, out);
    else if (/\.module\.ts$/.test(f.name) && f.name !== 'app.module.ts') out.push(p);
  }
  return out;
}

/** Loaded by src/worker.ts only, never by the HTTP API. */
const WORKER_ONLY = new Set(['OutboxWorkerModule']);

describe('AppModule', () => {
  it('registers every feature module that exists under src', () => {
    // app.module validates the environment when it is imported, so provide throwaway values first.
    const key = Buffer.alloc(32, 1).toString('base64');
    Object.assign(process.env, {
      DATABASE_URL: 'postgresql://u:p@localhost:5432/db', REDIS_URL: 'redis://localhost:6379',
      JWT_ACCESS_SECRET: 'x'.repeat(40), JWT_REFRESH_SECRET: 'y'.repeat(40), SECRETS_ENCRYPTION_KEY: key, WHATSAPP_ENC_KEY: key,
    });
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { AppModule } = require('./app.module');
    const registered = new Set(((Reflect.getMetadata('imports', AppModule) ?? []) as any[]).map((m) => m?.name).filter(Boolean));
    const missing: string[] = [];
    for (const file of moduleFiles(__dirname)) {
      const src = fs.readFileSync(file, 'utf8');
      for (const m of src.matchAll(/export class (\w+Module)\b/g)) if (!registered.has(m[1]) && !WORKER_ONLY.has(m[1])) missing.push(`${m[1]} (${path.relative(__dirname, file)})`);
    }
    expect(missing).toEqual([]);
  });
});
