import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { MediaLoaderRegistry } from '../whatsapp/media-loader';
import { newRef, PDF_STORAGE, PdfKind, PdfNotFoundError, PdfStorage, schoolOfRef } from './storage/pdf-storage';

/** Stores PDFs for sending and hands them to the WhatsApp worker. A path is only readable for the school it was made for. */
@Injectable()
export class PdfFilesService implements OnModuleInit {
  constructor(@Inject(PDF_STORAGE) private readonly storage: PdfStorage, private readonly media: MediaLoaderRegistry) {}

  onModuleInit(): void {
    this.media.register({ load: async (ref, { schoolId }) => ({ data: await this.load(schoolId, ref), mimeType: 'application/pdf' }) });
  }

  /** Returns the `media.ref` for EnqueueService. */
  async store(schoolId: string, kind: PdfKind, data: Buffer): Promise<string> {
    const ref = newRef(schoolId, kind);
    if (schoolOfRef(ref) !== schoolId) throw new Error('store() needs a school id');
    await this.storage.put(ref, data);
    return ref;
  }

  async load(schoolId: string, ref: string): Promise<Buffer> {
    if (schoolOfRef(ref) !== schoolId) throw new PdfNotFoundError();
    return this.storage.get(ref);
  }
}
