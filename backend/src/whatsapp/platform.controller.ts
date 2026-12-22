import { Body, Controller, Get, HttpCode, Param, Patch, Post, Put } from '@nestjs/common';
import { Roles } from '../auth/decorators';
import { uuidParam } from '../staff/dto.helpers';
import { PlatformConfigService } from './platform-config.service';
import { PlatformConfigDto, TemplateCreateDto, TemplatePatchDto } from './platform.dto';
import { TemplatesService } from './templates.service';

/** Platform WhatsApp settings and template registry: super admin only. */
@Controller('platform/whatsapp')
@Roles('super_admin')
export class PlatformController {
  constructor(private readonly config: PlatformConfigService, private readonly templates: TemplatesService) {}

  @Get('config') getConfig() { return this.config.get(); }
  @Put('config') putConfig(@Body() dto: PlatformConfigDto) { return this.config.put(dto); }

  @Get('templates') list() { return this.templates.list(); }
  @Post('templates') create(@Body() dto: TemplateCreateDto) { return this.templates.create(dto); }
  @Post('templates/sync') @HttpCode(200) sync() { return this.templates.sync(); }
  @Patch('templates/:id') patch(@Param('id', uuidParam()) id: string, @Body() dto: TemplatePatchDto) { return this.templates.patch(id, dto); }
  @Post('templates/:id/submit') @HttpCode(200) submit(@Param('id', uuidParam()) id: string) { return this.templates.submit(id); }
}
