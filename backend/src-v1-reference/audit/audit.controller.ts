import { Controller, Get, Query, UsePipes } from '@nestjs/common';
import { Roles } from '../auth/decorators';
import { createValidationPipe } from '../auth/validation';
import { AuditService } from './audit.service';
import { AuditLogQuery } from './audit.dto';

@Controller('audit-logs')
@Roles('admin')
@UsePipes(createValidationPipe())
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get() list(@Query() q: AuditLogQuery) { return this.audit.list(q); }
}
