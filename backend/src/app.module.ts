import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_PIPE } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { ActiveStaffGuard } from './auth/active-staff.guard';
import { AuthGuard } from './auth/auth.guard';
import { AuthModule } from './auth/auth.module';
import { RolesGuard } from './auth/roles.guard';
import { AppConfig } from './common/config/config';
import { APP_CONFIG, ConfigModule } from './common/config/config.module';
import { CommonModule } from './common/common.module';
import { ErrorEnvelopeFilter } from './common/errors/error-envelope.filter';
import { createValidationPipe } from './common/errors/validation';
import { throttlerOptions } from './common/throttle';
import { TenancyModule } from './tenancy/tenancy.module';
import { AcademicModule } from './academic/academic.module';
import { AuditModule } from './audit/audit.module';
import { SchoolsModule } from './schools/schools.module';
import { SettingsModule } from './settings/settings.module';
import { StaffModule } from './staff/staff.module';
import { AdmissionsModule } from './admissions/admissions.module';
import { StudentsModule } from './students/students.module';
import { WhatsappModule } from './whatsapp/whatsapp.module';
import { GradingModule } from './grading/grading.module';
import { ExamsModule } from './exams/exams.module';
import { MarksModule } from './marks/marks.module';
import { ResultsModule } from './results/results.module';
import { PdfModule } from './pdf/pdf.module';
import { QrModule } from './qr/qr.module';
import { CardsModule } from './cards/cards.module';
import { AttendanceModule } from './attendance/attendance.module';
import { ResultSendingModule } from './messages/results/result-sending.module';
import { DiaryModule } from './diary/diary.module';
import { NoticesModule } from './notices/notices.module';
import { ImportsModule } from './imports/imports.module';
import { HomeModule } from './home/home.module';
import { AttendanceReportsModule } from './attendance-reports/reports.module';

/**
 * Feature modules from later tasks are added to `imports` (the spec in app.module.spec.ts fails if a *.module.ts under src is
 * not listed here). Guard order matters: throttle first (cheap, protects the rest), then authentication, then roles, then whether the account is still active.
 */
@Module({
  imports: [
    ConfigModule,
    ThrottlerModule.forRootAsync({ inject: [APP_CONFIG], useFactory: (cfg: AppConfig) => throttlerOptions(cfg) }),
    CommonModule,
    TenancyModule,
    AuthModule,
    AuditModule,
    StaffModule,
    SchoolsModule,
    SettingsModule,
    AcademicModule,
    AdmissionsModule,
    StudentsModule,
    WhatsappModule,
    GradingModule,
    ExamsModule,
    MarksModule,
    ResultsModule,
    PdfModule,
    QrModule,
    CardsModule,
    AttendanceModule,
    AttendanceReportsModule,
    ResultSendingModule,
    DiaryModule,
    NoticesModule,
    ImportsModule,
    HomeModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_GUARD, useClass: ActiveStaffGuard },
    { provide: APP_PIPE, useFactory: createValidationPipe },
    { provide: APP_FILTER, useClass: ErrorEnvelopeFilter },
  ],
})
export class AppModule {}
