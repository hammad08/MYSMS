import { createHash } from 'crypto';
import { ThrottlerModuleOptions } from '@nestjs/throttler';
import { AppConfig } from './config/config';

export type RouteKind = 'login' | 'refresh' | 'webhook' | 'other';

/** Uses the matched route when Nest has resolved it (guards run after routing), else the normalised URL. */
export function classifyRequest(req: any): RouteKind {
  const raw: string = (req?.route?.path ?? String(req?.originalUrl ?? req?.url ?? '').split('?')[0]) as string;
  const p = raw.toLowerCase().replace(/\/{2,}/g, '/').replace(/\/$/, '');
  if (/\/auth\/login$/.test(p)) return 'login';
  if (/\/auth\/refresh$/.test(p)) return 'refresh';
  if (/\/webhooks(\/|$)/.test(p)) return 'webhook';
  return 'other';
}

const h = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 32);
const ip = (req: any) => String(req.ip ?? req.socket?.remoteAddress ?? 'unknown');

/**
 * Five limiters. Everyone has `default`, per signed-in person and IP: all teachers of a school share the address of its Wi-Fi, and
 * entering marks makes a request per mark. The token is not checked yet at this point, so `address` caps the whole IP as well. Login and refresh add `auth_ip` and `auth_account`; the webhook gets its
 * own generous `webhook` bucket and skips `default` and `address`.
 *
 * `auth_account` is keyed by (account, client IP), not by account alone. A bucket on the account alone would let any
 * stranger lock the real user out by sending wrong passwords (review finding F-01); with the IP in the key the attacker
 * only exhausts their own bucket, while guessing against one account from one address is still capped.
 */
export function throttlerOptions(cfg: AppConfig): ThrottlerModuleOptions {
  const t = cfg.throttle;
  const kind = (c: any) => classifyRequest(c.switchToHttp().getRequest());
  const authOnly = (c: any) => { const k = kind(c); return k !== 'login' && k !== 'refresh'; };
  const token = (req: any) => String(req.headers?.authorization ?? '');
  const generateKey = (c: any, tracker: string, name: string) => (name === 'default' || name === 'address' || name === 'webhook' ? `${name}:${tracker}` : `${name}:${kind(c)}:${tracker}`);
  return {
    generateKey,
    errorMessage: 'Too many requests, try again later',
    throttlers: [
      { name: 'default', ttl: t.defaultTtlMs, limit: t.defaultLimit, skipIf: (c) => kind(c) === 'webhook', getTracker: (req) => `${h(token(req))}|${ip(req)}` },
      { name: 'address', ttl: t.defaultTtlMs, limit: t.addressLimit, skipIf: (c) => kind(c) === 'webhook', getTracker: (req) => ip(req) },
      { name: 'webhook', ttl: 60_000, limit: t.webhook, skipIf: (c) => kind(c) !== 'webhook' },
      { name: 'auth_ip', ttl: 60_000, limit: (c) => (kind(c) === 'login' ? t.loginIp : t.refreshIp), skipIf: authOnly, getTracker: (req) => ip(req) },
      {
        name: 'auth_account', ttl: 60_000, limit: (c) => (kind(c) === 'login' ? t.loginAccount : t.refreshAccount), skipIf: authOnly,
        getTracker: (req) => {
          const body = req.body ?? {};
          const who = classifyRequest(req) === 'login'
            ? String(typeof body.email === 'string' ? body.email : '').trim().toLowerCase()
            : String(typeof body.refresh_token === 'string' ? body.refresh_token : '');
          return `${h(who)}|${ip(req)}`;
        },
      },
    ],
  };
}
