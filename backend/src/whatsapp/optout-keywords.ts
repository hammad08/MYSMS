/**
 * Words that mean "stop messaging me". Compared with the whole reply after trimming, lower-casing and removing punctuation,
 * so "STOP", "Stop." and " stop " match but "please do not stop the bus" does not.
 * `بند` is the Urdu word used in the template footer ("پیغامات بند کرنے کے لیے STOP لکھ کر بھیجیں"); ایقاف / إيقاف are the
 * Arabic-script spellings of "stop".
 */
export const OPT_OUT_KEYWORDS: ReadonlySet<string> = new Set([
  'stop', 'stop all', 'unsubscribe', 'cancel', 'optout', 'opt out',
  'بند', 'ایقاف', 'ايقاف', 'إيقاف', 'ٹھہریں',
]);

export function normalizeReply(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/[\p{P}\p{S}\u200c\u200f\u200e]+/gu, ' ').replace(/\s+/g, ' ').trim();
}

export function isOptOutText(text: unknown): boolean {
  return typeof text === 'string' && OPT_OUT_KEYWORDS.has(normalizeReply(text));
}
