import { Module } from '@nestjs/common';
import { PdfModule } from '../pdf/pdf.module';
import { StudentsModule } from '../students/students.module';
import { WhatsappModule } from '../whatsapp/whatsapp.module';
import { DiarySendingService } from './diary-sending.service';
import { DiaryController } from './diary.controller';
import { DiaryService } from './diary.service';

@Module({ imports: [PdfModule, StudentsModule, WhatsappModule], controllers: [DiaryController], providers: [DiaryService, DiarySendingService] })
export class DiaryModule {}
