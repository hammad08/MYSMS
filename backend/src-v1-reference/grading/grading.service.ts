import { Injectable } from '@nestjs/common';
import { PrismaService } from '../auth/prisma.service';
import { AuditService } from '../audit/audit.service';
import { ApiError, conflict, notFound, validation } from '../auth/errors';
import type { AuthUser } from '../auth/auth.types';
import { GradingScaleUpdateDto, ScalesQuery } from './grading.dto';
import { BandInput, validateBands } from './bands';
import { D } from '../exams/decimal';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ScaleView {
  id: string; session_id: string; name: string; is_active: boolean;
  bands: { grade: string; min_percent: string; max_percent: string; remark: string | null; is_fail: boolean }[];
}

const view = (s: any): ScaleView => ({
  id: s.id, session_id: s.session_id, name: s.name, is_active: s.is_active,
  bands: [...(s.bands ?? [])]
    .sort((a: any, b: any) => new D(String(b.min_percent)).cmp(new D(String(a.min_percent))))
    .map((b: any) => ({ grade: b.grade, min_percent: new D(String(b.min_percent)).toFixed(2), max_percent: new D(String(b.max_percent)).toFixed(2), remark: b.remark ?? null, is_fail: !!b.is_fail })),
});

/** Order-independent comparison key of the part of a scale that affects results. */
const signature = (name: string, bands: BandInput[]) =>
  JSON.stringify([name.trim(), [...bands].map((b) => [b.grade.trim(), new D(String(b.min_percent)).toFixed(2), new D(String(b.max_percent)).toFixed(2), (b.remark ?? '') || '', !!b.is_fail]).sort()]);

@Injectable()
export class GradingService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  async list(q: ScalesQuery): Promise<ScaleView[]> {
    if (q.session && !UUID.test(q.session)) throw validation('Invalid session id');
    const rows = await this.prisma.gradingScale.findMany({
      where: q.session ? { session_id: q.session } : {},
      include: { bands: true },
      orderBy: [{ is_active: 'desc' }, { name: 'asc' }],
    });
    return rows.map(view);
  }

  /** Active scale of a session with bands, or null. */
  async activeScale(sessionId: string): Promise<ScaleView | null> {
    const s = await this.prisma.gradingScale.findFirst({ where: { session_id: sessionId, is_active: true }, include: { bands: true } });
    return s ? view(s) : null;
  }

  async put(dto: GradingScaleUpdateDto, user: AuthUser, ctx: { ip?: string; deviceId?: string } = {}): Promise<ScaleView> {
    const name = (dto.name ?? '').trim();
    if (!name) throw validation('Validation failed', [{ field: 'name', message: 'name is required' }]);
    const issues = validateBands(dto.bands as BandInput[]);
    if (issues.length) throw new ApiError(422, 'VALIDATION_ERROR', 'Grade bands must cover 0 to 100 with no gaps or overlaps', issues.map(({ field, message, code }) => ({ field, message, code })));

    let existing: any = null;
    if (dto.id) {
      existing = await this.prisma.gradingScale.findUnique({ where: { id: dto.id }, include: { bands: true } });
      if (!existing) throw notFound('Grading scale not found');
    } else if (!dto.session_id) {
      throw validation('Validation failed', [{ field: 'session_id', message: 'session_id is required to create a scale' }]);
    }
    const sessionId: string = existing ? existing.session_id : dto.session_id!;
    if (existing && dto.session_id && dto.session_id !== existing.session_id) throw validation('Validation failed', [{ field: 'session_id', message: 'cannot move a scale to another session' }]);

    let createNew = !existing;
    if (existing) {
      const changed = signature(name, dto.bands as BandInput[]) !== signature(existing.name, existing.bands);
      if (changed) {
        const refs = await this.prisma.resultSnapshot.count({ where: { grading_scale_id: existing.id } });
        if (refs > 0) {
          if (!dto.new_version) throw conflict(`This scale is referenced by ${refs} sent result snapshot(s) and cannot be changed. Resubmit with new_version=true to create a new version.`);
          createNew = true;
        }
      }
    }
    const before = existing ? view(existing) : null;
    const makeActive = dto.is_active ?? (existing ? existing.is_active : false);
    const bandRows = (dto.bands as BandInput[]).map((b) => ({
      grade: b.grade.trim(), min_percent: new D(String(b.min_percent)).toFixed(2), max_percent: new D(String(b.max_percent)).toFixed(2),
      remark: b.remark ?? null, is_fail: !!b.is_fail,
    }));

    const saved = await this.prisma.$transaction(async (tx: any) => {
      if (makeActive) await tx.gradingScale.updateMany({ where: { session_id: sessionId, is_active: true, ...(existing && !createNew ? { NOT: { id: existing.id } } : {}) }, data: { is_active: false } });
      if (createNew) {
        return tx.gradingScale.create({ data: { session_id: sessionId, name, is_active: makeActive, bands: { create: bandRows } }, include: { bands: true } });
      }
      await tx.gradeBand.deleteMany({ where: { scale_id: existing.id } });
      await tx.gradeBand.createMany({ data: bandRows.map((b) => ({ ...b, scale_id: existing.id })) });
      return tx.gradingScale.update({ where: { id: existing.id }, data: { name, is_active: makeActive }, include: { bands: true } });
    });

    const after = view(saved);
    await this.audit.record({
      actor: user, action: existing && !createNew ? 'grading_scale.update' : existing ? 'grading_scale.new_version' : 'grading_scale.create',
      entityType: 'grading_scale', entityId: saved.id, before, after, ip: ctx.ip ?? null, deviceId: ctx.deviceId ?? null,
    });
    return after;
  }
}
