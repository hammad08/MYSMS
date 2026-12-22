import { Injectable } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { promises as fs } from 'fs';
import { join } from 'path';

export const STORAGE_SERVICE = Symbol('STORAGE_SERVICE');

export interface StoredFile { url: string }

/** Where uploaded files live. Swap the implementation (S3, GCS...) without touching the students module. */
export interface StorageService {
  /** Persist bytes under a generated name; callers never choose the file name. */
  save(input: { buffer: Buffer; extension: string; folder: string }): Promise<StoredFile>;
  /** Best-effort removal of a previously saved file, identified by the url save() returned. */
  remove(url: string): Promise<void>;
}

/** Development implementation: files on local disk under UPLOAD_DIR (default ./uploads), served at /uploads. */
@Injectable()
export class LocalDiskStorageService implements StorageService {
  private root() { return process.env.UPLOAD_DIR ?? join(process.cwd(), 'uploads'); }
  private base() { return (process.env.PUBLIC_BASE_URL ?? `http://localhost:${process.env.PORT ?? 3000}`).replace(/\/$/, ''); }

  async save({ buffer, extension, folder }: { buffer: Buffer; extension: string; folder: string }): Promise<StoredFile> {
    if (!/^[a-z0-9]{2,5}$/.test(extension) || !/^[a-z0-9_-]+$/.test(folder)) throw new Error('invalid storage target');
    const name = `${randomBytes(16).toString('hex')}.${extension}`;
    const dir = join(this.root(), folder);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(join(dir, name), buffer, { flag: 'wx' });
    return { url: `${this.base()}/uploads/${folder}/${name}` };
  }

  async remove(url: string): Promise<void> {
    const prefix = `${this.base()}/uploads/`;
    if (!url.startsWith(prefix)) return;
    const rel = url.slice(prefix.length);
    if (!/^[a-z0-9_-]+\/[a-f0-9]{32}\.[a-z0-9]{2,5}$/.test(rel)) return;
    await fs.unlink(join(this.root(), rel)).catch(() => undefined);
  }
}
