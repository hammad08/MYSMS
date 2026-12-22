import { randomUUID } from 'crypto';
import { SignJWT } from 'jose';

export const TEST_JWT_SECRET = 'test-secret-test-secret-test-secret-1234';
export const TEST_ISSUER = 'https://test.supabase.example/auth/v1';

export interface TestTokenOptions {
  sub?: string;
  role?: string | null;
  schoolId?: string | null;
  appMetadata?: Record<string, unknown>;
  secret?: string;
  audience?: string;
  issuer?: string;
  expiresInS?: number;
  email?: string;
  userMetadata?: Record<string, unknown>;
  alg?: string;
}

/** Signs a Supabase-shaped access token for tests. Lives in src so other tasks can reuse it in their API tests. */
export async function signTestToken(o: TestTokenOptions = {}): Promise<string> {
  const app: Record<string, unknown> = o.appMetadata ?? {};
  if (!o.appMetadata) {
    if (o.role !== null) app.role = o.role ?? 'admin';
    if (o.schoolId) app.school_id = o.schoolId;
  }
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ email: o.email ?? 'user@example.test', role: 'authenticated', app_metadata: app, user_metadata: o.userMetadata ?? {} })
    .setProtectedHeader({ alg: (o.alg ?? 'HS256') as 'HS256' })
    .setSubject(o.sub ?? randomUUID())
    .setAudience(o.audience ?? 'authenticated')
    .setIssuer(o.issuer ?? TEST_ISSUER)
    .setIssuedAt(now)
    .setExpirationTime(now + (o.expiresInS ?? 3600))
    .sign(new TextEncoder().encode(o.secret ?? TEST_JWT_SECRET));
}
