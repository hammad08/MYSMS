import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UsePipes } from '@nestjs/common';
import { IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { CurrentUser, Roles } from '../../auth/decorators';
import { AuthUser } from '../../auth/auth.types';
import { createValidationPipe } from '../../auth/validation';
import { OutboxService } from './outbox.service';
import { STATUSES } from './outbox.types';

export class MessagesQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page: number = 1;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) page_size: number = 50;
  @IsOptional() @IsIn(STATUSES) status?: string;
}

@Controller('batches')
@Roles('admin', 'teacher')
@UsePipes(createValidationPipe())
export class BatchesController {
  constructor(private readonly svc: OutboxService) {}

  @Get(':id') get(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) { return this.svc.getBatch(id, u); }

  @Get(':id/messages')
  messages(@Param('id', ParseUUIDPipe) id: string, @Query() q: MessagesQuery, @CurrentUser() u: AuthUser) { return this.svc.listMessages(id, u, q); }

  @Post(':id/retry') @HttpCode(202)
  retry(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) { return this.svc.retryBatch(id, u); }
}

@Controller('messages')
@Roles('admin', 'teacher')
@UsePipes(createValidationPipe())
export class MessagesController {
  constructor(private readonly svc: OutboxService) {}

  @Post(':id/retry') @HttpCode(202)
  retry(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) { return this.svc.retryMessage(id, u); }
}
