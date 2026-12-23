/** Creates the platform owner's account and enters the WhatsApp details. Usage text: src/schools/platform-owner.cli.ts or --help. */
import 'reflect-metadata';
import { HttpSupabaseAdminClient } from '../src/auth/supabase/http-clients';
import { loadConfig } from '../src/common/config/config';
import { UsageError } from '../src/schools/create-school.cli';
import { OWNER_USAGE, parseOwnerArgs, runOwner } from '../src/schools/platform-owner.cli';

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--help') || argv.includes('-h')) { console.log(OWNER_USAGE); return; }
  try {
    const command = parseOwnerArgs(argv, process.env);
    await runOwner(command, { admin: command.command === 'create' ? new HttpSupabaseAdminClient(loadConfig(process.env)) : undefined, fetch, log: (l) => console.log(l) });
  } catch (e) {
    console.error(e instanceof UsageError ? `${e.message}\n\n${OWNER_USAGE}` : `Failed: ${(e as Error).message}`);
    process.exitCode = e instanceof UsageError ? 2 : 1;
  }
}
void main();
