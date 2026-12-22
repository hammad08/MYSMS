import { Injectable } from '@nestjs/common';

export interface ThrottleOptions {
  maxFailures: number;
  windowMs: number;
  lockMs: number;
}
export const DEFAULT_THROTTLE: ThrottleOptions = { maxFailures: 5, windowMs: 15 * 60_000, lockMs: 15 * 60_000 };

interface Entry { failures: number; firstAt: number; lockedUntil: number }

/**
 * Failed-login counter with temporary lockout, keyed by normalized login (and separately by IP, with a higher limit).
 * In-memory: correct for a single API instance. Swap for Redis if the API is scaled out (see report).
 */
@Injectable()
export class LoginThrottleService {
  private readonly entries = new Map<string, Entry>();
  constructor(private readonly opts: ThrottleOptions = DEFAULT_THROTTLE, private readonly now: () => number = Date.now) {}

  /** Seconds until unlock, or 0 when not locked. */
  lockedFor(key: string): number {
    const e = this.entries.get(key);
    if (!e) return 0;
    const t = this.now();
    if (e.lockedUntil > t) return Math.ceil((e.lockedUntil - t) / 1000);
    if (e.lockedUntil && e.lockedUntil <= t) this.entries.delete(key);
    return 0;
  }

  recordFailure(key: string, maxFailures = this.opts.maxFailures): void {
    const t = this.now();
    let e = this.entries.get(key);
    if (!e || t - e.firstAt > this.opts.windowMs) e = { failures: 0, firstAt: t, lockedUntil: 0 };
    e.failures += 1;
    if (e.failures >= maxFailures) e.lockedUntil = t + this.opts.lockMs;
    this.entries.set(key, e);
    if (this.entries.size > 10_000) this.prune();
  }

  recordSuccess(key: string): void {
    this.entries.delete(key);
  }

  private prune() {
    const t = this.now();
    for (const [k, e] of this.entries) if (t - e.firstAt > this.opts.windowMs && e.lockedUntil <= t) this.entries.delete(k);
  }
}
