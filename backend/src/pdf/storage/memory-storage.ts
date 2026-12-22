import { PdfNotFoundError, PdfStorage } from './pdf-storage';

/** In-memory storage for tests (bound when NODE_ENV=test). */
export class MemoryPdfStorage implements PdfStorage {
  readonly files = new Map<string, Buffer>();

  async put(ref: string, data: Buffer): Promise<void> {
    if (this.files.has(ref)) throw new Error('path already used');
    this.files.set(ref, data);
  }
  async get(ref: string): Promise<Buffer> {
    const f = this.files.get(ref);
    if (!f) throw new PdfNotFoundError();
    return f;
  }
  async list(folder: string, limit: number): Promise<{ name: string; isFolder: boolean }[]> {
    const prefix = folder ? `${folder}/` : '';
    const out = new Map<string, boolean>();
    for (const ref of [...this.files.keys()].sort()) if (ref.startsWith(prefix)) {
      const [name, ...rest] = ref.slice(prefix.length).split('/');
      out.set(name, rest.length > 0);
    }
    return [...out].slice(0, limit).map(([name, isFolder]) => ({ name, isFolder }));
  }
  async remove(refs: string[]): Promise<void> { refs.forEach((r) => this.files.delete(r)); }
}
