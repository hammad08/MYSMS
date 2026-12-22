import { Global, Module } from '@nestjs/common';
import { DbHealth, PrismaService } from './prisma.service';
import { RequestContext } from './request-context';
import { RequestContextMiddleware } from './request-context.middleware';
import { SystemTx } from './system-tx';
import { TeacherScopeService } from './teacher-scope.service';
import { TenantTx } from './tenant-tx';
import { TxRunner } from './tx-runner';

/** PrismaService and TxRunner are internal on purpose: only TenantTx, SystemTx and the helpers below are exported. */
@Global()
@Module({
  providers: [PrismaService, DbHealth, TxRunner, RequestContext, RequestContextMiddleware, TenantTx, SystemTx, TeacherScopeService],
  exports: [DbHealth, TenantTx, SystemTx, RequestContext, RequestContextMiddleware, TeacherScopeService],
})
export class TenancyModule {}
