import { SetMetadata } from '@nestjs/common';

export const AUDITED_KEY = 'audited';
export interface AuditedMeta { action: string; entityType: string }

/** Mark a mutating handler: a successful call is written to the audit log by AuditInterceptor. */
export const Audited = (action: string, entityType: string) => SetMetadata(AUDITED_KEY, { action, entityType } as AuditedMeta);
