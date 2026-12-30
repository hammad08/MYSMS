import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { Roles } from '../auth/decorators';
import { RequireCanSend, SendsNow } from '../staff/can-send.guard';
import { uuidParam } from '../staff/dto.helpers';
import { NoticeSendingService } from './notice-sending.service';
import { NoticeHistoryQuery, NoticeListQuery, NoticePatchDto, NoticePreviewDto, NoticeSendDto, NoticeWriteDto } from './notices.dto';
import { NoticesService } from './notices.service';

@Roles('admin', 'teacher')
@Controller('notices')
export class NoticesController {
  constructor(private readonly s: NoticesService, private readonly sending: NoticeSendingService) {}

  @Get() list(@Query() q: NoticeListQuery) { return this.s.list(q); }
  @Post() create(@Body() b: NoticeWriteDto) { return this.s.create(b); }
  @Roles('admin') @Get('history') history(@Query() q: NoticeHistoryQuery) { return this.s.history(q); }
  @Get(':id') get(@Param('id', uuidParam()) id: string) { return this.s.get(id); }
  @Patch(':id') update(@Param('id', uuidParam()) id: string, @Body() b: NoticePatchDto) { return this.s.update(id, b); }
  @RequireCanSend('notices') @Post(':id/preview') @HttpCode(200) preview(@Param('id', uuidParam()) id: string, @Body() b: NoticePreviewDto) { return this.sending.preview(id, b); }
  @RequireCanSend('notices') @SendsNow() @Post(':id/send') @HttpCode(202) send(@Param('id', uuidParam()) id: string, @Body() b: NoticeSendDto) { return this.sending.send(id, b); }
}
