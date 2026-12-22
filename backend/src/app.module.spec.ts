import 'reflect-metadata';
import * as fs from 'fs';
import * as path from 'path';
import request from 'supertest';
import { createApiTestApp } from './common/testing/test-app';

/** Several tasks add a feature module; one imported in a file but missing from AppModule.imports silently loses its routes. */
function moduleFiles(dir: string, out: string[] = []): string[] {
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, f.name);
    if (f.isDirectory()) moduleFiles(p, out);
    else if (/\.module\.ts$/.test(f.name) && f.name !== 'app.module.ts') out.push(p);
  }
  return out;
}

describe('AppModule', () => {
  it('registers every module class that exists under src', () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { AppModule } = require('./app.module');
    const registered = new Set(((Reflect.getMetadata('imports', AppModule) ?? []) as any[]).map((m) => (m?.module ?? m)?.name).filter(Boolean));
    const missing: string[] = [];
    const files = moduleFiles(__dirname);
    expect(files.length).toBeGreaterThanOrEqual(4);
    for (const file of files) {
      const src = fs.readFileSync(file, 'utf8');
      for (const m of src.matchAll(/export class (\w+Module)\b/g)) if (!registered.has(m[1])) missing.push(`${m[1]} (${path.relative(__dirname, file)})`);
    }
    expect(missing).toEqual([]);
  });

  it('uses no Redis or BullMQ anywhere in the API (queue will be a Postgres table)', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
    const all = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
    expect(all.filter((d) => /redis|bullmq/i.test(d))).toEqual([]);
    const offenders: string[] = [];
    const walk = (d: string) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else if (/\.ts$/.test(f.name) && !/app\.module\.spec\.ts$/.test(f.name) && /redis|bullmq/i.test(fs.readFileSync(p, 'utf8'))) offenders.push(path.relative(__dirname, p)); } };
    walk(__dirname);
    expect(offenders).toEqual([]);
    const infra = fs.readFileSync(path.join(__dirname, '..', '..', 'infra', 'docker-compose.yml'), 'utf8') + fs.readFileSync(path.join(__dirname, '..', '.env.example'), 'utf8');
    expect(infra).not.toMatch(/redis/i);
  });

  it('boots and serves /health with no Redis configured or reachable', async () => {
    expect(Object.keys(process.env).filter((k) => /redis/i.test(k))).toEqual([]);
    const t = await createApiTestApp(54514);
    try { expect((await request(t.http).get('/health')).status).toBe(200); } finally { await t.close(); }
  });

  it('refuses to start with a bad environment', async () => {
    await expect(createApiTestApp(54515, { env: { FIELD_ENC_KEY: 'nope' } })).rejects.toThrow(/FIELD_ENC_KEY/);
  });
});
