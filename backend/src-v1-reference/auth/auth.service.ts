import { Inject, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { createHmac, randomBytes, randomUUID } from 'crypto';
import { PrismaService } from './prisma.service';
import { LoginThrottleService } from './login-throttle.service';
import { rateLimited, unauthorized, validation } from './errors';
import type { JwtPayload } from './auth.types';

export const ACCESS_TTL_SECONDS = 15 * 60;
export const REFRESH_TTL_MS = 30 * 24 * 3600 * 1000;
export const ARGON_OPTS = { type: argon2.argon2id } as const;
export const REFRESH_SECRET = 'REFRESH_SECRET';
const IP_MAX_FAILURES = 30;

@Injectable()
export class AuthService {
  private dummyHash?: Promise<string>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly throttle: LoginThrottleService,
    @Inject(REFRESH_SECRET) private readonly refreshSecret: string,
  ) {}

  // ---- token helpers ------------------------------------------------------
  /**
   * Refresh token wire format: `<familyId>.<secret>`. Stored token_hash: `<familyId>.<HMAC-SHA256(secret)>`.
   * The family id prefix lets us revoke a whole rotation chain without an extra column.
   */
  private hashToken(token: string): { family: string; hash: string } | null {
    const i = token.indexOf('.');
    if (i < 1 || i === token.length - 1) return null;
    const family = token.slice(0, i);
    const secret = token.slice(i + 1);
    return { family, hash: `${family}.${createHmac('sha256', this.refreshSecret).update(secret).digest('hex')}` };
  }

  private async issueRefresh(userId: string, family: string, deviceId: string | null): Promise<string> {
    const secret = randomBytes(32).toString('base64url');
    const token = `${family}.${secret}`;
    await this.prisma.refreshToken.create({
      data: { user_id: userId, token_hash: this.hashToken(token)!.hash, device_id: deviceId, expires_at: new Date(Date.now() + REFRESH_TTL_MS) },
    });
    return token;
  }

  private async tokenPair(user: { id: string; role: any; name: string }, family: string, deviceId: string | null) {
    const payload: JwtPayload = { sub: user.id, role: user.role, name: user.name };
    return {
      access_token: await this.jwt.signAsync(payload, { expiresIn: ACCESS_TTL_SECONDS }),
      refresh_token: await this.issueRefresh(user.id, family, deviceId),
      expires_in: ACCESS_TTL_SECONDS,
      token_type: 'Bearer' as const,
    };
  }

  private async revokeFamily(family: string) {
    await this.prisma.refreshToken.updateMany({
      where: { token_hash: { startsWith: `${family}.` }, revoked_at: null },
      data: { revoked_at: new Date() },
    });
  }

  // ---- login --------------------------------------------------------------
  async login(login: string, password: string, deviceName?: string, ip?: string) {
    const loginKey = `u:${login.trim().toLowerCase()}`;
    const ipKey = ip ? `ip:${ip}` : undefined;
    const wait = Math.max(this.throttle.lockedFor(loginKey), ipKey ? this.throttle.lockedFor(ipKey) : 0);
    if (wait > 0) throw rateLimited(`Too many failed attempts. Try again in ${Math.ceil(wait / 60)} minute(s).`);

    const key = login.trim();
    const user = await this.prisma.user.findFirst({ where: { OR: [{ email: key.toLowerCase() }, { phone: key }] } });
    // Always run one Argon2 verify so response time does not reveal whether the account exists.
    const hash = user?.password_hash ?? (await (this.dummyHash ??= argon2.hash('timing-equalizer', ARGON_OPTS)));
    const ok = await argon2.verify(hash, password).catch(() => false);
    if (!user || !ok || !user.is_active) {
      this.throttle.recordFailure(loginKey);
      if (ipKey) this.throttle.recordFailure(ipKey, IP_MAX_FAILURES);
      await this.audit(user?.id ?? null, 'auth.login_failed', user?.id ?? null, ip);
      throw unauthorized('Invalid login or password');
    }
    this.throttle.recordSuccess(loginKey);

    let deviceId: string | null = null;
    if (deviceName) {
      const existing = await this.prisma.device.findFirst({ where: { user_id: user.id, name: deviceName } });
      const dev = existing
        ? await this.prisma.device.update({ where: { id: existing.id }, data: { last_seen: new Date() } })
        : await this.prisma.device.create({ data: { user_id: user.id, name: deviceName, last_seen: new Date() } });
      deviceId = dev.id;
    }
    const pair = await this.tokenPair(user, randomUUID(), deviceId);
    return { ...pair, user: await this.me(user.id) };
  }

  // ---- refresh rotation ---------------------------------------------------
  async refresh(refreshToken: string) {
    const parsed = this.hashToken(refreshToken);
    if (!parsed) throw unauthorized();
    const row = await this.prisma.refreshToken.findUnique({ where: { token_hash: parsed.hash }, include: { user: true } });
    if (!row) throw unauthorized();
    if (row.revoked_at) {
      // A rotated (or logged-out) token was presented again: assume theft, kill the whole family.
      await this.revokeFamily(parsed.family);
      await this.audit(row.user_id, 'auth.refresh_reuse_detected', row.user_id);
      throw unauthorized();
    }
    if (row.expires_at.getTime() <= Date.now() || !row.user.is_active) throw unauthorized();
    // Atomic claim: only one concurrent request can rotate this token.
    const claimed = await this.prisma.refreshToken.updateMany({ where: { id: row.id, revoked_at: null }, data: { revoked_at: new Date() } });
    if (claimed.count !== 1) {
      await this.revokeFamily(parsed.family);
      throw unauthorized();
    }
    return this.tokenPair(row.user, parsed.family, row.device_id);
  }

  async logout(refreshToken: string, userId: string) {
    const parsed = this.hashToken(refreshToken);
    if (!parsed) return;
    const row = await this.prisma.refreshToken.findUnique({ where: { token_hash: parsed.hash } });
    if (row && row.user_id === userId) await this.revokeFamily(parsed.family);
  }

  // ---- password -----------------------------------------------------------
  async changePassword(userId: string, current: string, next: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || !(await argon2.verify(user.password_hash, current).catch(() => false))) {
      throw validation('Current password is incorrect', [{ field: 'current_password', message: 'incorrect' }]);
    }
    await this.prisma.user.update({ where: { id: userId }, data: { password_hash: await argon2.hash(next, ARGON_OPTS) } });
    // Sign out every session; the client logs in again with the new password.
    await this.prisma.refreshToken.updateMany({ where: { user_id: userId, revoked_at: null }, data: { revoked_at: new Date() } });
    await this.audit(userId, 'auth.password_changed', userId);
  }

  // ---- /me ----------------------------------------------------------------
  async me(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { teacher: { include: { assignments: true } } },
    });
    if (!user || !user.is_active) throw unauthorized();
    const items = (user.teacher?.assignments ?? []).map((a: any) => ({
      session_id: a.session_id, class_id: a.class_id, section_id: a.section_id, subject_id: a.subject_id ?? null,
      can_send_notices: a.can_send_notices, can_send_reports: a.can_send_reports,
    }));
    const admin = user.role === 'admin';
    return {
      id: user.id,
      name: user.name,
      role: user.role,
      permissions: {
        can_send_notices: admin || items.some((a: any) => a.can_send_notices),
        can_send_reports: admin || items.some((a: any) => a.can_send_reports),
      },
      assignments: { items },
    };
  }

  private async audit(actor: string | null, action: string, entityId: string | null, ip?: string) {
    try {
      await this.prisma.auditLog.create({ data: { actor_user_id: actor, action, entity_type: 'user', entity_id: entityId, ip: ip ?? null } });
    } catch { /* auditing must never break auth */ }
  }
}
