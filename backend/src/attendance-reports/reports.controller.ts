import { Controller, Get, Param, Query, StreamableFile } from '@nestjs/common';
import { DayQuery, MonthQuery, RangeQuery } from '../attendance/attendance.dto';
import { Roles } from '../auth/decorators';
import { uuidParam } from '../staff/dto.helpers';
import { AttendanceReportsService } from './reports.service';

const csv = (text: string, name: string) => new StreamableFile(Buffer.from(text), { type: 'text/csv; charset=utf-8', disposition: `attachment; filename="${name}.csv"` });

@Roles('admin', 'teacher')
@Controller('attendance')
export class AttendanceReportsController {
  constructor(private readonly s: AttendanceReportsService) {}

  @Get('daily') daily(@Query() q: DayQuery) { return this.s.daily(q.sectionId, q.date); }
  @Get('daily.csv') async dailyCsv(@Query() q: DayQuery) { return csv(await this.s.dailyCsv(q.sectionId, q.date), `attendance-${q.date}`); }
  @Get('monthly') monthly(@Query() q: MonthQuery) { return this.s.monthly(q.sectionId, q.month); }
  @Get('monthly.csv') async monthlyCsv(@Query() q: MonthQuery) { return csv(await this.s.monthlyCsv(q.sectionId, q.month), `attendance-${q.month}`); }
  // Before student/:id, which would otherwise take "<id>.csv" as the id.
  @Get('student/:id.csv') async studentCsv(@Param('id', uuidParam()) id: string, @Query() q: RangeQuery) { return csv(await this.s.studentCsv(id, q), 'attendance-student'); }
  @Get('student/:id') student(@Param('id', uuidParam()) id: string, @Query() q: RangeQuery) { return this.s.student(id, q); }
}
