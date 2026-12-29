import { SupabaseAdminClient } from '../auth/supabase/auth-client';
import { UsageError } from './create-school.cli';

export const OWNER_USAGE = `Usage: npm run platform-owner -- create --email you@example.org --name "Full name"
       npm run platform-owner -- whatsapp --email you@example.org --api https://api.yourschool.org
The platform owner runs the system for all schools: signs in to the app to add schools and their admins, and holds the WhatsApp connection.
create    makes the account. Needs OWNER_PASSWORD (at least 12 characters) and the variables of the API.
whatsapp  signs in to the running API, stores the WhatsApp details that are set, and asks Meta which templates are approved.
          Needs OWNER_PASSWORD. Reads WA_PHONE_NUMBER_ID, WA_BUSINESS_ACCOUNT_ID, WA_ACCESS_TOKEN, WA_APP_SECRET, WA_VERIFY_TOKEN;
          one that is not set stays as it is.
Passwords and tokens are read only from the environment, so they stay out of the command history.`;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DETAILS = { WA_PHONE_NUMBER_ID: 'phone_number_id', WA_BUSINESS_ACCOUNT_ID: 'waba_id', WA_ACCESS_TOKEN: 'access_token', WA_APP_SECRET: 'app_secret', WA_VERIFY_TOKEN: 'verify_token' } as const;

export type OwnerCommand =
  | { command: 'create'; email: string; name: string; password: string }
  | { command: 'whatsapp'; email: string; api: string; password: string; details: Record<string, string> };

/** https, or http to this computer. A name or password in front of the host is refused: "http://localhost:x@evil.test" goes to evil.test. */
function safeAddress(api: string): boolean {
  if (!URL.canParse(api)) return false;
  const u = new URL(api);
  return !u.username && !u.password && (u.protocol === 'https:' || (u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname)));
}

/** Pure: argv and env in, validated command out (throws UsageError). */
export function parseOwnerArgs(argv: string[], env: Record<string, string | undefined>): OwnerCommand {
  const [command, ...rest] = argv;
  if (command !== 'create' && command !== 'whatsapp') throw new UsageError('Say what to do: create or whatsapp');
  const allowed = command === 'create' ? ['email', 'name'] : ['email', 'api'];
  const flags: Record<string, string> = {};
  for (let i = 0; i < rest.length; i += 2) {
    const key = rest[i].replace(/^--/, '');
    if (!rest[i].startsWith('--') || !allowed.includes(key)) throw new UsageError(`Unknown option for ${command}: ${rest[i].split('=')[0]}`);
    if (!rest[i + 1]?.trim() || rest[i + 1].startsWith('--')) throw new UsageError(`--${key} needs a value`);
    flags[key] = rest[i + 1].trim();
  }
  for (const key of allowed) if (!flags[key]) throw new UsageError(`--${key} is required`);
  const email = flags.email.toLowerCase();
  if (!EMAIL.test(email)) throw new UsageError('--email must be a valid email');
  const password = env.OWNER_PASSWORD;
  if (!password || password.length < 12) throw new UsageError('Set OWNER_PASSWORD (at least 12 characters)');
  if (command === 'create') return { command, email, name: flags.name, password };
  // The password and the token travel to this address.
  if (!safeAddress(flags.api)) throw new UsageError('--api must start with https://');
  const details = Object.fromEntries(Object.entries(DETAILS).filter(([k]) => env[k]?.trim()).map(([k, field]) => [field, env[k]!.trim()]));
  return { command, email, api: flags.api.replace(/\/+$/, '').replace(/\/api\/v1$/, ''), password, details };
}

/** Prints what is stored and which templates may be used, never a password or token. */
export async function runOwner(c: OwnerCommand, deps: { admin?: Pick<SupabaseAdminClient, 'createUser'>; fetch: typeof fetch; log: (line: string) => void }): Promise<void> {
  if (c.command === 'create') {
    await deps.admin!.createUser({ email: c.email, password: c.password, appMetadata: { role: 'super_admin' }, userMetadata: { name: c.name } });
    deps.log(`Created the platform owner ${c.email}.`);
    return;
  }
  const call = async (method: string, path: string, body?: object, token?: string) => {
    const r = await deps.fetch(`${c.api}/api/v1${path}`, { method, redirect: 'error', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body && JSON.stringify(body) });
    const json = (await r.json().catch(() => null)) as any;
    if (!r.ok) throw new Error(`${path}: ${json?.error?.message ?? `the server answered ${r.status}`}`);
    return json;
  };
  const { access_token: token } = await call('POST', '/auth/login', { email: c.email, password: c.password });
  if (Object.keys(c.details).length) await call('PUT', '/platform/whatsapp/config', c.details, token);
  const now = await call('GET', '/platform/whatsapp/config', undefined, token);
  const has = (ok: unknown) => (ok ? 'stored' : 'MISSING');
  deps.log(`Phone number id: ${has(now.phone_number_id)}. Business account id: ${has(now.waba_id)}. Access token: ${has(now.has_access_token)}. App secret: ${has(now.has_app_secret)}. Verify token: ${has(now.has_verify_token)}.`);
  if (!now.configured || !now.waba_id) { deps.log('The templates can be checked once the phone number id, the business account id and the access token are stored.'); return; }
  await call('POST', '/platform/whatsapp/templates/sync', undefined, token);
  const { data } = await call('GET', '/platform/whatsapp/templates', undefined, token);
  for (const t of data) deps.log(`Template ${t.name} (${t.language}): ${t.status}${t.rejection_reason ? `, ${t.rejection_reason}` : ''}`);
}
