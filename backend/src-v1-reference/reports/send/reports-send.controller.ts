import { Body, Controller, Headers, HttpCode, Post, UsePipes } from '@nestjs/common';
import { CurrentUser, Roles } from '../../auth/decorators';
import type { AuthUser } from '../../auth/auth.types';
import { createValidationPipe } from '../../auth/validation';
import { ReportSendDto, ReportSendPreviewDto } from './reports-send.dto';
import { ReportsSendService } from './reports-send.service';

@Controller('reports/send')
@Roles('admin', 'teacher')
@UsePipes(createValidationPipe())
export class ReportsSendController {
  constructor(private readonly svc: ReportsSendService) {}

  @Post('preview') @HttpCode(200)
  preview(@CurrentUser() u: AuthUser, @Body() b: ReportSendPreviewDto) { return this.svc.preview(u, b); }

  /** Idempotency-Key is accepted for client convenience; duplicate protection is the per-recipient outbox key, not this header. */
  @Post() @HttpCode(202)
  send(@CurrentUser() u: AuthUser, @Body() b: ReportSendDto, @Headers('idempotency-key') _key?: string) { return this.svc.send(u, b); }
}
