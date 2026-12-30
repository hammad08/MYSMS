import { SupabaseAdminClient, SupabaseError } from '../auth/supabase/auth-client';
import type { HostedPlan } from './hosted-env';

/**
 * The login that adds schools in the app. It lives only in Supabase, so this needs no database password. The values may stay in the
 * environment for a while and the server starts often: an account that is there is left alone, and nothing here keeps the server from starting.
 */
export async function makePlatformOwner(owner: NonNullable<HostedPlan['platformOwner']>, admin: Pick<SupabaseAdminClient, 'createUser'>, say: (line: string) => void): Promise<void> {
  try {
    await admin.createUser({ email: owner.email, password: owner.password, appMetadata: { role: 'super_admin' }, userMetadata: { name: owner.name } });
    say('Owner login made. You can sign in to the app with it and add schools. Now delete SETUP_OWNER_PASSWORD from the server\'s environment.');
  } catch (e) {
    if (e instanceof SupabaseError && e.kind === 'conflict') say('No owner login was made: Supabase refused the email or the password in SETUP_OWNER_EMAIL and SETUP_OWNER_PASSWORD. If you made the owner login before, it still works: delete SETUP_OWNER_PASSWORD. If the email belongs to someone in a school, use another one.');
    else say('No owner login was made: the sign-in service did not answer as expected. Check SUPABASE_SERVICE_KEY, then restart the server to try again.');
  }
}
