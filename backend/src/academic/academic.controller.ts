import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { Roles } from '../auth/decorators';
import { PaginationQuery } from '../common/http/pagination';
import { uuidParam } from '../staff/dto.helpers';
import { AcademicService } from './academic.service';
import * as D from './academic.dto';

const id = () => Param('id', uuidParam());

/** Reads: admin and teacher (scoped in the service). Writes: admin only. */
@Controller()
export class AcademicController {
  constructor(private readonly s: AcademicService) {}

  @Roles('admin', 'teacher') @Get('sessions') listSessions(@Query() q: PaginationQuery) { return this.s.listSessions(q); }
  @Roles('admin') @Post('sessions') createSession(@Body() b: D.SessionWriteDto) { return this.s.createSession(b); }
  @Roles('admin', 'teacher') @Get('sessions/:id') getSession(@id() i: string) { return this.s.getSession(i); }
  @Roles('admin') @Patch('sessions/:id') updateSession(@id() i: string, @Body() b: D.SessionPatchDto) { return this.s.updateSession(i, b); }
  @Roles('admin') @Delete('sessions/:id') @HttpCode(204) async deleteSession(@id() i: string) { await this.s.deleteSession(i); }

  @Roles('admin', 'teacher') @Get('classes') listClasses(@Query() q: D.ClassListQuery) { return this.s.listClasses(q); }
  @Roles('admin') @Post('classes') createClass(@Body() b: D.ClassWriteDto) { return this.s.createClass(b); }
  @Roles('admin', 'teacher') @Get('classes/:id') getClass(@id() i: string) { return this.s.getClass(i); }
  @Roles('admin') @Patch('classes/:id') updateClass(@id() i: string, @Body() b: D.ClassPatchDto) { return this.s.updateClass(i, b); }
  @Roles('admin') @Delete('classes/:id') @HttpCode(204) async deleteClass(@id() i: string) { await this.s.deleteClass(i); }

  @Roles('admin', 'teacher') @Get('sections') listSections(@Query() q: D.SectionListQuery) { return this.s.listSections(q); }
  @Roles('admin') @Post('sections') createSection(@Body() b: D.SectionWriteDto) { return this.s.createSection(b); }
  @Roles('admin', 'teacher') @Get('sections/:id') getSection(@id() i: string) { return this.s.getSection(i); }
  @Roles('admin') @Patch('sections/:id') updateSection(@id() i: string, @Body() b: D.SectionPatchDto) { return this.s.updateSection(i, b); }
  @Roles('admin') @Delete('sections/:id') @HttpCode(204) async deleteSection(@id() i: string) { await this.s.deleteSection(i); }

  @Roles('admin', 'teacher') @Get('subjects') listSubjects(@Query() q: PaginationQuery) { return this.s.listSubjects(q); }
  @Roles('admin') @Post('subjects') createSubject(@Body() b: D.SubjectWriteDto) { return this.s.createSubject(b); }
  @Roles('admin', 'teacher') @Get('subjects/:id') getSubject(@id() i: string) { return this.s.getSubject(i); }
  @Roles('admin') @Patch('subjects/:id') updateSubject(@id() i: string, @Body() b: D.SubjectPatchDto) { return this.s.updateSubject(i, b); }
  @Roles('admin') @Delete('subjects/:id') @HttpCode(204) async deleteSubject(@id() i: string) { await this.s.deleteSubject(i); }

  @Roles('admin', 'teacher') @Get('class-subjects') listCs(@Query() q: D.ClassSubjectListQuery) { return this.s.listClassSubjects(q); }
  @Roles('admin') @Post('class-subjects') createCs(@Body() b: D.ClassSubjectWriteDto) { return this.s.createClassSubject(b); }
  @Roles('admin', 'teacher') @Get('class-subjects/:id') getCs(@id() i: string) { return this.s.getClassSubject(i); }
  @Roles('admin') @Patch('class-subjects/:id') updateCs(@id() i: string, @Body() b: D.ClassSubjectPatchDto) { return this.s.updateClassSubject(i, b); }
  @Roles('admin') @Delete('class-subjects/:id') @HttpCode(204) async deleteCs(@id() i: string) { await this.s.deleteClassSubject(i); }
}
