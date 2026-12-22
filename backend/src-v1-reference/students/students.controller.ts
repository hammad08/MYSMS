import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UploadedFile, UseInterceptors, UsePipes } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { CurrentUser, Roles } from '../auth/decorators';
import type { AuthUser } from '../auth/auth.types';
import { createValidationPipe } from '../auth/validation';
import { Audited } from '../audit/audited.decorator';
import { MAX_CSV_BYTES, MAX_PHOTO_BYTES, StudentsService, UploadedFileLike } from './students.service';
import { EnrollmentCreateDto, GuardianCreateDto, GuardianUpdateDto, StudentCreateDto, StudentListQuery, StudentUpdateDto } from './students.dto';
import { auditSafe } from './phone';

// Multer admits one byte more than the limit so the service can answer with a 422 field error instead of a bare 413.
const photoUpload = FileInterceptor('file', { limits: { fileSize: MAX_PHOTO_BYTES + 1, files: 1 } });
const csvUpload = FileInterceptor('file', { limits: { fileSize: MAX_CSV_BYTES + 1, files: 1 } });

/** Reads: admin + teacher (teachers scoped to assigned sections). Writes: admin only. */
@Controller('students')
@Roles('admin', 'teacher')
@UsePipes(createValidationPipe())
export class StudentsController {
  constructor(private readonly svc: StudentsService) {}

  @Get() list(@CurrentUser() u: AuthUser, @Query() q: StudentListQuery) { return this.svc.list(u, q); }

  @Post() @Roles('admin') @Audited('student.create', 'student')
  async create(@Body() b: StudentCreateDto) { return auditSafe(await this.svc.create(b)); }

  // Declared before ':id' routes so "import" is never read as an id.
  @Post('import') @HttpCode(200) @Roles('admin') @Audited('student.import', 'student') @UseInterceptors(csvUpload)
  importCsv(@UploadedFile() file: UploadedFileLike | undefined, @Body() body: { dry_run?: string | boolean }) {
    return this.svc.importCsv(file, body?.dry_run === true || body?.dry_run === 'true');
  }

  @Get(':id') get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.get(u, id); }

  @Patch(':id') @Roles('admin') @Audited('student.update', 'student')
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() b: StudentUpdateDto) { return auditSafe(await this.svc.update(id, b)); }

  @Post(':id/photo') @HttpCode(200) @Roles('admin') @Audited('student.photo', 'student') @UseInterceptors(photoUpload)
  async photo(@Param('id', ParseUUIDPipe) id: string, @UploadedFile() file: UploadedFileLike | undefined) { return auditSafe(await this.svc.uploadPhoto(id, file)); }

  @Post(':id/enroll') @Roles('admin') @Audited('student.enroll', 'enrollment')
  enroll(@Param('id', ParseUUIDPipe) id: string, @Body() b: EnrollmentCreateDto) { return this.svc.enroll(id, b); }

  @Get(':id/guardians') guardians(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.listGuardians(u, id); }

  @Post(':id/guardians') @Roles('admin') @Audited('guardian.create', 'guardian')
  async createGuardian(@Param('id', ParseUUIDPipe) id: string, @Body() b: GuardianCreateDto) { return auditSafe(await this.svc.createGuardian(id, b)); }

  @Patch(':id/guardians/:guardianId') @Roles('admin') @Audited('guardian.update', 'guardian')
  async updateGuardian(@Param('id', ParseUUIDPipe) id: string, @Param('guardianId', ParseUUIDPipe) gid: string, @Body() b: GuardianUpdateDto) {
    return auditSafe(await this.svc.updateGuardian(id, gid, b));
  }
}
