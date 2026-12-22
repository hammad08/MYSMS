import { Body, Controller, Get, Header, HttpCode, Param, ParseUUIDPipe, Post, Query, Res, UsePipes } from '@nestjs/common';
import type { Response } from 'express';
import { CurrentUser, Roles } from '../auth/decorators';
import type { AuthUser } from '../auth/auth.types';
import { createValidationPipe } from '../auth/validation';
import { CardIssueDto, CardPdfQuery, CardRevokeDto, CardSheetDto } from './cards.dto';
import { CardsService } from './cards.service';

/** Admin only. Audit rows are written by the service (they must never contain the QR text). */
@Controller()
@Roles('admin')
@UsePipes(createValidationPipe())
export class CardsController {
  constructor(private readonly svc: CardsService) {}

  @Post('students/:id/card')
  @Header('Cache-Control', 'no-store')
  issue(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: CardIssueDto) { return this.svc.issue(u, id, b.reason); }

  @Post('cards/sheet') @HttpCode(200)
  async sheet(@CurrentUser() u: AuthUser, @Body() b: CardSheetDto, @Res() res: Response) {
    this.send(res, await this.svc.sheet(u, b), 'card-sheet.pdf');
  }

  @Post('cards/:id/revoke') @HttpCode(200)
  revoke(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: CardRevokeDto) { return this.svc.revoke(u, id, b.reason); }

  @Get('students/:id/card.pdf')
  async pdf(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query() q: CardPdfQuery, @Res() res: Response) {
    this.send(res, await this.svc.cardPdf(u, id, q.reissue === true, q.reason), 'student-card.pdf');
  }

  private send(res: Response, pdf: Buffer, name: string) {
    res.status(200).set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store', 'Content-Length': String(pdf.length) }).end(pdf);
  }
}
