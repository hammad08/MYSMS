import { Controller, Get, Param, Query, UsePipes } from '@nestjs/common';
import { ResultsService } from './results.service';
import { ClassResultQuery, StudentResultQuery } from './results.dto';
import { CurrentUser, Roles } from '../auth/decorators';
import type { AuthUser } from '../auth/auth.types';
import { createValidationPipe } from '../auth/validation';

@Controller()
@Roles('admin', 'teacher')
@UsePipes(createValidationPipe())
export class ResultsController {
  constructor(private readonly svc: ResultsService) {}

  @Get('results/student/:id')
  student(@Param('id') id: string, @Query() q: StudentResultQuery, @CurrentUser() user: AuthUser) { return this.svc.studentResult(id, q.term, user); }

  @Get('results/class')
  klass(@Query() q: ClassResultQuery, @CurrentUser() user: AuthUser) { return this.svc.classResult(q, user); }
}
