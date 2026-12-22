import { Controller, Get, Query } from '@nestjs/common';
import { Roles } from '../auth/decorators';
import { AuditLogQuery } from './audit.dto';
import { AuditViewer } from './audit.viewer';

@Controller()
export class AuditController {
  constructor(private readonly viewer: AuditViewer) {}

  @Roles('admin', 'super_admin') @Get('audit-logs')
  list(@Query() q: AuditLogQuery) { return this.viewer.list(q); }
}
