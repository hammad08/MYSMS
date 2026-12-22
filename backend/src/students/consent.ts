import { ApiError } from '../common/errors/api-error';

export type OptInSource = 'admin' | 'import' | 'parent_reply';
export type OptOutSource = 'admin' | 'stop_reply';

/** The consent columns shared by students (mirror of the primary guardian) and guardians. */
export interface ConsentState {
  whatsappOptIn: boolean;
  optedInAt: Date | null;
  optInSource: OptInSource | null;
  optedOutAt: Date | null;
  optOutSource: OptOutSource | null;
}

export const NO_CONSENT: ConsentState = { whatsappOptIn: false, optedInAt: null, optInSource: null, optedOutAt: null, optOutSource: null };

export const asConsent = (r: Record<string, any>): ConsentState => ({
  whatsappOptIn: r.whatsappOptIn, optedInAt: r.optedInAt, optInSource: r.optInSource, optedOutAt: r.optedOutAt, optOutSource: r.optOutSource,
});

/**
 * The consent state after an admin sets the box to `want`. Consent is never pre-ticked (new records start false). The time and
 * source of an opt-in are kept; turning it off records an opt-out. A number that opted out with a STOP reply cannot be switched
 * on again by staff (only the parent can opt back in), so that is refused rather than silently ignored.
 * `prev` is the state of the same number, or of a STOP elsewhere in the school for that number (see GuardiansService).
 */
export function nextConsent(prev: ConsentState | null, want: boolean, source: OptInSource = 'admin', now = new Date()): ConsentState {
  const cur = prev ?? NO_CONSENT;
  if (want === cur.whatsappOptIn) return { ...cur };
  if (want) {
    if (cur.optOutSource === 'stop_reply') {
      throw ApiError.conflict('This number opted out by replying STOP. Only the parent can opt in again, so consent cannot be turned on here.');
    }
    return { whatsappOptIn: true, optedInAt: now, optInSource: source, optedOutAt: null, optOutSource: null };
  }
  return { whatsappOptIn: false, optedInAt: cur.optedInAt, optInSource: cur.optInSource, optedOutAt: now, optOutSource: 'admin' };
}
