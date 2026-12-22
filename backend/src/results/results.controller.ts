import { Controller, Get, Param, Query } from '@nestjs/common';
import { Roles } from '../auth/decorators';
import { RequestContext } from '../tenancy/request-context';
import { uuidParam } from '../staff/dto.helpers';
import { TermQuery } from './results.dto';
import { ResultsService } from './results.service';

/** JSON results for admin and teacher (teachers: assigned sections only, checked in the service). The PDF routes belong to the PDF task. */
@Controller('results')
export class ResultsController {
  constructor(private readonly s: ResultsService, private readonly ctx: RequestContext) {}

  @Roles('admin', 'teacher') @Get('student/:id') student(@Param('id', uuidParam()) id: string, @Query() q: TermQuery) { return this.s.student(id, q.term, this.ctx.auth!.schoolId!); }
  @Roles('admin', 'teacher') @Get('section/:id') section(@Param('id', uuidParam()) id: string, @Query() q: TermQuery) { return this.s.section(id, q.term, this.ctx.auth!.schoolId!); }
}
