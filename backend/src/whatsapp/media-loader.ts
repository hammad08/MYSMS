import { Injectable } from '@nestjs/common';

/** Reads a stored PDF (the `media_ref` of a message) for upload to Meta. The storage module registers the real one. */
export interface MediaLoader {
  load(ref: string, ctx: { schoolId: string }): Promise<{ data: Buffer; mimeType?: string }>;
}

@Injectable()
export class MediaLoaderRegistry {
  private loader: MediaLoader | null = null;
  register(loader: MediaLoader): void { this.loader = loader; }
  get(): MediaLoader | null { return this.loader; }
}
