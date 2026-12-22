import { Logger, Module, OnModuleInit } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { PrismaModule } from '../../auth/prisma.service';
import { WhatsappConfigModule } from '../config/whatsapp-config.module';
import { WebhookAuthService } from './webhook.config';
import { WebhookController } from './webhook.controller';
import { WebhookSignatureGuard } from './webhook.guard';
import { WebhookService } from './webhook.service';

const PATH_RE = /\/webhooks\/whatsapp\/?$/;

/**
 * Express error middleware: the JSON body parser rejects malformed JSON before any Nest guard runs.
 * For this one route, verify the signature on the raw body and answer 200 (valid) or 401 (anything else).
 */
export function makeParseErrorHandler(auth: WebhookAuthService) {
  const log = new Logger('WhatsappWebhook');
  return (err: any, req: any, res: any, next: (e?: unknown) => void) => {
    const isParseError = err && (err.type === 'entity.parse.failed' || err.status === 400);
    if (!isParseError || req.method !== 'POST' || !PATH_RE.test(String(req.path ?? req.url ?? '').split('?')[0])) return next(err);
    auth.verifySignature(req.rawBody, req.headers?.['x-hub-signature-256']).then((ok) => {
      if (!ok) return res.status(401).json({ status: 401, code: 'UNAUTHORIZED', title: 'Unauthorized' });
      log.warn('Webhook body is not valid JSON; ignored');
      return res.status(200).json({ received: true });
    }, () => res.status(401).json({ status: 401, code: 'UNAUTHORIZED', title: 'Unauthorized' }));
  };
}

@Module({
  imports: [PrismaModule, WhatsappConfigModule],
  controllers: [WebhookController],
  providers: [WebhookAuthService, WebhookService, WebhookSignatureGuard],
})
export class WebhookModule implements OnModuleInit {
  constructor(private readonly host: HttpAdapterHost, private readonly auth: WebhookAuthService) {}

  onModuleInit() {
    // Runs after the body parser is registered, so error middleware added here sees parse errors.
    this.host.httpAdapter?.getInstance?.()?.use?.(makeParseErrorHandler(this.auth));
  }
}
