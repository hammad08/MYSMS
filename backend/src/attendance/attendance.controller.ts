import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { Roles } from '../auth/decorators';
import { uuidParam } from '../staff/dto.helpers';
import { ConfirmDto, ConflictQuery, CorrectDto, DayQuery, ManualDto, ScanDto, StatusQuery, SyncDto } from './attendance.dto';
import { AttendanceService } from './attendance.service';

@Controller('attendance')
export class AttendanceController {
  constructor(private readonly s: AttendanceService) {}

  @Roles('admin', 'teacher', 'gate') @Post('scan') @HttpCode(200) scan(@Body() b: ScanDto) { return this.s.scan(b); }
  @Roles('admin', 'teacher', 'gate') @Post('sync') @HttpCode(200) sync(@Body() b: SyncDto) { return this.s.sync(b); }
  @Roles('admin', 'teacher') @Post('manual') @HttpCode(200) manual(@Body() b: ManualDto) { return this.s.manual(b); }
  @Roles('admin', 'teacher') @Get('status') status(@Query() q: StatusQuery) { return this.s.dayStatus(q.date); }
  @Roles('admin', 'teacher') @Get('review') review(@Query() q: DayQuery) { return this.s.review(q.sectionId, q.date); }
  @Roles('admin', 'teacher') @Post('review/confirm') @HttpCode(200) confirm(@Body() b: ConfirmDto) { return this.s.confirm(b); }
  @Roles('admin', 'teacher') @Get('conflicts') conflicts(@Query() q: ConflictQuery) { return this.s.conflicts(q); }
  @Roles('admin', 'teacher') @Patch(':id') correct(@Param('id', uuidParam()) id: string, @Body() b: CorrectDto) { return this.s.correct(id, b); }
}
