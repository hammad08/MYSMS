import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, UsePipes } from '@nestjs/common';
import { CurrentUser, Roles } from '../auth/decorators';
import type { AuthUser } from '../auth/auth.types';
import { createValidationPipe } from '../auth/validation';
import { Audited } from '../audit/audited.decorator';
import { AttendanceService } from './attendance.service';
import { CloseDayDto, CorrectionDto, ManualAttendanceDto, ScanBatchDto, ScanDto, SectionDateQuery } from './attendance.dto';

/**
 * Gate accounts are limited to scan, scan/batch and today (see GATE_ALLOWLIST in auth/roles.guard.ts);
 * this controller also lists 'gate' in @Roles only on those three routes.
 */
@Controller('attendance')
@Roles('admin', 'teacher')
@UsePipes(createValidationPipe())
export class AttendanceController {
  constructor(private readonly svc: AttendanceService) {}

  @Post('scan') @HttpCode(200) @Roles('admin', 'gate')
  scan(@CurrentUser() u: AuthUser, @Body() b: ScanDto) { return this.svc.scan(u, b); }

  @Post('scan/batch') @HttpCode(200) @Roles('admin', 'gate')
  scanBatch(@CurrentUser() u: AuthUser, @Body() b: ScanBatchDto) { return this.svc.scanBatch(u, b); }

  @Get('today') @Roles('admin', 'teacher', 'gate')
  today(@CurrentUser() u: AuthUser, @Query() q: SectionDateQuery) { return this.svc.today(u, q.class, q.section); }

  @Put('manual') @Audited('attendance.manual', 'attendance')
  manual(@CurrentUser() u: AuthUser, @Body() b: ManualAttendanceDto) { return this.svc.manual(u, b); }

  @Get('unscanned')
  unscanned(@CurrentUser() u: AuthUser, @Query() q: SectionDateQuery) { return this.svc.unscanned(u, q.class, q.section, q.date); }

  @Post('close-day') @HttpCode(200) @Audited('attendance.close_day', 'attendance_day_closure')
  closeDay(@CurrentUser() u: AuthUser, @Body() b: CloseDayDto) { return this.svc.closeDay(u, b); }

  // Audit for corrections is written by the service (it needs before/after and the reason).
  @Patch(':id')
  correct(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: CorrectionDto) { return this.svc.correct(u, id, b); }
}
