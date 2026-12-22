import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UsePipes } from '@nestjs/common';
import { CurrentUser, Roles } from '../auth/decorators';
import type { AuthUser } from '../auth/auth.types';
import { createValidationPipe } from '../auth/validation';
import { DiaryService } from './diary.service';
import { DiaryCreateDto, DiaryListQuery, DiaryPublishDto, DiaryUpdateDto } from './diary.dto';

/** Audit rows are written by the service (they need before/after text), so no @Audited here. */
@Controller('diary')
@Roles('admin', 'teacher')
@UsePipes(createValidationPipe())
export class DiaryController {
  constructor(private readonly svc: DiaryService) {}

  @Get()
  list(@CurrentUser() u: AuthUser, @Query() q: DiaryListQuery) { return this.svc.list(u, q); }

  @Post()
  create(@CurrentUser() u: AuthUser, @Body() b: DiaryCreateDto) { return this.svc.create(u, b); }

  @Post('publish') @HttpCode(200)
  publish(@CurrentUser() u: AuthUser, @Body() b: DiaryPublishDto) { return this.svc.publish(u, b); }

  @Patch(':id')
  update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: DiaryUpdateDto) { return this.svc.update(u, id, b); }

  @Delete(':id') @HttpCode(204)
  async archive(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string): Promise<void> { await this.svc.archive(u, id); }
}
