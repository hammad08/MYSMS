export const SUPABASE_AUTH_CLIENT = Symbol('SUPABASE_AUTH_CLIENT');
export const SUPABASE_ADMIN_CLIENT = Symbol('SUPABASE_ADMIN_CLIENT');
/** Optional override of global fetch (tests). */
export const FETCH_IMPL = Symbol('FETCH_IMPL');

export interface SupabaseSession { accessToken: string; refreshToken: string; expiresIn: number }

/** Thrown by the clients. 'invalid' = wrong credentials / bad refresh token; 'upstream' = Supabase unreachable or failing. */
export class SupabaseError extends Error {
  constructor(readonly kind: 'invalid' | 'upstream' | 'conflict' | 'not_found', message: string) { super(message); this.name = 'SupabaseError'; }
}

/** What the API needs from Supabase Auth on behalf of a user (public key: the anon key). */
export interface SupabaseAuthClient {
  signInWithPassword(email: string, password: string): Promise<SupabaseSession>;
  refresh(refreshToken: string): Promise<SupabaseSession>;
  /** Revokes this session's refresh token (scope local). */
  signOut(accessToken: string): Promise<void>;
}

export interface CreateUserInput {
  id?: string;
  email: string;
  password?: string;
  appMetadata: { role: 'super_admin' | 'admin' | 'teacher' | 'gate'; school_id?: string | null };
  userMetadata?: { name?: string };
}

/** Server-only account management (service key). Never exposed to a request-controlled URL or header. */
export interface SupabaseAdminClient {
  createUser(input: CreateUserInput): Promise<{ id: string }>;
  /** Merges into app_metadata (role, school_id). */
  setAppMetadata(userId: string, metadata: Record<string, unknown>): Promise<void>;
  /** Bans the user: sign-in and refresh stop working; an access token already issued lives until it expires. */
  disableUser(userId: string): Promise<void>;
  enableUser(userId: string): Promise<void>;
  /** 'conflict' = the sign-in service finds the password too weak. */
  setPassword(userId: string, password: string): Promise<void>;
}
