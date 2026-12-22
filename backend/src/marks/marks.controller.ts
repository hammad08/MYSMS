import { Body, Controller, Get, Patch, Put, Query } from '@nestjs/common';
import { Roles } from '../auth/decorators';
import { MarkAutosaveDto, MarksBulkDto, MarksQuery } from './marks.dto';
import { MarksService } from './marks.service';

/** Admin and teacher; teachers are limited to their assigned sections and subjects inside the service (TeacherScopeService). */
@Controller('exams/marks')
export class MarksController {
  constructor(private readonly s: MarksService) {}

  @Roles('admin', 'teacher') @Get() sheet(@Query() q: MarksQuery) { return this.s.sheet(q.sectionId, q.term, q.subjectId); }
  @Roles('admin', 'teacher') @Put() bulk(@Body() b: MarksBulkDto) { return this.s.saveBulk(b); }
  @Roles('admin', 'teacher') @Patch() cell(@Body() b: MarkAutosaveDto) { return this.s.saveCell(b); }
}
