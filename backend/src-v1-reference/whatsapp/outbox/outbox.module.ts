import { Module } from '@nestjs/common';
import { CryptoService } from '../config/crypto.service';
import { WHATSAPP_API_CLIENT } from '../config/whatsapp-api.client';
import { CloudApiClient } from './cloud-client';
import { BatchesController, MessagesController } from './outbox.controller';
import { OutboxProcessor, OutboxWorker } from './outbox.processor';
import { BullOutboxQueue } from './outbox.queue';
import { OutboxService } from './outbox.service';
import { OUTBOX_QUEUE } from './outbox.types';

/** API side: producer only. No access token is read or decrypted in this process. */
@Module({
  controllers: [BatchesController, MessagesController],
  providers: [OutboxService, { provide: OUTBOX_QUEUE, useClass: BullOutboxQueue }],
  exports: [OutboxService],
})
export class OutboxModule {}

/** Worker side: consumer + sender. Imported only by src/worker.ts. */
@Module({
  providers: [
    { provide: CryptoService, useFactory: () => new CryptoService(process.env) },
    { provide: WHATSAPP_API_CLIENT, useFactory: () => new CloudApiClient() },
    OutboxProcessor,
    OutboxWorker,
    OutboxService,
    { provide: OUTBOX_QUEUE, useClass: BullOutboxQueue },
  ],
})
export class OutboxWorkerModule {}
