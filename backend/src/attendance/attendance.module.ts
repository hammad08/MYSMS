import { Module } from '@nestjs/common';
import { QrModule } from '../qr/qr.module';
import { AttendanceController } from './attendance.controller';
import { AttendanceService } from './attendance.service';

@Module({ imports: [QrModule], controllers: [AttendanceController], providers: [AttendanceService] })
export class AttendanceModule {}
