import { Module } from '@nestjs/common';
import { ExamsModule } from '../../exams/exams.module';
import { PdfModule } from '../../pdf/pdf.module';
import { ResultsModule } from '../../results/results.module';
import { StudentsModule } from '../../students/students.module';
import { WhatsappModule } from '../../whatsapp/whatsapp.module';
import { ResultSendingController } from './result-sending.controller';
import { ResultSendingService } from './result-sending.service';

@Module({ imports: [ExamsModule, ResultsModule, PdfModule, StudentsModule, WhatsappModule], controllers: [ResultSendingController], providers: [ResultSendingService] })
export class ResultSendingModule {}
