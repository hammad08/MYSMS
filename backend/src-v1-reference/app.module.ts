import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { validateEnv } from './common/config';
import { HealthController } from './health/health.controller';
import { AuthModule } from './auth/auth.module';
import { AuditModule } from './audit/audit.module';
import { UsersModule } from './users/users.module';
import { AcademicModule } from './academic/academic.module';
import { SettingsModule } from './settings/settings.module';
import { StudentsModule } from './students/students.module';
import { WhatsappConfigModule } from './whatsapp/config/whatsapp-config.module';
import { AttendanceModule } from './attendance/attendance.module';
import { AttendanceReportsModule } from './attendance/reports/attendance-reports.module';
import { ExamsModule } from './exams/exams.module';
import { CardsModule } from './cards/cards.module';
import { GradingModule } from './grading/grading.module';
import { ResultsModule } from './results/results.module';
import { OutboxModule } from './whatsapp/outbox/outbox.module';
import { ReportsPdfModule } from './reports/reports-pdf.module';
import { ReportsSendModule } from './reports/send/reports-send.module';
import { NoticesModule } from './notices/notices.module';
import { DiaryModule } from './diary/diary.module';
import { DiarySendModule } from './diary/send/diary-send.module';
import { WebhookModule } from './whatsapp/webhook/webhook.module';

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }), AuthModule, AuditModule, UsersModule, AcademicModule, SettingsModule, StudentsModule, WhatsappConfigModule, OutboxModule, AttendanceModule, AttendanceReportsModule, CardsModule, ExamsModule, GradingModule, ResultsModule, ReportsPdfModule, ReportsSendModule, NoticesModule, DiaryModule, DiarySendModule, WebhookModule],
  controllers: [HealthController],
})
export class AppModule {}
