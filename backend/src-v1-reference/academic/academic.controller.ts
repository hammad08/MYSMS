import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, UsePipes } from '@nestjs/common';
import { AcademicService } from './academic.service';
import { ClassCreateDto, ClassSubjectsQuery, ClassSubjectsUpdateDto, PageQuery, SectionCreateDto, SessionCreateDto, SubjectCreateDto } from './academic.dto';
import { Roles } from '../auth/decorators';
import { createValidationPipe } from '../auth/validation';
import { Audited } from '../audit/audited.decorator';

/** Reads: admin + teacher. Writes: admin only (method-level @Roles overrides the class default). */
@Controller()
@Roles('admin', 'teacher')
@UsePipes(createValidationPipe())
export class AcademicController {
  constructor(private readonly svc: AcademicService) {}

  @Get('sessions') listSessions(@Query() q: PageQuery) { return this.svc.listSessions(q); }

  @Post('sessions') @Roles('admin') @Audited('session.create', 'academic_session')
  createSession(@Body() b: SessionCreateDto) { return this.svc.createSession(b); }

  @Post('sessions/:id/set-current') @HttpCode(200) @Roles('admin') @Audited('session.set_current', 'academic_session')
  setCurrent(@Param('id', ParseUUIDPipe) id: string) { return this.svc.setCurrent(id); }

  @Get('classes') listClasses(@Query() q: PageQuery) { return this.svc.listClasses(q); }

  @Post('classes') @Roles('admin') @Audited('class.create', 'class')
  createClass(@Body() b: ClassCreateDto) { return this.svc.createClass(b); }

  @Get('classes/:id/sections')
  listSections(@Param('id', ParseUUIDPipe) id: string, @Query() q: PageQuery) { return this.svc.listSections(id, q); }

  @Post('classes/:id/sections') @Roles('admin') @Audited('section.create', 'section')
  createSection(@Param('id', ParseUUIDPipe) id: string, @Body() b: SectionCreateDto) { return this.svc.createSection(id, b); }

  @Get('subjects') listSubjects(@Query() q: PageQuery) { return this.svc.listSubjects(q); }

  @Post('subjects') @Roles('admin') @Audited('subject.create', 'subject')
  createSubject(@Body() b: SubjectCreateDto) { return this.svc.createSubject(b); }

  @Put('classes/:id/subjects') @Roles('admin') @Audited('class_subjects.set', 'class_subjects')
  setClassSubjects(@Param('id', ParseUUIDPipe) id: string, @Query() q: ClassSubjectsQuery, @Body() b: ClassSubjectsUpdateDto) {
    return this.svc.setClassSubjects(id, q.session, b.subject_ids);
  }
}
