import { Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { Roles } from '../auth/decorators';
import { uuidParam } from '../staff/dto.helpers';
import { BatchListQuery, MessageListQuery } from './messages.dto';
import { MessagesService } from './messages.service';

/** Send status and history. Literal `batches` routes are declared before the `:id` routes. */
@Controller('messages')
@Roles('admin')
export class MessagesController {
  constructor(private readonly messages: MessagesService) {}

  @Get('batches') batches(@Query() q: BatchListQuery) { return this.messages.listBatches(q); }
  @Get('batches/:id') batch(@Param('id', uuidParam()) id: string) { return this.messages.getBatch(id); }
  @Post('batches/:id/retry-failed') @HttpCode(200) retryFailed(@Param('id', uuidParam()) id: string) { return this.messages.retryFailed(id); }
  @Post('batches/:id/cancel') @HttpCode(200) cancelBatch(@Param('id', uuidParam()) id: string) { return this.messages.cancelBatch(id); }
  @Get() list(@Query() q: MessageListQuery) { return this.messages.list(q); }
  @Post(':id/retry') @HttpCode(200) retry(@Param('id', uuidParam()) id: string) { return this.messages.retry(id); }
  @Post(':id/cancel') @HttpCode(200) cancel(@Param('id', uuidParam()) id: string) { return this.messages.cancel(id); }
}
