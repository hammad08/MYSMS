import { Inject, Injectable, Logger } from '@nestjs/common';
import { createRemoteJWKSet, decodeProtectedHeader, jwtVerify, JWTPayload } from 'jose';
import { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { AuthContext, ROLES, Role } from '../tenancy/auth-context';

export class TokenRejected extends Error {
  constructor(readonly reason: string) { super(`Token rejected: ${reason}`); this.name = 'TokenRejected'; }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ASYMMETRIC = ['RS256', 'ES256', 'EdDSA'];

/**
 * Verifies a Supabase access token. HS256 against SUPABASE_JWT_SECRET, or an asymmetric algorithm against the JWKS; the
 * algorithm is pinned per key type so a token cannot switch algorithms ("none", or HS256 signed with a public key).
 * Requires exp and sub, checks audience, issuer and expiry, then reads app_metadata (writable only with the service key,
 * unlike user_metadata, which users can edit themselves).
 */
@Injectable()
export class JwtVerifier {
  private readonly log = new Logger('JwtVerifier');
  private readonly secret?: Uint8Array;
  private readonly jwks?: ReturnType<typeof createRemoteJWKSet>;

  constructor(@Inject(APP_CONFIG) private readonly cfg: AppConfig) {
    if (cfg.jwt.secret) this.secret = new TextEncoder().encode(cfg.jwt.secret);
    if (cfg.jwt.jwksUrl) this.jwks = createRemoteJWKSet(new URL(cfg.jwt.jwksUrl), { cooldownDuration: 30_000, timeoutDuration: 5_000 });
  }

  async verify(token: string): Promise<AuthContext> {
    let payload: JWTPayload;
    try {
      const alg = decodeProtectedHeader(token).alg;
      const opts = { issuer: this.cfg.jwt.issuer, audience: this.cfg.jwt.audience, clockTolerance: this.cfg.jwt.clockToleranceS, requiredClaims: ['exp', 'sub'] };
      if (alg === 'HS256' && this.secret) ({ payload } = await jwtVerify(token, this.secret, { ...opts, algorithms: ['HS256'] }));
      else if (alg && ASYMMETRIC.includes(alg) && this.jwks) ({ payload } = await jwtVerify(token, this.jwks, { ...opts, algorithms: ASYMMETRIC }));
      else throw new TokenRejected(`unsupported algorithm`);
    } catch (e) {
      if (e instanceof TokenRejected) throw e;
      throw new TokenRejected((e as Error)?.name ?? 'invalid');
    }
    return this.claimsToContext(payload);
  }

  claimsToContext(payload: JWTPayload): AuthContext {
    const sub = payload.sub;
    if (typeof sub !== 'string' || !UUID.test(sub)) throw new TokenRejected('bad subject');
    const meta = payload['app_metadata'];
    if (!meta || typeof meta !== 'object' || Array.isArray(meta)) throw new TokenRejected('no app_metadata');
    const role = (meta as any).role;
    if (typeof role !== 'string' || !(ROLES as readonly string[]).includes(role)) throw new TokenRejected('no valid role');
    let schoolId: string | null = null;
    if (role !== 'super_admin') {
      const s = (meta as any).school_id;
      if (typeof s !== 'string' || !UUID.test(s)) throw new TokenRejected('school role without school_id');
      schoolId = s.toLowerCase();
    }
    const um = payload['user_metadata'];
    const name = um && typeof um === 'object' && typeof (um as any).name === 'string' ? String((um as any).name).trim().slice(0, 120) : null;
    return { userId: sub.toLowerCase(), role: role as Role, schoolId, email: typeof payload['email'] === 'string' ? payload['email'] : null, displayName: name || null };
  }
}
