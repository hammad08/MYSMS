import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable, tap } from 'rxjs';
import { AuditService } from './audit.service';
import { AUDITED_KEY, AuditedMeta } from './audited.decorator';

@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector, private readonly audit: AuditService) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const meta = this.reflector.getAllAndOverride<AuditedMeta | undefined>(AUDITED_KEY, [ctx.getHandler(), ctx.getClass()]);
    if (!meta || ctx.getType() !== 'http') return next.handle();
    const req = ctx.switchToHttp().getRequest();
    return next.handle().pipe(
      tap((result) => {
        // Fire and forget: record() never rejects, and must not delay or fail the response.
        const res = result && typeof result === 'object' ? (result as Record<string, unknown>) : undefined;
        const header = req.headers?.['x-device-id'];
        void this.audit.record({
          actor: req.user?.id,
          action: meta.action,
          entityType: meta.entityType,
          entityId: (typeof res?.id === 'string' ? res.id : undefined) ?? req.params?.id ?? null,
          after: res ?? undefined,
          ip: req.ip,
          deviceId: Array.isArray(header) ? header[0] : header,
        });
      }),
    );
  }
}
