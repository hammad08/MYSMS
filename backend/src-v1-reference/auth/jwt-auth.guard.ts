import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { IS_PUBLIC_KEY } from './decorators';
import { unauthorized } from './errors';
import type { JwtPayload } from './auth.types';

/** Global guard: verifies the bearer access token and sets req.user. */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(private readonly jwt: JwtService, private readonly reflector: Reflector) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [ctx.getHandler(), ctx.getClass()])) return true;
    const req = ctx.switchToHttp().getRequest();
    const header: string | undefined = req.headers?.authorization;
    const [scheme, token] = (header ?? '').split(' ');
    if (scheme !== 'Bearer' || !token) throw unauthorized('Missing bearer token');
    try {
      const p = await this.jwt.verifyAsync<JwtPayload>(token);
      req.user = { id: p.sub, role: p.role, name: p.name };
    } catch {
      throw unauthorized('Invalid or expired token');
    }
    return true;
  }
}
