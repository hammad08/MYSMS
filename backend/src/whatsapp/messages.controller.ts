import { applyDecorators, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { Roles } from '../auth/decorators';
import { RequireCanSend, SendsNow } from '../staff/can-send.guard';
import { uuidParam } from '../staff/dto.helpers';
import { BatchListQuery, MessageListQuery } from './messages.dto';
import { MessagesService } from './messages.service';

const ForSenders = () => applyDecorators(Roles('admin', 'teacher'), RequireCanSend('results', 'diary', 'notices'));

/**
 * Send status and history, for admins. A teacher sees and retries only what an admin lets them send: results and diaries of
 * their own sections, and notices they wrote, for the children of their own sections (checked in the service). Literal `batches` routes are declared before the `:id` routes.
 */
@Controller('messages')
@Roles('admin')
export class MessagesController {
  constructor(private readonly messages: MessagesService) {}

  @ForSenders() @Get('batches') batches(@Query() q: BatchListQuery) { return this.messages.listBatches(q); }
  @ForSenders() @Get('batches/:id') batch(@Param('id', uuidParam()) id: string) { return this.messages.getBatch(id); }
  @ForSenders() @SendsNow() @Post('batches/:id/retry-failed') @HttpCode(200) retryFailed(@Param('id', uuidParam()) id: string) { return this.messages.retryFailed(id); }
  @Post('batches/:id/cancel') @HttpCode(200) cancelBatch(@Param('id', uuidParam()) id: string) { return this.messages.cancelBatch(id); }
  @ForSenders() @Get() list(@Query() q: MessageListQuery) { return this.messages.list(q); }
  @ForSenders() @SendsNow() @Post(':id/retry') @HttpCode(200) retry(@Param('id', uuidParam()) id: string) { return this.messages.retry(id); }
  @Post(':id/cancel') @HttpCode(200) cancel(@Param('id', uuidParam()) id: string) { return this.messages.cancel(id); }
}
