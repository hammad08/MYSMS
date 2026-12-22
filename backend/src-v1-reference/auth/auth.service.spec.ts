import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { AuthService } from './auth.service';
import { LoginThrottleService } from './login-throttle.service';

/** Tiny in-memory Prisma double for users + refresh tokens. */
function makePrisma(user: any) {
  const tokens: any[] = [];
  let seq = 0;
  const match = (t: any, w: any) =>
    (w.id === undefined || t.id === w.id) &&
    (w.user_id === undefined || t.user_id === w.user_id) &&
    (w.revoked_at !== null || t.revoked_at === null) &&
    (!w.token_hash?.startsWith || t.token_hash.startsWith(w.token_hash.startsWith));
  return {
    tokens,
    user: {
      findFirst: jest.fn(async () => user),
      findUnique: jest.fn(async () => ({ ...user, teacher: null })),
    },
    device: { findFirst: jest.fn(), create: jest.fn(), update: jest.fn() },
    auditLog: { create: jest.fn(async () => ({})) },
    refreshToken: {
      create: jest.fn(async ({ data }: any) => { const r = { id: `t${++seq}`, revoked_at: null, ...data }; tokens.push(r); return r; }),
      findUnique: jest.fn(async ({ where }: any) => {
        const r = tokens.find((t) => t.token_hash === where.token_hash);
        return r ? { ...r, user } : null;
      }),
      updateMany: jest.fn(async ({ where, data }: any) => {
        const hits = tokens.filter((t) => match(t, where));
        hits.forEach((t) => Object.assign(t, data));
        return { count: hits.length };
      }),
    },
  };
}

describe('AuthService', () => {
  let user: any;
  let prisma: ReturnType<typeof makePrisma>;
  let throttle: LoginThrottleService;
  let clock: number;
  let svc: AuthService;

  beforeAll(async () => {
    user = { id: 'u1', name: 'Ann', role: 'teacher', is_active: true, email: 'a@x.io', password_hash: await argon2.hash('correct-horse', { type: argon2.argon2id }) };
  });
  beforeEach(() => {
    clock = 1_000_000;
    prisma = makePrisma(user);
    throttle = new LoginThrottleService({ maxFailures: 3, windowMs: 60_000, lockMs: 300_000 }, () => clock);
    svc = new AuthService(prisma as any, new JwtService({ secret: 's'.repeat(32) }), throttle, 'r'.repeat(32));
  });

  it('logs in, stores only a hash of the refresh token', async () => {
    const res = await svc.login('a@x.io', 'correct-horse');
    expect(res.expires_in).toBe(900);
    expect(prisma.tokens).toHaveLength(1);
    expect(res.refresh_token).not.toContain(prisma.tokens[0].token_hash.split('.')[1]);
    expect(prisma.tokens[0].token_hash).not.toBe(res.refresh_token);
    expect(user.password_hash.startsWith('$argon2id$')).toBe(true);
  });

  it('rotates refresh tokens and keeps the family', async () => {
    const first = await svc.login('a@x.io', 'correct-horse');
    const second = await svc.refresh(first.refresh_token);
    expect(second.refresh_token).not.toBe(first.refresh_token);
    expect(second.refresh_token.split('.')[0]).toBe(first.refresh_token.split('.')[0]);
    expect(prisma.tokens[0].revoked_at).toBeTruthy();
    expect(prisma.tokens[1].revoked_at).toBeNull();
  });

  it('reuse of a rotated token revokes the whole family', async () => {
    const first = await svc.login('a@x.io', 'correct-horse');
    const second = await svc.refresh(first.refresh_token);
    await expect(svc.refresh(first.refresh_token)).rejects.toMatchObject({ status: 401 });
    expect(prisma.tokens.every((t) => t.revoked_at)).toBe(true);
    // the legitimate newest token is now dead too
    await expect(svc.refresh(second.refresh_token)).rejects.toMatchObject({ status: 401 });
  });

  it('reuse detection does not touch other families (other devices)', async () => {
    const a = await svc.login('a@x.io', 'correct-horse');
    const b = await svc.login('a@x.io', 'correct-horse');
    await svc.refresh(a.refresh_token);
    await expect(svc.refresh(a.refresh_token)).rejects.toBeDefined();
    await expect(svc.refresh(b.refresh_token)).resolves.toBeDefined();
  });

  it('rejects garbage and expired refresh tokens', async () => {
    await expect(svc.refresh('nope')).rejects.toMatchObject({ status: 401 });
    const t = await svc.login('a@x.io', 'correct-horse');
    prisma.tokens[0].expires_at = new Date(Date.now() - 1000);
    await expect(svc.refresh(t.refresh_token)).rejects.toMatchObject({ status: 401 });
  });

  it('logout revokes the family', async () => {
    const t = await svc.login('a@x.io', 'correct-horse');
    const r = await svc.refresh(t.refresh_token);
    await svc.logout(r.refresh_token, 'u1');
    expect(prisma.tokens.every((x) => x.revoked_at)).toBe(true);
  });

  it('locks out after repeated failures, even for the correct password, then unlocks', async () => {
    for (let i = 0; i < 3; i++) await expect(svc.login('a@x.io', 'bad')).rejects.toMatchObject({ status: 401 });
    await expect(svc.login('a@x.io', 'correct-horse')).rejects.toMatchObject({ status: 429, response: { code: 'RATE_LIMITED' } });
    clock += 301_000;
    await expect(svc.login('a@x.io', 'correct-horse')).resolves.toHaveProperty('access_token');
  });

  it('inactive users cannot log in', async () => {
    prisma.user.findFirst.mockResolvedValueOnce({ ...user, is_active: false });
    await expect(svc.login('a@x.io', 'correct-horse')).rejects.toMatchObject({ status: 401 });
  });
});
