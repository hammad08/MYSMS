import { Module } from '@nestjs/common';
import { GradingModule } from '../grading/grading.module';
import { ResultsModule } from '../results/results.module';
import { LruPdfCache, PDF_CACHE } from './reports-pdf.cache';
import { ReportsPdfController } from './reports-pdf.controller';
import { ReportsPdfService } from './reports-pdf.service';

@Module({
  imports: [ResultsModule, GradingModule],
  controllers: [ReportsPdfController],
  providers: [ReportsPdfService, { provide: PDF_CACHE, useFactory: () => new LruPdfCache(200) }],
  exports: [ReportsPdfService],
})
export class ReportsPdfModule {}
