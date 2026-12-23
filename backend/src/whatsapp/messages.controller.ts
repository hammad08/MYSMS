import { applyDecorators, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { Roles } from '../auth/decorators';
import { RequireCanSend } from '../staff/can-send.guard';
import { uuidParam } from '../staff/dto.helpers';
import { BatchListQuery, MessageListQuery } from './messages.dto';
import { MessagesService } from './messages.service';

const ForResultSenders = () => applyDecorators(Roles('admin', 'teacher'), RequireCanSend('results'));

/**
 * Send status and history, for admins. A teacher who may send results also sees and retries the results of their own sections
 * (checked in the service), nothing else. Literal `batches` routes are declared before the `:id` routes.
 */
@Controller('messages')
@Roles('admin')
export class MessagesController {
  constructor(private readonly messages: MessagesService) {}

  @Get('batches') batches(@Query() q: BatchListQuery) { return this.messages.listBatches(q); }
  @ForResultSenders() @Get('batches/:id') batch(@Param('id', uuidParam()) id: string) { return this.messages.getBatch(id); }
  @ForResultSenders() @Post('batches/:id/retry-failed') @HttpCode(200) retryFailed(@Param('id', uuidParam()) id: string) { return this.messages.retryFailed(id); }
  @Post('batches/:id/cancel') @HttpCode(200) cancelBatch(@Param('id', uuidParam()) id: string) { return this.messages.cancelBatch(id); }
  @ForResultSenders() @Get() list(@Query() q: MessageListQuery) { return this.messages.list(q); }
  @ForResultSenders() @Post(':id/retry') @HttpCode(200) retry(@Param('id', uuidParam()) id: string) { return this.messages.retry(id); }
  @Post(':id/cancel') @HttpCode(200) cancel(@Param('id', uuidParam()) id: string) { return this.messages.cancel(id); }
}
