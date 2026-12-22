import { Body, Controller, Get, Put, Query, UsePipes } from '@nestjs/common';
import { SettingsService } from './settings.service';
import { AttendanceSettingsDto, SettingsQuery } from './settings.dto';
import { Roles } from '../auth/decorators';
import { createValidationPipe } from '../auth/validation';
import { Audited } from '../audit/audited.decorator';

@Controller('attendance/settings')
@Roles('admin', 'teacher')
@UsePipes(createValidationPipe())
export class SettingsController {
  constructor(private readonly svc: SettingsService) {}

  @Get() get(@Query() q: SettingsQuery) { return this.svc.getAttendance(q.session); }

  @Put() @Roles('admin') @Audited('attendance_settings.update', 'attendance_settings')
  put(@Body() b: AttendanceSettingsDto) { return this.svc.putAttendance(b); }
}
