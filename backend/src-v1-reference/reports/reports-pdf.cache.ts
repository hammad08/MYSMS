import { createHash } from 'crypto';

export interface PdfCache {
  get(key: string): Buffer | undefined;
  set(key: string, value: Buffer): void;
}
export const PDF_CACHE = Symbol('PDF_CACHE');

/** In-memory LRU: a Map keeps insertion order, so re-inserting on read makes the first key the least recently used. */
export class LruPdfCache implements PdfCache {
  private readonly map = new Map<string, Buffer>();
  constructor(private readonly max = 200) {}
  get size() { return this.map.size; }
  get(key: string): Buffer | undefined {
    const v = this.map.get(key);
    if (v === undefined) return undefined;
    this.map.delete(key); this.map.set(key, v);
    return v;
  }
  set(key: string, value: Buffer): void {
    this.map.delete(key); this.map.set(key, value);
    while (this.map.size > this.max) this.map.delete(this.map.keys().next().value as string);
  }
}

/** JSON with sorted object keys, so equal data always hashes equally. */
export function stableStringify(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stableStringify(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}
export const hashPayload = (v: unknown) => createHash('sha256').update(stableStringify(v)).digest('hex');
