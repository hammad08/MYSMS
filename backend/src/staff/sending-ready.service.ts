import { Injectable } from '@nestjs/common';
import { ApiError } from '../common/errors/api-error';
import { SystemTx } from '../tenancy/system-tx';

/**
 * Whether anything can reach a parent at all: the platform's WhatsApp details are filled in and Meta has approved at least one
 * template. Until then a send would only wait in the queue and go out, out of date, on the day WhatsApp is connected.
 * SystemTx, because a school's own users may not read the platform's settings; only this yes or no leaves here.
 */
@Injectable()
export class SendingReadyService {
  constructor(private readonly system: SystemTx) {}

  async isOn(): Promise<boolean> {
    const rows = await this.system.run((db) => db.$queryRawUnsafe<{ ready: boolean }[]>(
      `SELECT EXISTS (SELECT 1 FROM whatsapp_platform_config WHERE id AND access_token_enc IS NOT NULL AND phone_number_id IS NOT NULL)
          AND EXISTS (SELECT 1 FROM whatsapp_templates WHERE status = 'approved') AS ready`));
    return rows[0].ready;
  }

  async assertOn(): Promise<void> {
    if (!(await this.isOn())) throw ApiError.conflict('Sending to parents is not available yet, because WhatsApp is not connected. Nothing was sent');
  }
}
