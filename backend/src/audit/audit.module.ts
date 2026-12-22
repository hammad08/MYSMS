import { Global, Module } from '@nestjs/common';
import { AuditController } from './audit.controller';
import { AuditService } from './audit.service';
import { AuditViewer } from './audit.viewer';

/** Global so any task can inject AuditService without importing this module. */
@Global()
@Module({ controllers: [AuditController], providers: [AuditService, AuditViewer], exports: [AuditService] })
export class AuditModule {}
