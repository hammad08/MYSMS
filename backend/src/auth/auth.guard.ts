import { CanActivate, ExecutionContext, Injectable, Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiError } from '../common/errors/api-error';
import { RequestContext } from '../tenancy/request-context';
import { IS_PUBLIC } from './decorators';
import { JwtVerifier, TokenRejected } from './jwt-verifier.service';

export function bearerToken(req: any): string | null {
  const h = req.headers?.authorization;
  if (typeof h !== 'string') return null;
  const m = /^Bearer ([A-Za-z0-9._~+/-]+=*)$/i.exec(h.trim());
  return m ? m[1] : null;
}

/** Global. Everything needs a valid Supabase token unless marked @Public(). */
@Injectable()
export class AuthGuard implements CanActivate {
  private readonly log = new Logger('Auth');
  constructor(private readonly reflector: Reflector, private readonly verifier: JwtVerifier, private readonly ctx: RequestContext) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [context.getHandler(), context.getClass()])) return true;
    const req = context.switchToHttp().getRequest();
    const token = bearerToken(req);
    if (!token) throw ApiError.unauthenticated();
    try {
      const auth = await this.verifier.verify(token);
      req.auth = auth;
      this.ctx.setAuth(auth);
      return true;
    } catch (e) {
      if (e instanceof TokenRejected) this.log.debug(`${e.message} request_id=${req.requestId}`);
      else this.log.error(`verification error: ${(e as Error).message}`);
      throw ApiError.unauthenticated();
    }
  }
}
