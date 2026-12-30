import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { Roles } from '../auth/decorators';
import { RequireCanSend, SendsNow } from '../staff/can-send.guard';
import { uuidParam } from '../staff/dto.helpers';
import { DiarySendingService } from './diary-sending.service';
import { DiaryCreateDto, DiaryListQuery, DiaryPatchDto, DiarySendDto } from './diary.dto';
import { DiaryService } from './diary.service';

@Roles('admin', 'teacher')
@Controller('diary')
export class DiaryController {
  constructor(private readonly s: DiaryService, private readonly sending: DiarySendingService) {}

  @Get() list(@Query() q: DiaryListQuery) { return this.s.list(q); }
  @Post() create(@Body() b: DiaryCreateDto) { return this.s.create(b); }
  @Get(':id') get(@Param('id', uuidParam()) id: string) { return this.s.get(id); }
  @Patch(':id') update(@Param('id', uuidParam()) id: string, @Body() b: DiaryPatchDto) { return this.s.update(id, b); }
  @Delete(':id') @HttpCode(204) remove(@Param('id', uuidParam()) id: string) { return this.s.remove(id); }
  @Get(':id/versions') versions(@Param('id', uuidParam()) id: string) { return this.s.versions(id); }
  @RequireCanSend('diary') @SendsNow() @Post(':id/send') @HttpCode(202) send(@Param('id', uuidParam()) id: string, @Body() b: DiarySendDto) { return this.sending.send(id, b); }
}
