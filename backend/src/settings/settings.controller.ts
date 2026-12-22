import { Body, Controller, Get, Patch, Put } from '@nestjs/common';
import { Roles } from '../auth/decorators';
import { AdmissionNumberingDto, AttendanceSettingsDto, SchoolSettingsUpdateDto } from './settings.dto';
import { SettingsService } from './settings.service';

@Controller('settings')
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Roles('admin', 'teacher') @Get('school') getSchool() { return this.settings.getSchool(); }
  @Roles('admin') @Patch('school') updateSchool(@Body() dto: SchoolSettingsUpdateDto) { return this.settings.updateSchool(dto); }

  @Roles('admin', 'teacher') @Get('admission-numbering') getNumbering() { return this.settings.getAdmissionNumbering(); }
  @Roles('admin') @Put('admission-numbering') putNumbering(@Body() dto: AdmissionNumberingDto) { return this.settings.putAdmissionNumbering(dto); }
  // GET admission-numbering/preview is served by the student task (it owns the counter): see src/admissions.

  @Roles('admin', 'teacher') @Get('attendance') getAttendance() { return this.settings.getAttendance(); }
  @Roles('admin') @Put('attendance') putAttendance(@Body() dto: AttendanceSettingsDto) { return this.settings.putAttendance(dto); }
}
