import { z } from 'zod';

/** key spec "id:base64" where the key is exactly 32 bytes. */
const KEY_ID = /^[A-Za-z0-9_-]{1,32}$/;
export interface KeySpec { id: string; key: Buffer }

export function parseKeySpec(spec: string): KeySpec {
  const i = spec.indexOf(':');
  if (i < 1) throw new Error('expected id:base64');
  const id = spec.slice(0, i);
  const key = Buffer.from(spec.slice(i + 1), 'base64');
  if (!KEY_ID.test(id)) throw new Error('key id must be 1-32 chars of A-Z a-z 0-9 _ -');
  if (key.length !== 32) throw new Error('key must be 32 bytes, base64');
  return { id, key };
}

const csv = (v: string | undefined) => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const num = (def: number, min = 1) => z.coerce.number().int().min(min).default(def);

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: num(3000),
  APP_VERSION: z.string().default('0.1.0'),
  LOG_LEVEL: z.enum(['error', 'warn', 'log', 'debug', 'verbose']).default('log'),

  // Postgres, connecting as the NOSUPERUSER NOBYPASSRLS role app_api.
  DATABASE_URL: z.string().url().refine((u) => /^postgres(ql)?:\/\//.test(u), 'must be a postgres:// URL'),
  DATABASE_POOL_MAX: num(10),
  DB_TX_TIMEOUT_MS: num(15000, 100),
  /** Test-only: PGlite ignores the login user, so run SET LOCAL ROLE <name> in every transaction. Leave unset in production. */
  DB_SET_ROLE: z.string().regex(/^[a-z_][a-z0-9_]{0,62}$/).optional(),

  SUPABASE_URL: z.string().url(),
  SUPABASE_ANON_KEY: z.string().min(20),
  SUPABASE_SERVICE_KEY: z.string().min(20),
  /** Private Storage bucket for generated PDFs. */
  SUPABASE_PDF_BUCKET: z.string().regex(/^[a-z0-9][a-z0-9._-]{1,62}$/).default('school-pdfs'),
  SUPABASE_JWT_SECRET: z.string().min(32).optional(),
  SUPABASE_JWKS_URL: z.string().url().optional(),
  SUPABASE_JWT_AUD: z.string().default('authenticated'),
  /** Defaults to <SUPABASE_URL>/auth/v1. */
  SUPABASE_JWT_ISSUER: z.string().min(1).optional(),
  JWT_CLOCK_TOLERANCE_S: z.coerce.number().int().min(0).max(60).default(5),

  FIELD_ENC_KEY: z.string(),
  FIELD_ENC_KEY_PREVIOUS: z.string().default(''),
  FIELD_HASH_KEY: z.string(),

  CORS_ORIGINS: z.string().default(''),
  TRUST_PROXY: z.string().default('false'),

  THROTTLE_DEFAULT_LIMIT: num(120),
  THROTTLE_DEFAULT_TTL_S: num(60),
  THROTTLE_ADDRESS_LIMIT: num(1500),
  THROTTLE_LOGIN_IP_LIMIT: num(10),
  THROTTLE_LOGIN_ACCOUNT_LIMIT: num(5),
  THROTTLE_REFRESH_IP_LIMIT: num(30),
  THROTTLE_REFRESH_ACCOUNT_LIMIT: num(10),
  THROTTLE_WEBHOOK_LIMIT: num(600),
  SHUTDOWN_GRACE_MS: num(10000, 0),
});

export type TrustProxy = boolean | number | string | string[];

export interface AppConfig {
  nodeEnv: 'development' | 'test' | 'production';
  isProduction: boolean;
  port: number;
  version: string;
  logLevel: 'error' | 'warn' | 'log' | 'debug' | 'verbose';
  db: { url: string; poolMax: number; txTimeoutMs: number; setRole?: string };
  supabase: { url: string; anonKey: string; serviceKey: string; pdfBucket: string };
  jwt: { secret?: string; jwksUrl?: string; audience: string; issuer: string; clockToleranceS: number };
  fieldEnc: { active: KeySpec; previous: KeySpec[] };
  hashKey: Buffer;
  corsOrigins: string[];
  trustProxy: TrustProxy;
  throttle: { defaultLimit: number; addressLimit: number; defaultTtlMs: number; loginIp: number; loginAccount: number; refreshIp: number; refreshAccount: number; webhook: number };
  shutdownGraceMs: number;
}

function parseTrustProxy(v: string): TrustProxy {
  const s = v.trim();
  if (s === '' || s === 'false') return false;
  if (s === 'true') return true;
  if (/^\d+$/.test(s)) return Number(s);
  return csv(s); // 'loopback', CIDRs, addresses
}

/** Validates the environment once, at boot. Error text names variables and rules only, never values. */
export function loadConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  // An empty line in the .env file means "not set", as the guide and .env.example say. Except for NODE_ENV: empty must stop the server,
  // or a slip in production would start it as development, without the checks for production.
  const parsed = schema.safeParse(Object.fromEntries(Object.entries(env).filter(([k, v]) => v?.trim() || (k === 'NODE_ENV' && v !== undefined))));
  const problems: string[] = [];
  if (!parsed.success) for (const i of parsed.error.issues) problems.push(`${i.path.join('.')}: ${i.message.replace(/,? ?received .*$/i, '')}`);
  if (!parsed.success) throw new Error(`Invalid environment: ${problems.join('; ')}`);
  const e = parsed.data;

  if (!e.SUPABASE_JWT_SECRET && !e.SUPABASE_JWKS_URL) problems.push('SUPABASE_JWT_SECRET or SUPABASE_JWKS_URL: at least one is required');
  let active: KeySpec | undefined; const previous: KeySpec[] = [];
  try { active = parseKeySpec(e.FIELD_ENC_KEY); } catch (x) { problems.push(`FIELD_ENC_KEY: ${(x as Error).message}`); }
  csv(e.FIELD_ENC_KEY_PREVIOUS).forEach((s, n) => { try { previous.push(parseKeySpec(s)); } catch (x) { problems.push(`FIELD_ENC_KEY_PREVIOUS[${n}]: ${(x as Error).message}`); } });
  if (active) {
    const ids = [active.id, ...previous.map((k) => k.id)];
    if (new Set(ids).size !== ids.length) problems.push('FIELD_ENC_KEY(_PREVIOUS): key ids must be unique');
  }
  const hashKey = Buffer.from(e.FIELD_HASH_KEY, 'base64');
  if (hashKey.length < 32) problems.push('FIELD_HASH_KEY: must be at least 32 bytes, base64');
  const trustProxy = parseTrustProxy(e.TRUST_PROXY);
  const origins = csv(e.CORS_ORIGINS);
  const prod = e.NODE_ENV === 'production';
  for (const o of origins) {
    if (o === '*') problems.push('CORS_ORIGINS: wildcard is not allowed');
    else { try { const u = new URL(o); if (u.origin !== o) problems.push('CORS_ORIGINS: entries must be bare origins (scheme://host[:port])'); } catch { problems.push('CORS_ORIGINS: entry is not a URL'); } }
  }
  if (prod) {
    if (!e.SUPABASE_URL.startsWith('https://')) problems.push('SUPABASE_URL: must be https in production');
    if (trustProxy === true) problems.push('TRUST_PROXY: "true" trusts every X-Forwarded-For hop and lets clients spoof their IP; use a hop count such as 1');
    // F-09: never run the API as a superuser, which would bypass RLS.
    const user = decodeURIComponent(new URL(e.DATABASE_URL).username);
    if (/^(postgres|supabase_admin)(\.|$)/.test(user)) problems.push('DATABASE_URL: must connect as the restricted role app_api, not a superuser');
    if (e.DB_SET_ROLE) problems.push('DB_SET_ROLE: test-only, unset it in production');
  }
  if (problems.length) throw new Error(`Invalid environment: ${problems.join('; ')}`);

  return {
    nodeEnv: e.NODE_ENV, isProduction: prod, port: e.PORT, version: e.APP_VERSION, logLevel: e.LOG_LEVEL,
    db: { url: e.DATABASE_URL, poolMax: e.DATABASE_POOL_MAX, txTimeoutMs: e.DB_TX_TIMEOUT_MS, setRole: e.DB_SET_ROLE },
    supabase: { url: e.SUPABASE_URL.replace(/\/+$/, ''), anonKey: e.SUPABASE_ANON_KEY, serviceKey: e.SUPABASE_SERVICE_KEY, pdfBucket: e.SUPABASE_PDF_BUCKET },
    jwt: {
      secret: e.SUPABASE_JWT_SECRET, jwksUrl: e.SUPABASE_JWKS_URL, audience: e.SUPABASE_JWT_AUD,
      issuer: e.SUPABASE_JWT_ISSUER ?? `${e.SUPABASE_URL.replace(/\/+$/, '')}/auth/v1`, clockToleranceS: e.JWT_CLOCK_TOLERANCE_S,
    },
    fieldEnc: { active: active!, previous }, hashKey, corsOrigins: origins, trustProxy,
    throttle: {
      defaultLimit: e.THROTTLE_DEFAULT_LIMIT, addressLimit: Math.max(e.THROTTLE_ADDRESS_LIMIT, e.THROTTLE_DEFAULT_LIMIT), defaultTtlMs: e.THROTTLE_DEFAULT_TTL_S * 1000,
      loginIp: e.THROTTLE_LOGIN_IP_LIMIT, loginAccount: e.THROTTLE_LOGIN_ACCOUNT_LIMIT,
      refreshIp: e.THROTTLE_REFRESH_IP_LIMIT, refreshAccount: e.THROTTLE_REFRESH_ACCOUNT_LIMIT, webhook: e.THROTTLE_WEBHOOK_LIMIT,
    },
    shutdownGraceMs: e.SHUTDOWN_GRACE_MS,
  };
}
