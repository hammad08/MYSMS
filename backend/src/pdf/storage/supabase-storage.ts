import { serviceHeaders } from '../../auth/supabase/service-headers';
import { PdfNotFoundError, PdfStorage } from './pdf-storage';

type FetchLike = typeof fetch;
const TIMEOUT_MS = 20_000;

/**
 * Supabase Storage over REST with the service key, so the bucket stays private and the app never sees a storage URL. Errors name
 * the action and the HTTP status only: never the key, the path or the response body. Not yet run against a real project.
 */
export class SupabasePdfStorage implements PdfStorage {
  private readonly base: string;
  constructor(url: string, private readonly serviceKey: string, private readonly bucket: string, private readonly f: FetchLike = fetch) { this.base = `${url}/storage/v1/object`; }

  private async call(action: string, path: string, method: string, body?: Buffer | object, headers: Record<string, string> = {}): Promise<Response> {
    const json = body !== undefined && !Buffer.isBuffer(body);
    let res: Response;
    try {
      res = await this.f(`${this.base}/${path}`, {
        method, signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { ...serviceHeaders(this.serviceKey), ...(json ? { 'Content-Type': 'application/json' } : {}), ...headers },
        body: body === undefined ? undefined : json ? JSON.stringify(body) : new Uint8Array(body as Buffer),
      });
    } catch { throw new Error(`PDF storage is unreachable (${action})`); }
    return res;
  }
  private fail(action: string, status: number): never { throw new Error(`PDF storage: ${action} failed (${status})`); }
  private at(ref: string): string { return `${encodeURIComponent(this.bucket)}/${ref.split('/').map(encodeURIComponent).join('/')}`; }

  async put(ref: string, data: Buffer): Promise<void> {
    const r = await this.call('upload', this.at(ref), 'POST', data, { 'Content-Type': 'application/pdf', 'x-upsert': 'false', 'cache-control': 'no-store' });
    if (!r.ok) this.fail('upload', r.status);
  }

  async get(ref: string): Promise<Buffer> {
    const r = await this.call('download', `authenticated/${this.at(ref)}`, 'GET');
    if (r.ok) return Buffer.from(await r.arrayBuffer());
    // Storage reports a missing object as 404, or as 400 with statusCode "404" in the body.
    const body = (await r.json().catch(() => null)) as { statusCode?: unknown } | null;
    if (r.status === 404 || String(body?.statusCode) === '404') throw new PdfNotFoundError();
    return this.fail('download', r.status);
  }

  async list(folder: string, limit: number): Promise<{ name: string; isFolder: boolean }[]> {
    const r = await this.call('list', `list/${encodeURIComponent(this.bucket)}`, 'POST', { prefix: folder, limit, offset: 0, sortBy: { column: 'name', order: 'asc' } });
    if (!r.ok) this.fail('list', r.status);
    const rows = (await r.json()) as { name: string; id: string | null }[];
    return rows.map((x) => ({ name: x.name, isFolder: x.id === null }));
  }

  async remove(refs: string[]): Promise<void> {
    if (!refs.length) return;
    const r = await this.call('delete', encodeURIComponent(this.bucket), 'DELETE', { prefixes: refs });
    if (!r.ok) this.fail('delete', r.status);
  }
}
