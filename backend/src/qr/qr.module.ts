import { Module } from '@nestjs/common';
import { StudentsModule } from '../students/students.module';
import { QrController } from './qr.controller';
import { QrService } from './qr.service';

@Module({ imports: [StudentsModule], controllers: [QrController], providers: [QrService], exports: [QrService] })
export class QrModule {}
