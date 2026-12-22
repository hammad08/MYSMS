import { Module } from '@nestjs/common';
import { OutboxModule } from '../../whatsapp/outbox/outbox.module';
import { DiarySendController } from './diary-send.controller';
import { DiarySendService } from './diary-send.service';

/** Register in AppModule. PrismaService, AuditService and TeacherScopeService come from the global Auth/Audit modules. */
@Module({ imports: [OutboxModule], controllers: [DiarySendController], providers: [DiarySendService], exports: [DiarySendService] })
export class DiarySendModule {}
