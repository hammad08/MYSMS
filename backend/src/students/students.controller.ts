import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { Roles } from '../auth/decorators';
import { GuardiansService } from './guardians.service';
import { GuardianReplaceDto, StudentCreateDto, StudentListQuery, StudentPatchDto } from './students.dto';
import { StudentsService } from './students.service';

/**
 * The id segment is limited to UUID shape so literal routes of other modules under /students (import-template, import/...)
 * are never swallowed by ":id", whatever order the modules are registered in.
 */
const ID = ':id([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})';

@Controller('students')
export class StudentsController {
  constructor(private readonly students: StudentsService, private readonly guardians: GuardiansService) {}

  @Roles('admin', 'teacher') @Get()
  list(@Query() q: StudentListQuery) { return this.students.list(q); }

  @Roles('admin') @Post()
  create(@Body() dto: StudentCreateDto) { return this.students.create(dto); }

  @Roles('admin', 'teacher') @Get(ID)
  get(@Param('id') id: string) { return this.students.get(id); }

  @Roles('admin') @Patch(ID)
  update(@Param('id') id: string, @Body() dto: StudentPatchDto) { return this.students.update(id, dto); }

  @Roles('admin') @Delete(ID) @HttpCode(204)
  async remove(@Param('id') id: string) { await this.students.remove(id); }

  /** Not in the first contract: undo a soft delete. */
  @Roles('admin') @Post(`${ID}/restore`)
  restore(@Param('id') id: string) { return this.students.restore(id); }

  @Roles('admin', 'teacher') @Get(`${ID}/guardians`)
  listGuardians(@Param('id') id: string) { return this.guardians.list(id); }

  @Roles('admin') @Put(`${ID}/guardians`)
  replaceGuardians(@Param('id') id: string, @Body() dto: GuardianReplaceDto) { return this.guardians.replace(id, dto); }

  @Roles('admin') @Get(`${ID}/family`)
  family(@Param('id') id: string) { return this.students.family(id); }
}
