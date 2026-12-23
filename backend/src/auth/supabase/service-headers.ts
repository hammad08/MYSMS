/**
 * How the server presents its secret key to Supabase. The older service_role key is a token and goes in both headers. The newer
 * keys (sb_secret_...) are not tokens: Supabase wants them in `apikey` only.
 */
export const serviceHeaders = (key: string): Record<string, string> => (key.startsWith('eyJ') ? { apikey: key, Authorization: `Bearer ${key}` } : { apikey: key });
