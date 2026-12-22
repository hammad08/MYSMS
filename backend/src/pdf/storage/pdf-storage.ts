import { randomUUID } from 'crypto';
import { MediaNotFoundError } from '../../whatsapp/media-loader';

export const PDF_STORAGE = Symbol('PDF_STORAGE');

/** Private object store for generated PDFs. Paths come from newRef() only; nothing here is ever a public URL. */
export interface PdfStorage {
  put(ref: string, data: Buffer): Promise<void>;
  /** Throws PdfNotFoundError when the file is gone (for example purged). */
  get(ref: string): Promise<Buffer>;
  /** Direct children of a folder ('' is the root), at most `limit`. */
  list(folder: string, limit: number): Promise<{ name: string; isFolder: boolean }[]>;
  remove(refs: string[]): Promise<void>;
}

export class PdfNotFoundError extends MediaNotFoundError { constructor() { super('The stored PDF no longer exists'); this.name = 'PdfNotFoundError'; } }

export type PdfKind = 'result' | 'diary' | 'notice';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const REF = new RegExp(`^(\\d{4}-\\d{2}-\\d{2})/(${UUID})/(result|diary|notice)/${UUID}\\.pdf$`);

/**
 * `<day>/<school>/<kind>/<random>.pdf`. The day comes first so the clean-up deletes whole days without a table of files: a PDF
 * whose database transaction rolled back is still found. The random name says nothing about the child.
 */
export const newRef = (schoolId: string, kind: PdfKind, now = new Date()): string => `${now.toISOString().slice(0, 10)}/${schoolId}/${kind}/${randomUUID()}.pdf`;

/** The school a path belongs to, or null when it is not a path made by newRef(). */
export const schoolOfRef = (ref: string): string | null => REF.exec(ref)?.[2] ?? null;
