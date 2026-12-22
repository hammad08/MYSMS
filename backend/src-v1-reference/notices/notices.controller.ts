import { Body, Controller, Get, Headers, HttpCode, Post, Query, UsePipes } from '@nestjs/common';
import { CurrentUser, Roles } from '../auth/decorators';
import type { AuthUser } from '../auth/auth.types';
import { createValidationPipe } from '../auth/validation';
import { NoticeCreateDto, NoticePreviewDto, NoticeSendDto, PageQuery } from './notices.dto';
import { NoticesService } from './notices.service';

@Controller('notices')
@Roles('admin', 'teacher')
@UsePipes(createValidationPipe())
export class NoticesController {
  constructor(private readonly svc: NoticesService) {}

  @Post() create(@CurrentUser() u: AuthUser, @Body() b: NoticeCreateDto) { return this.svc.create(u, b); }

  @Get() list(@CurrentUser() u: AuthUser, @Query() q: PageQuery) { return this.svc.list(u, q); }

  @Post('send/preview') @HttpCode(200)
  preview(@CurrentUser() u: AuthUser, @Body() b: NoticePreviewDto) { return this.svc.preview(u, b); }

  /** Idempotency-Key is accepted for client convenience; duplicate protection is the per-recipient key, not this header. */
  @Post('send') @HttpCode(202)
  send(@CurrentUser() u: AuthUser, @Body() b: NoticeSendDto, @Headers('idempotency-key') _key?: string) { return this.svc.send(u, b); }

  @Get('history') history(@CurrentUser() u: AuthUser, @Query() q: PageQuery) { return this.svc.history(u, q); }
}
