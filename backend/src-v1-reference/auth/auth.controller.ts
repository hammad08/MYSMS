import { Body, Controller, Get, HttpCode, Post, Req, UsePipes } from '@nestjs/common';
import { AuthService } from './auth.service';
import { ChangePasswordDto, LoginDto, RefreshDto } from './auth.dto';
import { CurrentUser, Public, Roles } from './decorators';
import { createValidationPipe } from './validation';
import type { AuthUser } from './auth.types';

@Controller()
@UsePipes(createValidationPipe())
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public() @Post('auth/login') @HttpCode(200)
  login(@Body() b: LoginDto, @Req() req: { ip?: string }) {
    return this.auth.login(b.login, b.password, b.device_name, req.ip);
  }

  @Public() @Post('auth/refresh') @HttpCode(200)
  refresh(@Body() b: RefreshDto) {
    return this.auth.refresh(b.refresh_token);
  }

  @Roles('admin', 'teacher', 'gate') @Post('auth/logout') @HttpCode(204)
  async logout(@Body() b: RefreshDto, @CurrentUser() u: AuthUser) {
    await this.auth.logout(b.refresh_token, u.id);
  }

  @Roles('admin', 'teacher', 'gate') @Get('me')
  me(@CurrentUser() u: AuthUser) {
    return this.auth.me(u.id);
  }

  @Roles('admin', 'teacher', 'gate') @Post('auth/change-password') @HttpCode(204)
  async changePassword(@Body() b: ChangePasswordDto, @CurrentUser() u: AuthUser) {
    await this.auth.changePassword(u.id, b.current_password, b.new_password);
  }
}
