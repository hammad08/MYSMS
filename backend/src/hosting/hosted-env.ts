import { parseOwnerArgs } from '../schools/platform-owner.cli';
import { CreateSchoolArgs, parseCreateSchoolArgs } from '../schools/create-school.cli';

type Env = Record<string, string | undefined>;

export interface HostedPlan {
  /** Variables the API needs and that can be worked out from the few the owner typed in. */
  env: Record<string, string>;
  /** The database owner's link. Only there while SETUP_DB_PASSWORD (or SETUP_DATABASE_URL) is set. */
  ownerUrl?: string;
  /** The first school, if all its details were given. */
  school?: CreateSchoolArgs;
  /** The login that adds schools in the app. Only there while SETUP_OWNER_PASSWORD is set. */
  platformOwner?: { name: string; email: string; password: string };
  /** What is missing for a first school. Only a problem while there is none: afterwards the admin's password is deleted. */
  schoolNeeds: string[];
}

/** Carries sentences for the owner of the server, naming variables and never their values. */
export class HostedEnvError extends Error { constructor(readonly problems: string[]) { super(problems.join('\n')); this.name = 'HostedEnvError'; } }

const SCHOOL_VARIABLES = ['SETUP_SCHOOL_NAME', 'SETUP_ADMIN_NAME', 'SETUP_ADMIN_EMAIL', 'SETUP_ADMIN_PASSWORD'];
const PROJECT = /^https:\/\/([a-z0-9]+)\.supabase\.co(?:\/.*)?$/i;
const POOLER = /([a-z0-9-]+(?:\.[a-z0-9-]+)*\.pooler\.supabase\.com)/i;
const SESSION_PORT = 5432;
const TRANSACTION_PORT = 6543;

/**
 * For a host without a shell (Render's free plan): turns what the owner copied from the Supabase dashboard into the variables the API
 * needs. DATABASE_URL and SETUP_DATABASE_URL win if they are given, for a database that is not Supabase's.
 */
export function planHosted(source: Env, caFile: string): HostedPlan {
  const get = (k: string) => source[k]?.trim() || undefined;
  const problems: string[] = [];
  const env: Record<string, string> = {};

  const url = get('SUPABASE_URL');
  const project = url ? PROJECT.exec(url) : null;
  if (project) env.SUPABASE_URL = `https://${project[1].toLowerCase()}.supabase.co`; // also when copied with /rest/v1/ behind it
  const base = env.SUPABASE_URL ?? url?.replace(/\/+$/, '');
  if (base && !get('SUPABASE_JWKS_URL') && !get('SUPABASE_JWT_SECRET')) env.SUPABASE_JWKS_URL = `${base}/auth/v1/.well-known/jwks.json`;

  const databaseUrl = get('DATABASE_URL');
  let ownerUrl = get('SETUP_DATABASE_URL');
  if (!databaseUrl) {
    const host = POOLER.exec(get('SUPABASE_DB_HOST') ?? '')?.[1].toLowerCase(); // the whole link may have been pasted
    const appPassword = get('APP_DB_PASSWORD');
    if (!project) problems.push('SUPABASE_URL: the project URL is expected, like https://abcdefgh.supabase.co');
    if (!host) problems.push('SUPABASE_DB_HOST: the host of the Session pooler is expected, ending in .pooler.supabase.com (Supabase, Connect, Session pooler)');
    if (!appPassword) problems.push('APP_DB_PASSWORD: missing. Any long random text; Render makes it by itself');
    if (project && host && appPassword) {
      const link = (user: string, password: string, port: number) => `postgresql://${user}.${project[1].toLowerCase()}:${encodeURIComponent(password)}@${host}:${port}/postgres?sslmode=verify-full&sslrootcert=${encodeURIComponent(caFile)}`;
      env.DATABASE_URL = link('app_api', appPassword, TRANSACTION_PORT);
      const ownerPassword = get('SETUP_DB_PASSWORD');
      if (ownerPassword && !ownerUrl) ownerUrl = link('postgres', ownerPassword, SESSION_PORT);
    }
  }

  // Render makes a random key without the id the API wants in front of it.
  const key = get('FIELD_ENC_KEY');
  if (key && !key.includes(':')) env.FIELD_ENC_KEY = `k1:${key}`;

  // So that /health tells which version is running. Render gives the commit by itself.
  const commit = get('RENDER_GIT_COMMIT');
  if (commit && !get('APP_VERSION')) env.APP_VERSION = commit.slice(0, 7);

  let school: CreateSchoolArgs | undefined;
  const schoolNeeds = SCHOOL_VARIABLES.filter((k) => !get(k));
  if (ownerUrl && !schoolNeeds.length) {
    const gate = source.SETUP_GATE_PASSWORD ? get('SETUP_GATE_EMAIL') : undefined; // without its password: left over from an earlier time
    try {
      school = parseCreateSchoolArgs(
        ['--name', get('SETUP_SCHOOL_NAME')!, '--admin-name', get('SETUP_ADMIN_NAME')!, '--admin-email', get('SETUP_ADMIN_EMAIL')!, '--language', get('SETUP_LANGUAGE') ?? 'en', ...(gate ? ['--gate-email', gate] : [])],
        { FIRST_ADMIN_PASSWORD: source.SETUP_ADMIN_PASSWORD, GATE_PASSWORD: source.SETUP_GATE_PASSWORD },
      );
    } catch (e) {
      problems.push((e as Error).message.replace('--admin-email', 'SETUP_ADMIN_EMAIL').replace('--gate-email', 'SETUP_GATE_EMAIL').replace('--language', 'SETUP_LANGUAGE').replace('FIRST_ADMIN_PASSWORD', 'SETUP_ADMIN_PASSWORD').replace(/(?<!SETUP_)GATE_PASSWORD/, 'SETUP_GATE_PASSWORD'));
    }
  }
  let platformOwner: HostedPlan['platformOwner'];
  if (source.SETUP_OWNER_PASSWORD) { // without it, the email is left over from an earlier time
    const email = get('SETUP_OWNER_EMAIL');
    try {
      if (!email) throw new Error('SETUP_OWNER_EMAIL: missing, and SETUP_OWNER_PASSWORD is there');
      const c = parseOwnerArgs(['create', '--email', email, '--name', get('SETUP_OWNER_NAME') ?? 'Owner'], { OWNER_PASSWORD: source.SETUP_OWNER_PASSWORD });
      if (c.command === 'create') platformOwner = { name: c.name, email: c.email, password: c.password };
    } catch (e) { problems.push((e as Error).message.replace('--email', 'SETUP_OWNER_EMAIL').replace('--name', 'SETUP_OWNER_NAME').replace(/(?<!SETUP_)OWNER_PASSWORD/, 'SETUP_OWNER_PASSWORD')); }
  }
  if (problems.length) throw new HostedEnvError(problems);
  return { env, ownerUrl, school, schoolNeeds, platformOwner };
}
