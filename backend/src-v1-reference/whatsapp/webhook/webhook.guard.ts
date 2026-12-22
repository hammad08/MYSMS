import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { WebhookAuthService } from './webhook.config';

/** Verifies X-Hub-Signature-256 over the raw body. Same generic 401 for every failure reason. */
@Injectable()
export class WebhookSignatureGuard implements CanActivate {
  constructor(private readonly auth: WebhookAuthService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest();
    const ok = await this.auth.verifySignature(req.rawBody, req.headers?.['x-hub-signature-256']);
    if (!ok) throw new UnauthorizedException();
    return true;
  }
}
