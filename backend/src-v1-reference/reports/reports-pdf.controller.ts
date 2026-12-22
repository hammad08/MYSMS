import { Controller, Get, Ip, Param, Query, Res, UsePipes } from '@nestjs/common';
import type { Response } from 'express';
import { CurrentUser, Roles } from '../auth/decorators';
import type { AuthUser } from '../auth/auth.types';
import { createValidationPipe } from '../auth/validation';
import { ClassResultQuery, StudentResultQuery } from '../results/results.dto';
import { PdfResult, ReportsPdfService } from './reports-pdf.service';

/** Admin and teacher; the teacher's section scope is enforced inside ResultsService (403). */
@Controller()
@Roles('admin', 'teacher')
@UsePipes(createValidationPipe())
export class ReportsPdfController {
  constructor(private readonly svc: ReportsPdfService) {}

  @Get('results/student/:id/pdf')
  async student(@CurrentUser() u: AuthUser, @Param('id') id: string, @Query() q: StudentResultQuery, @Ip() ip: string, @Res() res: Response) {
    this.send(res, await this.svc.studentPdf(u, id, q.term, { ip }));
  }

  @Get('results/class/pdf')
  async klass(@CurrentUser() u: AuthUser, @Query() q: ClassResultQuery, @Ip() ip: string, @Res() res: Response) {
    this.send(res, await this.svc.classPdf(u, q, { ip }));
  }

  private send(res: Response, r: PdfResult) {
    res.status(200).set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${r.filename}"`, 'Cache-Control': 'private, no-store', 'Content-Length': String(r.pdf.length) }).end(r.pdf);
  }
}
