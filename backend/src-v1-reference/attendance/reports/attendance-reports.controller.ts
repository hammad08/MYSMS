import { Controller, Get, Param, ParseUUIDPipe, Query, Res, UsePipes } from '@nestjs/common';
import { CurrentUser, Roles } from '../../auth/decorators';
import type { AuthUser } from '../../auth/auth.types';
import { createValidationPipe } from '../../auth/validation';
import { AttendanceReportsService, CsvResult } from './attendance-reports.service';
import { DailyReportQuery, MonthlyReportQuery, StudentReportQuery } from './attendance-reports.dto';

/** Admin and teacher only; the gate role is rejected by @Roles and by the gate allowlist in RolesGuard. */
@Controller('attendance/reports')
@Roles('admin', 'teacher')
@UsePipes(createValidationPipe())
export class AttendanceReportsController {
  constructor(private readonly svc: AttendanceReportsService) {}

  private send(res: { setHeader(k: string, v: string): unknown }, out: CsvResult): string {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${out.filename}"`);
    return out.csv;
  }

  @Get('daily')
  async daily(@CurrentUser() u: AuthUser, @Query() q: DailyReportQuery, @Res({ passthrough: true }) res: any) {
    const rep = await this.svc.daily(u, q);
    return q.format === 'csv' ? this.send(res, this.svc.dailyCsv(rep)) : rep;
  }

  @Get('monthly')
  async monthly(@CurrentUser() u: AuthUser, @Query() q: MonthlyReportQuery, @Res({ passthrough: true }) res: any) {
    const rep = await this.svc.monthly(u, q);
    return q.format === 'csv' ? this.send(res, this.svc.monthlyCsv(rep)) : rep;
  }

  @Get('student/:id')
  async student(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query() q: StudentReportQuery, @Res({ passthrough: true }) res: any) {
    const rep = await this.svc.student(u, id, q);
    return q.format === 'csv' ? this.send(res, this.svc.studentCsv(rep)) : rep;
  }
}
