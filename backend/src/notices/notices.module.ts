import { Module } from '@nestjs/common';
import { PdfModule } from '../pdf/pdf.module';
import { StudentsModule } from '../students/students.module';
import { WhatsappModule } from '../whatsapp/whatsapp.module';
import { AudienceService } from './audience.service';
import { NoticeSendingService } from './notice-sending.service';
import { NoticesController } from './notices.controller';
import { NoticesService } from './notices.service';

@Module({ imports: [PdfModule, StudentsModule, WhatsappModule], controllers: [NoticesController], providers: [NoticesService, AudienceService, NoticeSendingService] })
export class NoticesModule {}
