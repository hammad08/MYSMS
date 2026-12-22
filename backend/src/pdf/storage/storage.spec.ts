import type { AppConfig } from '../../common/config/config';
import { MediaLoaderRegistry } from '../../whatsapp/media-loader';
import { PdfFilesService } from '../pdf-files.service';
import { PdfPurgeService } from '../pdf-purge.service';
import { MemoryPdfStorage } from './memory-storage';
import { newRef, PdfNotFoundError, PdfStorage, schoolOfRef } from './pdf-storage';
import { SupabasePdfStorage } from './supabase-storage';

const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222';
const test = { nodeEnv: 'test' } as AppConfig;

describe('stored PDFs', () => {
  it('are readable by the WhatsApp worker for their own school only', async () => {
    const media = new MediaLoaderRegistry(), store = new MemoryPdfStorage(), files = new PdfFilesService(store, media);
    files.onModuleInit();
    const ref = await files.store(A, 'result', Buffer.from('%PDF-a'));
    expect(schoolOfRef(ref)).toBe(A);
    expect(await media.get()!.load(ref, { schoolId: A })).toEqual({ data: Buffer.from('%PDF-a'), mimeType: 'application/pdf' });
    await expect(files.load(B, ref)).rejects.toThrow(PdfNotFoundError);
    for (const bad of ['', '../x', `${ref}/..`, `2026-12-01/${A}/../${B}/x.pdf`]) await expect(files.load(A, bad)).rejects.toThrow(PdfNotFoundError);
    await expect(files.store('../x', 'result', Buffer.alloc(1))).rejects.toThrow();
  });
});

describe('purge', () => {
  it('deletes files more than 7 days old, for every school, and nothing younger', async () => {
    const store = new MemoryPdfStorage();
    const put = async (iso: string, school = A) => { const r = newRef(school, 'result', new Date(iso)); await store.put(r, Buffer.from('x')); return r; };
    const old = [await put('2026-12-01T10:00:00Z'), await put('2026-12-14T00:00:00Z', B), await put('2026-12-14T23:59:59Z')];
    for (let i = 0; i < 230; i++) await put('2026-12-02T10:00:00Z');
    const kept = [await put('2026-12-15T00:00:01Z'), await put('2026-12-22T09:00:00Z', B)];
    const p = new PdfPurgeService(store, test);
    expect(await p.purge(new Date('2026-12-22T00:00:00Z'))).toBe(old.length + 230);
    expect([...store.files.keys()].sort()).toEqual([...kept].sort());
    expect(await p.purge(new Date('2026-12-22T00:00:00Z'))).toBe(0);
  });
  it('leaves folders it did not make alone and stops when the store ignores deletes', async () => {
    const other = new MemoryPdfStorage();
    await other.put('logos/school.png', Buffer.from('x'));
    expect(await new PdfPurgeService(other, test).purge()).toBe(0);
    expect(other.files.size).toBe(1);
    const stuck: PdfStorage = new MemoryPdfStorage();
    await stuck.put(newRef(A, 'diary', new Date('2026-01-01')), Buffer.from('x'));
    stuck.remove = async () => undefined;
    await expect(new PdfPurgeService(stuck, test).purge()).rejects.toThrow(/still listed/);
  });
});

describe('Supabase storage client', () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const client = (status: number, body: unknown) => new SupabasePdfStorage('https://x.supabase.example', 'secret-key', 'school-pdfs', (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(Buffer.isBuffer(body) ? new Uint8Array(body) : JSON.stringify(body), { status });
  }) as unknown as typeof fetch);
  beforeEach(() => { calls.length = 0; });

  it('uploads without overwriting, downloads through the private route, lists and deletes', async () => {
    const ref = newRef(A, 'result');
    await client(200, {}).put(ref, Buffer.from('%PDF'));
    expect(calls[0].url).toBe(`https://x.supabase.example/storage/v1/object/school-pdfs/${ref}`);
    expect(calls[0].init).toMatchObject({ method: 'POST', headers: { Authorization: 'Bearer secret-key', 'Content-Type': 'application/pdf', 'x-upsert': 'false' } });
    expect((await client(200, Buffer.from('%PDF')).get(ref)).toString()).toBe('%PDF');
    expect(calls[1].url).toBe(`https://x.supabase.example/storage/v1/object/authenticated/school-pdfs/${ref}`);
    expect(await client(200, [{ name: '2026-12-01', id: null }, { name: 'a.pdf', id: 'z' }]).list('', 100)).toEqual([{ name: '2026-12-01', isFolder: true }, { name: 'a.pdf', isFolder: false }]);
    await client(200, []).remove([ref]);
    expect(calls[3].init).toMatchObject({ method: 'DELETE', body: JSON.stringify({ prefixes: [ref] }) });
    await client(200, []).remove([]);
    expect(calls).toHaveLength(4);
  });
  it('tells a missing file from a failure and never puts the key or path in an error', async () => {
    const ref = newRef(A, 'result');
    await expect(client(400, { statusCode: '404', error: 'not_found' }).get(ref)).rejects.toThrow(PdfNotFoundError);
    const e = await client(500, { message: `secret-key ${ref}` }).get(ref).catch((x: Error) => x) as Error;
    expect(e.message).toBe('PDF storage: download failed (500)');
  });
});
