import { Controller, ForbiddenException, Get, Header, HttpCode, Post, Query, Req, UseGuards } from '@nestjs/common';
import { Public } from '../../auth/decorators';
import { WebhookAuthService } from './webhook.config';
import { WebhookSignatureGuard } from './webhook.guard';
import { WebhookService } from './webhook.service';

@Controller('webhooks/whatsapp')
export class WebhookController {
  constructor(private readonly auth: WebhookAuthService, private readonly service: WebhookService) {}

  @Public()
  @Get()
  @Header('Content-Type', 'text/plain; charset=utf-8')
  async verify(@Query() q: Record<string, unknown>): Promise<string> {
    const challenge = q['hub.challenge'];
    if (q['hub.mode'] !== 'subscribe' || typeof challenge !== 'string' || !(await this.auth.verifyToken(q['hub.verify_token']))) {
      throw new ForbiddenException();
    }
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
