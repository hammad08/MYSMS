import { Module } from '@nestjs/common';
import { CryptoService } from './crypto.service';
import { FetchWhatsAppApiClient, WHATSAPP_API_CLIENT } from './whatsapp-api.client';
import { WhatsappConfigService } from './whatsapp-config.service';
import { WhatsappSettingsController, WhatsappTemplatesController } from './whatsapp-config.controller';

@Module({
  controllers: [WhatsappSettingsController, WhatsappTemplatesController],
  providers: [
    // Factory construction throws at bootstrap when WHATSAPP_ENC_KEY is missing or not 32 bytes.
    { provide: CryptoService, useFactory: () => new CryptoService(process.env) },
    { provide: WHATSAPP_API_CLIENT, useFactory: () => new FetchWhatsAppApiClient() },
    WhatsappConfigService,
  ],
  exports: [CryptoService, WhatsappConfigService],
})
export class WhatsappConfigModule {}
