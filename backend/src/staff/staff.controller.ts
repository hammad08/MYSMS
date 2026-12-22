import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { Roles } from '../auth/decorators';
import { uuidParam } from './dto.helpers';
import { AssignmentListQuery, AssignmentPatchDto, AssignmentWriteDto, TeacherCreateDto, TeacherListQuery, TeacherUpdateDto } from './staff.dto';
import { StaffService } from './staff.service';

@Controller()
@Roles('admin')
export class StaffController {
  constructor(private readonly staff: StaffService) {}

  @Get('teachers') listTeachers(@Query() q: TeacherListQuery) { return this.staff.listTeachers(q); }
  @Post('teachers') createTeacher(@Body() dto: TeacherCreateDto) { return this.staff.createTeacher(dto); }
  @Get('teachers/:id') getTeacher(@Param('id', uuidParam()) id: string) { return this.staff.getTeacher(id); }
  @Patch('teachers/:id') updateTeacher(@Param('id', uuidParam()) id: string, @Body() dto: TeacherUpdateDto) { return this.staff.updateTeacher(id, dto); }
  @Delete('teachers/:id') @HttpCode(204) async deleteTeacher(@Param('id', uuidParam()) id: string) { await this.staff.deleteTeacher(id); }

  @Get('teacher-assignments') listAssignments(@Query() q: AssignmentListQuery) { return this.staff.listAssignments(q); }
  @Post('teacher-assignments') createAssignment(@Body() dto: AssignmentWriteDto) { return this.staff.createAssignment(dto); }
  @Patch('teacher-assignments/:id') updateAssignment(@Param('id', uuidParam()) id: string, @Body() dto: AssignmentPatchDto) { return this.staff.updateAssignment(id, dto); }
  @Delete('teacher-assignments/:id') @HttpCode(204) async deleteAssignment(@Param('id', uuidParam()) id: string) { await this.staff.deleteAssignment(id); }
}
