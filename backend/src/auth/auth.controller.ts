import { Body, Controller, Get, HttpCode, Post, Req } from '@nestjs/common';
import { AuthContext } from '../tenancy/auth-context';
import { bearerToken } from './auth.guard';
import { LoginDto, LogoutDto, RefreshDto } from './auth.dto';
import { AuthService } from './auth.service';
import { CurrentUser, Public, Roles } from './decorators';

@Controller()
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public() @Post('auth/login') @HttpCode(200)
  login(@Body() dto: LoginDto) { return this.auth.login(dto.email.trim(), dto.password); }

  @Public() @Post('auth/refresh') @HttpCode(200)
  refresh(@Body() dto: RefreshDto) { return this.auth.refresh(dto.refresh_token); }

  @Roles('super_admin', 'admin', 'teacher') @Post('auth/logout') @HttpCode(204)
  async logout(@Body() _dto: LogoutDto, @Req() req: any): Promise<void> { await this.auth.logout(bearerToken(req)!); }

  /** `/me` is the contract path; `/auth/me` is kept as an alias. */
  @Roles('super_admin', 'admin', 'teacher') @Get(['me', 'auth/me'])
  me(@CurrentUser() user: AuthContext) { return this.auth.me(user); }
}
