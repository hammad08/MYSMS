import { serviceHeaders } from '../auth/supabase/service-headers';

type FetchLike = typeof fetch;
const TIMEOUT_MS = 20_000;

/** Makes the private place for PDFs if it is missing. Errors never carry the key. */
export async function ensurePrivateBucket(url: string, serviceKey: string, bucket: string, f: FetchLike = fetch): Promise<'made' | 'there'> {
  const headers = { ...serviceHeaders(serviceKey), 'Content-Type': 'application/json' };
  const call = async (path: string, init: RequestInit) => {
    try { return await f(`${url}/storage/v1/bucket${path}`, { ...init, headers, signal: AbortSignal.timeout(TIMEOUT_MS) }); }
    catch { throw new Error('Supabase could not be reached at SUPABASE_URL'); }
  };
  const got = await call(`/${encodeURIComponent(bucket)}`, { method: 'GET' });
  if (got.ok) {
    if (((await got.json()) as { public?: boolean }).public !== false) throw new Error(`The storage bucket "${bucket}" is public. Switch "Public bucket" off in Supabase, Storage: it holds report cards`);
    return 'there';
  }
  const body = (await got.json().catch(() => null)) as { statusCode?: unknown } | null;
  if (got.status !== 404 && String(body?.statusCode) !== '404') throw new Error(`Supabase refused the secret key in SUPABASE_SERVICE_KEY (${got.status}). Copy the one that starts with sb_secret_`);
  const made = await call('', { method: 'POST', body: JSON.stringify({ id: bucket, name: bucket, public: false }) });
  if (!made.ok) throw new Error(`The storage bucket "${bucket}" could not be made (${made.status})`);
  return 'made';
}

/** A project that still signs with the old shared secret publishes no keys, and then every sign-in would be refused. */
export async function checkSigningKeys(jwksUrl: string, f: FetchLike = fetch): Promise<void> {
  let keys: unknown;
  try {
    const r = await f(jwksUrl, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (r.ok) keys = ((await r.json()) as { keys?: unknown }).keys;
  } catch { /* told below */ }
  if (!Array.isArray(keys) || !keys.length) throw new Error('Supabase publishes no signing keys for this project. In Supabase, open Project Settings, JWT Keys and switch to the new signing keys, or set SUPABASE_JWT_SECRET to the legacy JWT secret');
}
