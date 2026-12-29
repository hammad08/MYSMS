import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { Roles } from '../auth/decorators';
import { uuidParam } from '../staff/dto.helpers';
import { AdminCreateDto, AdminUpdateDto } from '../staff/staff.dto';
import { PaginationQuery } from '../common/http/pagination';
import { SchoolCreateDto, SchoolListQuery, SchoolUpdateDto } from './schools.dto';
import { SchoolsService } from './schools.service';

@Controller('schools')
@Roles('super_admin')
export class SchoolsController {
  constructor(private readonly schools: SchoolsService) {}

  @Post() create(@Body() dto: SchoolCreateDto) { return this.schools.createSchool(dto); }
  @Get() list(@Query() q: SchoolListQuery) { return this.schools.listSchools(q); }
  @Get(':id') get(@Param('id', uuidParam()) id: string) { return this.schools.getSchool(id); }
  @Patch(':id') update(@Param('id', uuidParam()) id: string, @Body() dto: SchoolUpdateDto) { return this.schools.updateSchool(id, dto); }
  @Get(':id/admins') listAdmins(@Param('id', uuidParam()) id: string, @Query() q: PaginationQuery) { return this.schools.listAdmins(id, q); }
  @Post(':id/admins') addAdmin(@Param('id', uuidParam()) id: string, @Body() dto: AdminCreateDto) { return this.schools.addAdmin(id, dto); }
  @Patch(':id/admins/:adminId') updateAdmin(@Param('id', uuidParam()) id: string, @Param('adminId', uuidParam()) adminId: string, @Body() dto: AdminUpdateDto) { return this.schools.setAdminPassword(id, adminId, dto.temporary_password); }
}
