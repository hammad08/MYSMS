import { FetchWhatsAppApiClient } from '../config/whatsapp-api.client';
import { SendTemplateArgs, WhatsAppSendClient, WhatsAppSendError } from './outbox.types';

/** Real Cloud API sender (POST /{phone_number_id}/messages). Never used by tests. Errors never include the token. */
export class CloudApiClient extends FetchWhatsAppApiClient implements WhatsAppSendClient {
  private readonly graphBase: string;
  constructor(base: string = process.env.WHATSAPP_API_BASE ?? 'https://graph.facebook.com/v20.0') {
    super(base);
    this.graphBase = base;
  }

  async sendTemplate(a: SendTemplateArgs): Promise<{ messageId: string }> {
    let res: Response;
    try {
      res = await fetch(`${this.graphBase}/${encodeURIComponent(a.phoneNumberId)}/messages`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${a.accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: a.to,
          type: 'template',
          template: { name: a.templateName, language: { code: a.language }, components: a.components },
        }),
        signal: AbortSignal.timeout(20_000),
      });
    } catch (e) {
      throw new WhatsAppSendError(`Network error: ${(e as Error).name}`); // no httpStatus => transient
    }
    const body = (await res.json().catch(() => ({}))) as { messages?: { id: string }[]; error?: { code?: number; message?: string } };
    if (!res.ok) throw new WhatsAppSendError(body.error?.message ?? `Meta Graph API responded ${res.status}`, res.status, body.error?.code);
    const id = body.messages?.[0]?.id;
    if (!id) throw new WhatsAppSendError('Meta response had no message id', 502);
    return { messageId: id };
  }
}
