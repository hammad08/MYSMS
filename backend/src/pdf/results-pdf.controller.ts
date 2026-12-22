import { Controller, Get, Header, Param, Query, StreamableFile } from '@nestjs/common';
import { IsIn, IsOptional } from 'class-validator';
import { Roles } from '../auth/decorators';
import { TermQuery } from '../results/results.dto';
import { uuidParam } from '../staff/dto.helpers';
import { RequestContext } from '../tenancy/request-context';
import { TenantTx } from '../tenancy/tenant-tx';
import type { PdfLang } from './labels';
import { PdfService } from './pdf.service';

export class PdfQuery extends TermQuery {
  @IsOptional() @IsIn(['en', 'ur']) lang?: PdfLang;
}

/** File names are plain ASCII so every phone and browser saves them. */
const fileName = (...parts: (string | number)[]) => `${parts.join('-').normalize('NFKD').replace(/[^A-Za-z0-9-]+/g, '-').replace(/-{2,}/g, '-').replace(/^-|-$/g, '')}.pdf`;
const pdf = (data: Buffer, name: string) => new StreamableFile(data, { type: 'application/pdf', disposition: `attachment; filename="${name}"`, length: data.length });

/** Results on paper, admin only. Made on request and not stored. */
@Controller('results')
export class ResultsPdfController {
  constructor(private readonly tx: TenantTx, private readonly pdfs: PdfService, private readonly ctx: RequestContext) {}

  @Roles('admin') @Get('student/:id/pdf') @Header('Cache-Control', 'no-store')
  async student(@Param('id', uuidParam()) id: string, @Query() q: PdfQuery): Promise<StreamableFile> {
    const d = await this.tx.run((db) => this.pdfs.loadReportCard(db, id, q.term, { schoolId: this.ctx.auth!.schoolId!, lang: q.lang }));
    return pdf(await this.pdfs.reportCard(d), fileName('report-card', d.result.student.admission_no, 'term', q.term));
  }

  @Roles('admin') @Get('section/:id/pdf') @Header('Cache-Control', 'no-store')
  async section(@Param('id', uuidParam()) id: string, @Query() q: PdfQuery): Promise<StreamableFile> {
    const d = await this.tx.run((db) => this.pdfs.loadClassSheet(db, id, q.term, { schoolId: this.ctx.auth!.schoolId!, lang: q.lang }));
    return pdf(await this.pdfs.classSheet(d), fileName('class-sheet', d.className, d.sectionName, 'term', q.term));
  }
}
