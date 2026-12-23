import type { Tx } from '../tenancy/prisma-client';
import type { RequestContext } from '../tenancy/request-context';

/**
 * Audit row for a student operation. Callers pass only safe, already reduced payloads: no CNIC (plain, encrypted or hash) and
 * no full phone number (use maskPhone). This helper writes straight to audit_logs inside the caller's transaction.
 */
export async function writeAudit(db: Tx, ctx: RequestContext, action: string, studentId: string, before: unknown, after: unknown): Promise<void> {
  const auth = ctx.auth;
  await db.auditLog.create({
    data: {
      schoolId: auth!.schoolId!, actorId: auth!.userId, actorRole: auth!.role,
      actorName: (auth!.displayName ?? auth!.email)?.slice(0, 120) ?? null, requestId: ctx.store()?.requestId && ctx.requestId !== 'unknown' ? ctx.requestId : null, action, entity: 'student', entityId: studentId,
      before: before === undefined ? undefined : (before as any), after: after === undefined ? undefined : (after as any),
    },
  });
}
