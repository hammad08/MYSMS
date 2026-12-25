import { Module } from '@nestjs/common';
import { AdmissionsModule } from '../admissions/admissions.module';
import { StudentsModule } from '../students/students.module';
import { QrController } from './qr.controller';
import { QrService } from './qr.service';

@Module({ imports: [AdmissionsModule, StudentsModule], controllers: [QrController], providers: [QrService], exports: [QrService] })
export class QrModule {}
