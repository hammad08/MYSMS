import { Module } from '@nestjs/common';
import { OutboxModule } from '../whatsapp/outbox/outbox.module';
import { NoticesController } from './notices.controller';
import { NoticesService } from './notices.service';

@Module({ imports: [OutboxModule], controllers: [NoticesController], providers: [NoticesService], exports: [NoticesService] })
export class NoticesModule {}
