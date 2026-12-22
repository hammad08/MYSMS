import { Module } from '@nestjs/common';
import { AttendanceReportsController } from './attendance-reports.controller';
import { AttendanceReportsService } from './attendance-reports.service';

/** Register in AppModule imports. PrismaService and TeacherScopeService come from the global auth module. */
@Module({ controllers: [AttendanceReportsController], providers: [AttendanceReportsService] })
export class AttendanceReportsModule {}
