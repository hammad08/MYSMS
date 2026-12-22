import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, UsePipes } from '@nestjs/common';
import { UsersService } from './users.service';
import { AssignmentListDto, ListUsersQuery, UserCreateDto, UserUpdateDto } from './users.dto';
import { CurrentUser, Roles } from '../auth/decorators';
import { createValidationPipe } from '../auth/validation';
import type { AuthUser } from '../auth/auth.types';

@Controller()
@Roles('admin')
@UsePipes(createValidationPipe())
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get('users') list(@Query() q: ListUsersQuery) { return this.users.list(q); }

  @Post('users') create(@CurrentUser() a: AuthUser, @Body() b: UserCreateDto) { return this.users.create(a.id, b); }

  @Patch('users/:id')
  update(@CurrentUser() a: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: UserUpdateDto) { return this.users.update(a.id, id, b); }

  @Post('users/:id/reset-password') @HttpCode(200)
  reset(@CurrentUser() a: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.users.resetPassword(a.id, id); }

  @Get('teachers/:id/assignments')
  getAssignments(@Param('id', ParseUUIDPipe) id: string) { return this.users.getAssignments(id); }

  @Put('teachers/:id/assignments')
  putAssignments(@CurrentUser() a: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: AssignmentListDto) {
    return this.users.putAssignments(a.id, id, b.items);
  }
}
