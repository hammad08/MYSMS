import { Module } from '@nestjs/common';
import { ResultsModule } from '../../results/results.module';
import { OutboxModule } from '../../whatsapp/outbox/outbox.module';
import { ReportsSendController } from './reports-send.controller';
import { ReportsSendService } from './reports-send.service';

/** AuthModule (TeacherScopeService, PrismaService) and AuditModule are global. GET /batches/* is served by OutboxModule. */
@Module({ imports: [ResultsModule, OutboxModule], controllers: [ReportsSendController], providers: [ReportsSendService], exports: [ReportsSendService] })
export class ReportsSendModule {}
