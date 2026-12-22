import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../auth/prisma.service';
import { stripSecrets } from './sanitize';

export interface AuditRecordInput {
  /** User id, an object with an id, or null for system/anonymous actors (e.g. failed login). */
  actor?: string | { id: string } | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
  ip?: string | null;
  deviceId?: string | null;
}

export interface AuditQuery {
  actor?: string;
  action?: string;
  entity_type?: string;
  entity_id?: string;
  from?: string;
  to?: string;
  page?: number;
  page_size?: number;
}

interface AuditRow { id: string; actor_user_id: string | null; action: string; entity_type: string; entity_id: string | null; before: unknown; after: unknown; ip: string | null; device_id: string | null; created_at: Date }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Append-only by design: this class exposes record() and list() only.
 * No update/delete methods exist; the DB also blocks them (migration 0001_init_extras).
 */
@Injectable()
export class AuditService {
  private readonly logger = new Logger('Audit');
  constructor(private readonly prisma: PrismaService) {}

  /** Never rejects or throws into the caller's request. Failures are logged only. */
  async record(input: AuditRecordInput): Promise<void> {
    try {
      const actorId = typeof input.actor === 'string' ? input.actor : input.actor?.id;
      const json = (v: unknown) => {
        const s = stripSecrets(v);
        return s === null || s === undefined ? undefined : (s as never);
      };
      await this.prisma.auditLog.create({
        data: {
          actor_user_id: actorId && UUID.test(actorId) ? actorId : null,
          action: input.action,
          entity_type: input.entityType,
          entity_id: input.entityId ?? null,
          before: json(input.before),
          after: json(input.after),
          ip: input.ip ?? null,
          device_id: input.deviceId ?? null,
        },
      });
    } catch (e) {
      this.logger.error(`Failed to write audit log (${input?.action}): ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  async list(q: AuditQuery) {
    const page = q.page ?? 1;
    const pageSize = q.page_size ?? 50;
    const where: Record<string, unknown> = {
      ...(q.actor ? { actor_user_id: q.actor } : {}),
      ...(q.action ? { action: q.action } : {}),
      ...(q.entity_type ? { entity_type: q.entity_type } : {}),
      ...(q.entity_id ? { entity_id: q.entity_id } : {}),
      ...(q.from || q.to ? { created_at: { ...(q.from ? { gte: new Date(q.from) } : {}), ...(q.to ? { lte: new Date(q.to) } : {}) } } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.auditLog.findMany({ where, orderBy: [{ created_at: 'desc' }, { id: 'desc' }], skip: (page - 1) * pageSize, take: pageSize }),
      this.prisma.auditLog.count({ where }),
    ]);
    return {
      data: (rows as AuditRow[]).map((r) => ({
        id: r.id,
        actor_user_id: r.actor_user_id ?? undefined,
        action: r.action,
        entity_type: r.entity_type,
        entity_id: r.entity_id ?? undefined,
        before: r.before ?? undefined,
        after: r.after ?? undefined,
        ip: r.ip ?? undefined,
        device_id: r.device_id ?? undefined,
        created_at: r.created_at.toISOString(),
      })),
      meta: { page, page_size: pageSize, total },
    };
  }
}
