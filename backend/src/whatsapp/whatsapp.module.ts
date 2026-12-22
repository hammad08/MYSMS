import { Module } from '@nestjs/common';
import { StudentsModule } from '../students/students.module';
import { EnqueueService } from './enqueue.service';
import { MediaLoaderRegistry } from './media-loader';
import { HttpMetaClient } from './meta/http-meta-client';
import { META_CLIENT } from './meta/meta-client';
import { MessagesController } from './messages.controller';
import { MessagesService } from './messages.service';
import { OutboxWorker } from './outbox.worker';
import { PlatformConfigService } from './platform-config.service';
import { PlatformController } from './platform.controller';
import { TemplatesService } from './templates.service';
import { WebhookController, WebhookSignatureGuard } from './webhook.controller';
import { WebhookService } from './webhook.service';

/**
 * WhatsApp core: platform config, template registry, the Postgres outbox and its worker, the Meta webhook.
 * Other modules import this and call EnqueueService.enqueue(). The Meta client is bound to HttpMetaClient (graph.facebook.com);
 * tests override META_CLIENT with an HttpMetaClient aimed at the FakeMeta server.
 */
@Module({
  imports: [StudentsModule],
  controllers: [PlatformController, MessagesController, WebhookController],
  providers: [
    { provide: META_CLIENT, useFactory: () => new HttpMetaClient({ baseUrl: process.env.WHATSAPP_GRAPH_BASE_URL }) },
    PlatformConfigService, TemplatesService, EnqueueService, MessagesService, MediaLoaderRegistry, OutboxWorker, WebhookService, WebhookSignatureGuard,
  ],
  exports: [EnqueueService, TemplatesService, MediaLoaderRegistry, OutboxWorker, META_CLIENT],
})
export class WhatsappModule {}
