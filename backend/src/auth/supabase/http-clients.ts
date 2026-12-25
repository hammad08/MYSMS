import { Inject, Injectable, Optional } from '@nestjs/common';
import { AppConfig } from '../../common/config/config';
import { APP_CONFIG } from '../../common/config/config.module';
import { serviceHeaders } from './service-headers';
import { CreateUserInput, FETCH_IMPL, SupabaseAdminClient, SupabaseAuthClient, SupabaseError, SupabaseSession } from './auth-client';

type FetchLike = typeof fetch;
const TIMEOUT_MS = 8000;

async function call(f: FetchLike, url: string, init: RequestInit): Promise<{ status: number; body: any }> {
  let res: Response;
  try { res = await f(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) }); }
  catch { throw new SupabaseError('upstream', 'Supabase is unreachable'); }
  let body: any = null;
  const text = await res.text().catch(() => '');
  if (text) { try { body = JSON.parse(text); } catch { body = null; } }
  return { status: res.status, body };
}

function toSession(body: any): SupabaseSession {
  if (!body || typeof body.access_token !== 'string' || typeof body.refresh_token !== 'string') throw new SupabaseError('upstream', 'Unexpected response from Supabase');
  return { accessToken: body.access_token, refreshToken: body.refresh_token, expiresIn: Number(body.expires_in) || 3600 };
}

/** GoTrue REST client for sign-in, refresh and sign-out. Not exercised against a real project in this workspace. */
@Injectable()
export class HttpSupabaseAuthClient implements SupabaseAuthClient {
  private readonly base: string;
  private readonly apikey: string;
  private readonly f: FetchLike;
  constructor(@Inject(APP_CONFIG) cfg: AppConfig, @Optional() @Inject(FETCH_IMPL) f?: FetchLike) { this.base = `${cfg.supabase.url}/auth/v1`; this.apikey = cfg.supabase.anonKey; this.f = f ?? fetch; }

  private headers(extra: Record<string, string> = {}) { return { 'Content-Type': 'application/json', apikey: this.apikey, ...extra }; }

  async signInWithPassword(email: string, password: string): Promise<SupabaseSession> {
    const r = await call(this.f, `${this.base}/token?grant_type=password`, { method: 'POST', headers: this.headers(), body: JSON.stringify({ email, password }) });
    if (r.status === 200) return toSession(r.body);
    if (r.status === 400 || r.status === 401 || r.status === 422) throw new SupabaseError('invalid', 'Invalid credentials');
    throw new SupabaseError('upstream', `Supabase sign-in failed (${r.status})`);
  }

  async refresh(refreshToken: string): Promise<SupabaseSession> {
    const r = await call(this.f, `${this.base}/token?grant_type=refresh_token`, { method: 'POST', headers: this.headers(), body: JSON.stringify({ refresh_token: refreshToken }) });
    if (r.status === 200) return toSession(r.body);
    if (r.status === 400 || r.status === 401 || r.status === 403 || r.status === 422) throw new SupabaseError('invalid', 'Invalid refresh token');
    throw new SupabaseError('upstream', `Supabase refresh failed (${r.status})`);
  }

  async signOut(accessToken: string): Promise<void> {
    const r = await call(this.f, `${this.base}/logout?scope=local`, { method: 'POST', headers: this.headers({ Authorization: `Bearer ${accessToken}` }) });
    // 401 means the session is already gone, which is what the caller wanted.
    if (r.status === 204 || r.status === 200 || r.status === 401) return;
    throw new SupabaseError('upstream', `Supabase sign-out failed (${r.status})`);
  }
}

/** GoTrue admin REST client (service key). */
@Injectable()
export class HttpSupabaseAdminClient implements SupabaseAdminClient {
  private readonly base: string;
  private readonly key: string;
  private readonly f: FetchLike;
  constructor(@Inject(APP_CONFIG) cfg: AppConfig, @Optional() @Inject(FETCH_IMPL) f?: FetchLike) { this.base = `${cfg.supabase.url}/auth/v1/admin`; this.key = cfg.supabase.serviceKey; this.f = f ?? fetch; }

  private headers() { return { 'Content-Type': 'application/json', ...serviceHeaders(this.key) }; }
  private fail(status: number, what: string): never {
    if (status === 404) throw new SupabaseError('not_found', `${what}: user not found`);
    if (status === 409 || status === 422) throw new SupabaseError('conflict', `${what}: rejected (${status})`);
    throw new SupabaseError('upstream', `${what} failed (${status})`);
  }

  async createUser(input: CreateUserInput): Promise<{ id: string }> {
    const r = await call(this.f, `${this.base}/users`, {
      method: 'POST', headers: this.headers(),
      body: JSON.stringify({ id: input.id, email: input.email, password: input.password, email_confirm: true, app_metadata: input.appMetadata, user_metadata: input.userMetadata ?? {} }),
    });
    if ((r.status === 200 || r.status === 201) && typeof r.body?.id === 'string') return { id: r.body.id };
    return this.fail(r.status, 'create user');
  }

  async setAppMetadata(userId: string, metadata: Record<string, unknown>): Promise<void> {
    const r = await call(this.f, `${this.base}/users/${encodeURIComponent(userId)}`, { method: 'PUT', headers: this.headers(), body: JSON.stringify({ app_metadata: metadata }) });
    if (r.status !== 200) this.fail(r.status, 'set app_metadata');
  }

  private async ban(userId: string, duration: string, what: string) {
    const r = await call(this.f, `${this.base}/users/${encodeURIComponent(userId)}`, { method: 'PUT', headers: this.headers(), body: JSON.stringify({ ban_duration: duration }) });
    if (r.status !== 200) this.fail(r.status, what);
  }
  async setPassword(userId: string, password: string): Promise<void> {
    const r = await call(this.f, `${this.base}/users/${encodeURIComponent(userId)}`, { method: 'PUT', headers: this.headers(), body: JSON.stringify({ password }) });
    if (r.status !== 200) this.fail(r.status, 'set password');
  }
  disableUser(userId: string) { return this.ban(userId, '876000h', 'disable user'); }
  enableUser(userId: string) { return this.ban(userId, 'none', 'enable user'); }
}
