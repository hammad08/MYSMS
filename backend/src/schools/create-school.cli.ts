import { SchoolsService } from './schools.service';

export class UsageError extends Error { constructor(message: string) { super(message); this.name = 'UsageError'; } }

export interface CreateSchoolArgs {
  name: string; language: 'en' | 'ur';
  admin: { name: string; email: string; phone?: string; temporaryPassword?: string };
  gate?: { name: string; email: string; password: string };
}

export const USAGE = `Usage: ts-node scripts/create-school.ts --name "School name" --admin-name "Full name" --admin-email a@b.c (--invite | with FIRST_ADMIN_PASSWORD set)
         [--language en|ur] [--admin-phone 03001234567] [--gate-email gate@school.example [--gate-name "Gate scanner"]  with GATE_PASSWORD set]
Passwords are read only from the environment (FIRST_ADMIN_PASSWORD, GATE_PASSWORD), never from arguments, so they stay out of shell history and process lists.
Needs DATABASE_URL, SUPABASE_URL, SUPABASE_SERVICE_KEY and the other variables the API itself needs.`;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Pure: argv and env in, validated arguments out (throws UsageError). */
export function parseCreateSchoolArgs(argv: string[], env: Record<string, string | undefined>): CreateSchoolArgs {
  const flags = new Map<string, string | true>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) throw new UsageError(`Unexpected argument "${a}"`);
    const key = a.slice(2);
    if (key === 'invite') { flags.set(key, true); continue; }
    if (['name', 'language', 'admin-name', 'admin-email', 'admin-phone', 'gate-email', 'gate-name'].includes(key)) {
      const v = argv[++i];
      if (v === undefined || v.startsWith('--')) throw new UsageError(`--${key} needs a value`);
      flags.set(key, v);
    } else throw new UsageError(`Unknown option --${key}${/pass/i.test(key) ? ' (passwords come from the environment, not arguments)' : ''}`);
  }
  const str = (k: string) => (typeof flags.get(k) === 'string' ? (flags.get(k) as string).trim() : undefined);
  const name = str('name'); const adminName = str('admin-name'); const adminEmail = str('admin-email')?.toLowerCase();
  if (!name) throw new UsageError('--name is required');
  if (!adminName) throw new UsageError('--admin-name is required');
  if (!adminEmail || !EMAIL.test(adminEmail)) throw new UsageError('--admin-email must be a valid email');
  const language = (str('language') ?? 'en') as 'en' | 'ur';
  if (language !== 'en' && language !== 'ur') throw new UsageError('--language must be en or ur');
  const invite = flags.get('invite') === true; const pw = env.FIRST_ADMIN_PASSWORD;
  if (invite && pw) throw new UsageError('Use either --invite or FIRST_ADMIN_PASSWORD, not both');
  if (!invite && !pw) throw new UsageError('Choose how the first admin gets access: --invite, or set FIRST_ADMIN_PASSWORD');
  if (pw && pw.length < 10) throw new UsageError('FIRST_ADMIN_PASSWORD must be at least 10 characters');
  const out: CreateSchoolArgs = { name, language, admin: { name: adminName, email: adminEmail, phone: str('admin-phone'), temporaryPassword: invite ? undefined : pw } };
  const gateEmail = str('gate-email')?.toLowerCase();
  if (gateEmail) {
    if (!EMAIL.test(gateEmail)) throw new UsageError('--gate-email must be a valid email');
    const gp = env.GATE_PASSWORD;
    if (!gp || gp.length < 10) throw new UsageError('Set GATE_PASSWORD (at least 10 characters) for the gate account');
    out.gate = { name: str('gate-name') ?? 'Gate scanner', email: gateEmail, password: gp };
  } else if (str('gate-name')) throw new UsageError('--gate-name needs --gate-email');
  return out;
}

export interface CreateSchoolDeps {
  schools: Pick<SchoolsService, 'createSchool' | 'addGate'>;
  /** Normalises phones the same way the API does; injected so this file has no dependency on the DTO layer. */
  normalizePhone: (raw: string) => string | null;
  log: (line: string) => void;
}

const ACTOR = { id: null, role: 'system', name: 'create-school script' };

/** Creates the school, its settings row and its first admin (and optionally a gate account). Prints ids, never passwords. */
export async function runCreateSchool(args: CreateSchoolArgs, deps: CreateSchoolDeps): Promise<{ schoolId: string; gateCreated: boolean }> {
  let phone: string | undefined;
  if (args.admin.phone) {
    phone = deps.normalizePhone(args.admin.phone) ?? undefined;
    if (!phone) throw new UsageError('--admin-phone is not a valid Pakistani mobile number');
  }
  const school = await deps.schools.createSchool({ name: args.name, default_language: args.language, first_admin: { name: args.admin.name, email: args.admin.email, phone, temporary_password: args.admin.temporaryPassword } }, ACTOR);
  deps.log(`Created school "${school.name}" (${school.id}), default language ${school.default_language}, late cut-off ${school.late_cutoff}.`);
  deps.log(`First admin: ${args.admin.email} (${args.admin.temporaryPassword ? 'temporary password set; ask them to change it after the first sign-in' : 'no password set: they must use the invite or password-reset email'}).`);
  let gateCreated = false;
  if (args.gate) {
    try {
      await deps.schools.addGate(school.id, args.gate, ACTOR);
      gateCreated = true;
      deps.log(`Gate scanner account: ${args.gate.email}.`);
    } catch (e) {
      deps.log(`The school was created, but the gate account failed: ${(e as Error).message}. Re-run only the gate step by hand.`);
      throw e;
    }
  }
  return { schoolId: school.id, gateCreated };
}
