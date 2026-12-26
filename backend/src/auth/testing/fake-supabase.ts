import { randomUUID } from 'crypto';
import { CreateUserInput, SupabaseAdminClient, SupabaseAuthClient, SupabaseError, SupabaseSession } from '../supabase/auth-client';
import { signTestToken, TestTokenOptions } from './tokens';

interface FakeUser { id: string; email: string; password: string; appMetadata: Record<string, unknown>; userMetadata: Record<string, unknown>; disabled: boolean }

/** Shared state of the fake identity provider: users and live refresh tokens. No network. */
export class FakeSupabaseStore {
  users = new Map<string, FakeUser>();
  refreshTokens = new Map<string, string>(); // refresh token -> user id
  accessTokenTtlS = 3600;
  /** Counts calls, so tests can assert nothing hit a real network. */
  calls: string[] = [];

  addUser(u: { email: string; password: string; role?: string; schoolId?: string | null; appMetadata?: Record<string, unknown>; id?: string; name?: string }): string {
    const id = u.id ?? randomUUID();
    const appMetadata = u.appMetadata ?? { ...(u.role ? { role: u.role } : {}), ...(u.schoolId ? { school_id: u.schoolId } : {}) };
    this.users.set(id, { id, email: u.email.toLowerCase(), password: u.password, appMetadata, userMetadata: u.name ? { name: u.name } : {}, disabled: false });
    return id;
  }
  byEmail(email: string) { return [...this.users.values()].find((x) => x.email === email.toLowerCase()); }

  async issue(u: FakeUser, tokenOpts: TestTokenOptions = {}): Promise<SupabaseSession> {
    const access = await signTestToken({ sub: u.id, appMetadata: u.appMetadata, email: u.email, userMetadata: u.userMetadata, expiresInS: this.accessTokenTtlS, ...tokenOpts });
    const refresh = `rt_${randomUUID()}${randomUUID()}`.replace(/-/g, '');
    this.refreshTokens.set(refresh, u.id);
    return { accessToken: access, refreshToken: refresh, expiresIn: this.accessTokenTtlS };
  }
}

export class FakeSupabaseAuthClient implements SupabaseAuthClient {
  constructor(readonly store: FakeSupabaseStore) {}

  async signInWithPassword(email: string, password: string) {
    this.store.calls.push('signIn');
    const u = this.store.byEmail(email);
    if (!u || u.password !== password || u.disabled) throw new SupabaseError('invalid', 'Invalid credentials');
    return this.store.issue(u);
  }
  async refresh(refreshToken: string) {
    this.store.calls.push('refresh');
    const id = this.store.refreshTokens.get(refreshToken);
    const u = id ? this.store.users.get(id) : undefined;
    if (!u || u.disabled) throw new SupabaseError('invalid', 'Invalid refresh token');
    this.store.refreshTokens.delete(refreshToken); // rotation: a refresh token works once
    return this.store.issue(u);
  }
  async signOut(accessToken: string) {
    this.store.calls.push('signOut');
    const sub = JSON.parse(Buffer.from(accessToken.split('.')[1], 'base64url').toString()).sub as string;
    for (const [t, id] of this.store.refreshTokens) if (id === sub) this.store.refreshTokens.delete(t);
  }
}

export class FakeSupabaseAdminClient implements SupabaseAdminClient {
  constructor(readonly store: FakeSupabaseStore) {}

  async createUser(input: CreateUserInput) {
    this.store.calls.push('createUser');
    if (this.store.byEmail(input.email)) throw new SupabaseError('conflict', 'Email already registered');
    const id = this.store.addUser({ id: input.id, email: input.email, password: input.password ?? randomUUID(), appMetadata: { ...input.appMetadata }, name: input.userMetadata?.name });
    return { id };
  }
  private user(id: string) { const u = this.store.users.get(id); if (!u) throw new SupabaseError('not_found', 'User not found'); return u; }
  async setAppMetadata(userId: string, metadata: Record<string, unknown>) { this.store.calls.push('setAppMetadata'); const u = this.user(userId); u.appMetadata = { ...u.appMetadata, ...metadata }; }
  async disableUser(userId: string) { this.store.calls.push('disableUser'); this.user(userId).disabled = true; }
  async setPassword(userId: string, password: string) { this.store.calls.push('setPassword'); this.user(userId).password = password; }
  async enableUser(userId: string) { this.store.calls.push('enableUser'); this.user(userId).disabled = false; }
}
