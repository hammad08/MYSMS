import { Injectable } from '@nestjs/common';
import { createHash } from 'crypto';
import { AuditService } from '../audit/audit.service';
import { ApiError } from '../common/errors/api-error';
import { assertUnchanged } from '../common/http/changes';
import { D } from '../exams/decimal';
import { locked } from '../exams/errors';
import type { Tx } from '../tenancy/prisma-client';
import { RequestContext } from '../tenancy/request-context';
import { TenantTx } from '../tenancy/tenant-tx';
import { BandInput, ParsedBand, parseBands, validateBands, validateFailBands } from './bands';
import { ApplyPresetDto, GradingUpdateDto } from './grading.dto';
import { isPassMark, PassMark, presetBands, PRESETS } from './presets';

export interface SchemeView { id: string; name: string; pass_mark: PassMark; is_active: boolean; frozen: boolean; bands: { grade: string; min_pct: string; max_pct: string; is_fail: boolean }[] }
/** A scheme ready for calculations. */
export interface LoadedScheme { id: string; name: string; passMark: PassMark; bands: ParsedBand[] }

const f2 = (v: unknown) => new D(String(v)).toFixed(2);
const bandRow = (b: { grade: string; minPct: unknown; maxPct: unknown; isFail: boolean }) => ({ grade: b.grade, min_pct: f2(b.minPct), max_pct: f2(b.maxPct), is_fail: b.isFail });
const byMinDesc = (a: { min_pct: string }, b: { min_pct: string }) => new D(b.min_pct).cmp(new D(a.min_pct));

/**
 * Grading schemes. Each school has one live scheme (pass mark 33/40/50 plus editable bands), seeded from the school's preset the
 * first time it is needed. While any result of the school is published, the live scheme is read-only (409 locked). Publishing copies
 * it into a sealed snapshot (`freezeActive`) that the publication points to, so a published result never changes.
 */
@Injectable()
export class GradingService {
  constructor(private readonly tx: TenantTx, private readonly ctx: RequestContext, private readonly audit: AuditService) {}

  private get schoolId() { return this.ctx.auth!.schoolId!; }

  // ---------------------------------------------------------------- HTTP-facing
  presets() { return { data: ([33, 40, 50] as PassMark[]).map((p) => ({ pass_mark: p, bands: PRESETS[p].map((b) => ({ grade: b.grade, min_pct: String(b.min_pct), max_pct: String(b.max_pct), is_fail: !!b.is_fail })) })) }; }

  get(): Promise<SchemeView> {
    return this.tx.run(async (db) => this.view(db, await this.ensureActive(db, this.schoolId)));
  }

  put(dto: GradingUpdateDto): Promise<SchemeView> {
    return this.tx.run(async (db) => {
      const issues = [...validateBands(dto.bands), ...validateFailBands(dto.bands, dto.pass_mark)];
      if (issues.length) throw ApiError.validation(issues.map(({ field, code, message }) => ({ field, code, message })), 'Grade bands must cover 0 to 100 with no gaps or overlaps, and the fail band must end just below the pass mark');
      return this.replace(db, dto.pass_mark as PassMark, dto.bands, dto.name, 'grading.update', dto.base);
    });
  }

  applyPreset(dto: ApplyPresetDto): Promise<SchemeView> {
    return this.tx.run((db) => this.replace(db, dto.pass_mark as PassMark, presetBands(dto.pass_mark as PassMark), `Pass ${dto.pass_mark}%`, 'grading.apply_preset', dto.base));
  }

  private async replace(db: Tx, passMark: PassMark, bands: BandInput[], name: string | undefined, action: string, base?: Record<string, unknown>): Promise<SchemeView> {
    const cur = await this.ensureActive(db, this.schoolId);
    if (await this.anyPublished(db, this.schoolId)) throw locked('The grading scheme is locked while results are published. Unpublish them first.');
    const before = await this.view(db, cur);
    const wanted = bands.map((b) => ({ grade: b.grade.trim(), min_pct: f2(b.min_pct), max_pct: f2(b.max_pct), is_fail: !!b.is_fail })).sort(byMinDesc);
    assertUnchanged(base, { pass_mark: before.pass_mark, bands: before.bands }, { pass_mark: passMark, bands: wanted });
    await db.gradingScheme.update({ where: { id: cur.id }, data: { passMark, ...(name ? { name: name.trim() } : {}) } });
    await db.gradeBand.deleteMany({ where: { schemeId: cur.id } });
    await db.gradeBand.createMany({ data: bands.map((b, i) => ({ schoolId: this.schoolId, schemeId: cur.id, grade: b.grade.trim(), minPct: f2(b.min_pct), maxPct: f2(b.max_pct), isFail: !!b.is_fail, sortOrder: i })) });
    // Keep the school's chosen preset in step (the settings task owns that column; same value, same transaction).
    await db.schoolSettings.updateMany({ where: { schoolId: this.schoolId }, data: { passMarkPreset: passMark } });
    const after = await this.view(db, cur);
    await this.audit.log(action, 'grading_scheme', cur.id, { before, after });
    return after;
  }

  // ---------------------------------------------------------------- for other modules (take the caller's transaction)
  /** True while any result of the school is published (the live scheme and the max marks are then read-only). */
  async anyPublished(db: Tx, schoolId: string): Promise<boolean> {
    return (await db.resultPublication.count({ where: { schoolId, status: 'published' } })) > 0;
  }

  /** The school's live scheme, created from school_settings.pass_mark_preset when the school has none yet. */
  async ensureActive(db: Tx, schoolId: string): Promise<{ id: string }> {
    const found = await db.gradingScheme.findFirst({ where: { schoolId, isActive: true, isSnapshot: false, deletedAt: null }, select: { id: true } });
    if (found) return found;
    return this.seedScheme(db, schoolId);
  }

  /** Creates the live scheme from the school's preset (settings row; 33 when there is none). Idempotent. Call it for new schools. */
  async seedScheme(db: Tx, schoolId: string, preset?: PassMark): Promise<{ id: string }> {
    const settings = await db.schoolSettings.findFirst({ where: { schoolId }, select: { passMarkPreset: true } });
    const pm: PassMark = preset ?? (isPassMark(settings?.passMarkPreset) ? settings!.passMarkPreset as PassMark : 33);
    const inserted = await db.$queryRaw<{ id: string }[]>`
      INSERT INTO grading_schemes (school_id, name, pass_mark, is_active) VALUES (${schoolId}::uuid, ${`Pass ${pm}%`}, ${pm}::smallint, true)
      ON CONFLICT (school_id) WHERE is_active AND NOT is_snapshot AND deleted_at IS NULL DO NOTHING RETURNING id`;
    if (!inserted[0]) return (await db.gradingScheme.findFirstOrThrow({ where: { schoolId, isActive: true, isSnapshot: false, deletedAt: null }, select: { id: true } }));
    const id = inserted[0].id;
    await db.gradeBand.createMany({ data: presetBands(pm).map((b, i) => ({ schoolId, schemeId: id, grade: b.grade, minPct: String(b.min_pct), maxPct: String(b.max_pct), isFail: !!b.is_fail, sortOrder: i })) });
    return { id };
  }

  /** Any scheme (live or snapshot) loaded for calculations. */
  async load(db: Tx, schemeId: string): Promise<LoadedScheme> {
    const s = await db.gradingScheme.findFirst({ where: { id: schemeId }, include: { bands: true } });
    if (!s) throw ApiError.notFound('Grading scheme not found');
    return this.toLoaded(s);
  }

  async loadActive(db: Tx, schoolId: string): Promise<LoadedScheme> {
    const { id } = await this.ensureActive(db, schoolId);
    return this.load(db, id);
  }

  /**
   * Copies the live scheme into a sealed snapshot and returns its id. An identical earlier snapshot is reused, so a school that
   * never edits its bands has one snapshot however many terms it publishes.
   */
  async freezeActive(db: Tx, schoolId: string): Promise<string> {
    const live = await this.loadActive(db, schoolId);
    const sig = createHash('sha256').update(JSON.stringify([live.passMark, [...live.bands].sort((a, b) => a.min.cmp(b.min)).map((b) => [b.grade, b.min.toFixed(2), b.max.toFixed(2), b.is_fail]) ])).digest('hex');
    const existing = await db.gradingScheme.findFirst({ where: { schoolId, isSnapshot: true, signature: sig }, select: { id: true } });
    if (existing) return existing.id;
    const snap = await db.gradingScheme.create({ data: { schoolId, name: live.name, passMark: live.passMark, isActive: false, isSnapshot: true, sealed: false, signature: sig, snapshotOf: live.id } });
    await db.gradeBand.createMany({ data: live.bands.map((b, i) => ({ schoolId, schemeId: snap.id, grade: b.grade, minPct: b.min.toFixed(2), maxPct: b.max.toFixed(2), isFail: b.is_fail, sortOrder: i })) });
    await db.gradingScheme.update({ where: { id: snap.id }, data: { sealed: true } });
    return snap.id;
  }

  // ---------------------------------------------------------------- helpers
  private toLoaded(s: { id: string; name: string; passMark: number; bands: { grade: string; minPct: unknown; maxPct: unknown; isFail: boolean }[] }): LoadedScheme {
    const bands = parseBands(s.bands.map((b) => ({ grade: b.grade, min_pct: String(b.minPct), max_pct: String(b.maxPct), is_fail: b.isFail })));
    return { id: s.id, name: s.name, passMark: s.passMark as PassMark, bands: bands.sort((a, b) => b.min.cmp(a.min)) };
  }

  private async view(db: Tx, ref: { id: string }): Promise<SchemeView> {
    const s = await db.gradingScheme.findFirstOrThrow({ where: { id: ref.id }, include: { bands: true } });
    return { id: s.id, name: s.name, pass_mark: s.passMark as PassMark, is_active: s.isActive, frozen: await this.anyPublished(db, this.schoolId), bands: s.bands.map(bandRow).sort(byMinDesc) };
  }
}
