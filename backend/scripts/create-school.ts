/**
 * Pilot tool: creates a school, its settings and its first admin using the real database and the real Supabase admin API
 * (credentials from the environment). Usage text: see src/schools/create-school.cli.ts or run with --help.
 */
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module';
import { normalizePhone } from '../src/staff/phone';
import { parseCreateSchoolArgs, runCreateSchool, UsageError, USAGE } from '../src/schools/create-school.cli';
import { SchoolsService } from '../src/schools/schools.service';

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--help') || argv.includes('-h')) { console.log(USAGE); return; }
  let args;
  try { args = parseCreateSchoolArgs(argv, process.env); }
  catch (e) { if (e instanceof UsageError) { console.error(`${e.message}\n\n${USAGE}`); process.exitCode = 2; return; } throw e; }
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
  try {
    await runCreateSchool(args, { schools: app.get(SchoolsService), normalizePhone: (p) => normalizePhone(p), log: (l) => console.log(l) });
  } catch (e) {
    console.error(`Failed: ${e instanceof Error ? e.message : String(e)}`);
    process.exitCode = 1;
  } finally { await app.close(); }
}
void main();
