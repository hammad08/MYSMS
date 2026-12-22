import { Module } from '@nestjs/common';
import { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { ResultsModule } from '../results/results.module';
import { WhatsappModule } from '../whatsapp/whatsapp.module';
import { PdfFilesService } from './pdf-files.service';
import { PdfPurgeService } from './pdf-purge.service';
import { PdfService } from './pdf.service';
import { ResultsPdfController } from './results-pdf.controller';
import { MemoryPdfStorage } from './storage/memory-storage';
import { PDF_STORAGE } from './storage/pdf-storage';
import { SupabasePdfStorage } from './storage/supabase-storage';

@Module({
  imports: [ResultsModule, WhatsappModule],
  controllers: [ResultsPdfController],
  providers: [
    { provide: PDF_STORAGE, inject: [APP_CONFIG], useFactory: (cfg: AppConfig) => (cfg.nodeEnv === 'test' ? new MemoryPdfStorage() : new SupabasePdfStorage(cfg.supabase.url, cfg.supabase.serviceKey, cfg.supabase.pdfBucket)) },
    PdfService, PdfFilesService, PdfPurgeService,
  ],
  exports: [PdfService, PdfFilesService, PDF_STORAGE],
})
export class PdfModule {}
