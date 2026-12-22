import { Body, Controller, Headers, HttpCode, Post, UsePipes } from '@nestjs/common';
import { CurrentUser, Roles } from '../../auth/decorators';
import type { AuthUser } from '../../auth/auth.types';
import { createValidationPipe } from '../../auth/validation';
import { DiarySendDto, DiarySendPreviewDto } from './diary-send.dto';
import { DiarySendService } from './diary-send.service';

@Controller('diary/send')
@Roles('admin', 'teacher')
@UsePipes(createValidationPipe())
export class DiarySendController {
  constructor(private readonly svc: DiarySendService) {}

  @Post('preview') @HttpCode(200)
  preview(@CurrentUser() u: AuthUser, @Body() b: DiarySendPreviewDto) { return this.svc.preview(u, b); }

  /** Idempotency-Key is accepted for client convenience; duplicate protection is the per-recipient outbox key. */
  @Post() @HttpCode(202)
  send(@CurrentUser() u: AuthUser, @Body() b: DiarySendDto, @Headers('idempotency-key') _key?: string) { return this.svc.send(u, b); }
}
