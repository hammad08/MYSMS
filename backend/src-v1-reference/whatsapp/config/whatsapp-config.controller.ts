import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Query, UsePipes } from '@nestjs/common';
import { Roles } from '../../auth/decorators';
import { createValidationPipe } from '../../auth/validation';
import { Audited } from '../../audit/audited.decorator';
import { WhatsappConfigService } from './whatsapp-config.service';
import { SetTemplatePurposeDto, TemplateListQuery, WhatsappSettingsUpdateDto } from './whatsapp-config.dto';

@Controller('settings/whatsapp')
@Roles('admin')
@UsePipes(createValidationPipe())
export class WhatsappSettingsController {
  constructor(private readonly svc: WhatsappConfigService) {}

  @Get() get() { return this.svc.get(); }

  // The audit interceptor records the (masked) response only, never the request body.
  @Put() @Audited('whatsapp_settings.update', 'whatsapp_config')
  put(@Body() b: WhatsappSettingsUpdateDto) { return this.svc.put(b); }
}

@Controller('whatsapp/templates')
@Roles('admin')
@UsePipes(createValidationPipe())
export class WhatsappTemplatesController {
  constructor(private readonly svc: WhatsappConfigService) {}

  @Get() @Roles('admin', 'teacher')
  list(@Query() q: TemplateListQuery) { return this.svc.listTemplates(q.purpose); }

  @Post('sync') @Audited('whatsapp_templates.sync', 'whatsapp_template')
  async sync() { return { templates: await this.svc.syncTemplates() }; }

  @Put(':id/purpose') @Audited('whatsapp_template.select', 'whatsapp_template')
  select(@Param('id', ParseUUIDPipe) id: string, @Body() b: SetTemplatePurposeDto) { return this.svc.selectForPurpose(id, b.purpose); }
}
