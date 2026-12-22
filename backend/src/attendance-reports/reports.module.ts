import { Module } from '@nestjs/common';
import { StudentsModule } from '../students/students.module';
import { AttendanceReportsController } from './reports.controller';
import { AttendanceReportsService } from './reports.service';

@Module({ imports: [StudentsModule], controllers: [AttendanceReportsController], providers: [AttendanceReportsService] })
export class AttendanceReportsModule {}
