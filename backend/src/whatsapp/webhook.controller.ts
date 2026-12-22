import { CanActivate, Controller, ExecutionContext, Get, Header, HttpCode, Injectable, Post, Query, Req, UseGuards } from '@nestjs/common';
import { Public } from '../auth/decorators';
import { ApiError } from '../common/errors/api-error';
import { SystemTx } from '../tenancy/system-tx';
import { PlatformConfigService } from './platform-config.service';
import { safeEqual, signatureMatches } from './webhook.signature';
import { WebhookService } from './webhook.service';

/**
 * Verifies X-Hub-Signature-256 over the RAW bytes (the app is created with rawBody: true) before the handler does anything
 * with them. Every failure (no header, no secret configured, wrong signature) gives the same 401. The handler never reads
 * req.body; it parses req.rawBody itself, after this guard passed.
 */
@Injectable()
export class WebhookSignatureGuard implements CanActivate {
  constructor(private readonly system: SystemTx, private readonly config: PlatformConfigService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest();
    const raw: Buffer | undefined = req.rawBody;
    const secret = Buffer.isBuffer(raw) ? await this.system.run((db) => this.config.appSecret(db)) : null;
    if (!secret || !signatureMatches(secret, raw!, req.headers?.['x-hub-signature-256'])) throw ApiError.unauthenticated('Invalid signature');
    return true;
  }
}

@Controller('webhooks/whatsapp')
export class WebhookController {
  constructor(private readonly system: SystemTx, private readonly config: PlatformConfigService, private readonly service: WebhookService) {}

  @Public()
  @Get()
  @Header('Content-Type', 'text/plain; charset=utf-8')
  async verify(@Query() q: Record<string, unknown>): Promise<string> {
    const challenge = q['hub.challenge'];
    const given = q['hub.verify_token'];
    const expected = typeof given === 'string' ? await this.system.run((db) => this.config.verifyToken(db)) : null;
    if (q['hub.mode'] !== 'subscribe' || typeof challenge !== 'string' || !expected || !safeEqual(expected, given as string)) throw ApiError.forbidden('Verification failed');
    return challenge;
  }

  @Public()
  @UseGuards(WebhookSignatureGuard)
  @Post()
  @HttpCode(200)
  async receive(@Req() req: { rawBody?: Buffer }): Promise<{ received: true }> {
    await this.service.handleRaw(req.rawBody);
    return { received: true };
  }
}
