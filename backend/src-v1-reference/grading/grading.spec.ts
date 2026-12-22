import 'reflect-metadata';
import { validateBands, findBand, parseBands } from './bands';
import { GradingService } from './grading.service';
import { GradingController } from './grading.controller';
import { ROLES_KEY } from '../auth/decorators';
import { D } from '../exams/decimal';

const b = (grade: string, min: string, max: string, is_fail = false) => ({ grade, min_percent: min, max_percent: max, is_fail });
const good = [b('A', '50', '100'), b('B', '33', '49.99'), b('F', '0', '32.99', true)];
const codes = (bands: any[]) => validateBands(bands).map((i) => i.code);

describe('validateBands', () => {
  it('accepts a contiguous 0-100 scale (in any order)', () => {
    expect(validateBands(good)).toEqual([]);
    expect(validateBands([...good].reverse())).toEqual([]);
  });
  it('accepts a single band 0-100', () => expect(validateBands([b('P', '0', '100')])).toEqual([]));
  it('rejects a gap (49.99 to 51)', () => expect(codes([b('A', '51', '100'), b('B', '33', '49.99'), b('F', '0', '32.99')])).toEqual(['gap']));
  it('rejects a gap of 0.02 but accepts 0.01', () => {
    expect(codes([b('A', '50.02', '100'), b('F', '0', '50')])).toEqual(['gap']); // 50 -> 50.02 leaves 50.01
    expect(codes([b('A', '50.01', '100'), b('F', '0', '50')])).toEqual([]);
  });
  it('rejects an overlap (shared edge counts as overlap)', () => {
    expect(codes([b('A', '50', '100'), b('B', '33', '50'), b('F', '0', '32.99')])).toEqual(['overlap']);
    expect(codes([b('A', '40', '100'), b('F', '0', '49.99')])).toEqual(['overlap']);
  });
  it('rejects a scale not starting at 0', () => expect(codes([b('A', '50', '100'), b('B', '1', '49.99')])).toEqual(['not_start_zero']));
  it('rejects a scale not ending at 100', () => expect(codes([b('A', '50', '99.99'), b('F', '0', '49.99')])).toEqual(['not_end_100']));
  it('rejects empty, duplicate grade, min>max, out of range and bad numbers', () => {
    expect(codes([])).toEqual(['empty']);
    expect(codes([b('A', '50', '100'), b('A', '0', '49.99')])).toContain('duplicate_grade');
    expect(codes([b('A', '60', '50')])).toContain('invalid');
    expect(codes([b('A', '0', '101')])).toContain('invalid');
    expect(codes([b('A', '0', '100.005')])).toContain('invalid');
    expect(codes([b('A', 'abc', '100')])).toContain('invalid');
  });
  it('findBand is inclusive on both edges', () => {
    const p = parseBands(good);
    expect(findBand(p, new D('50')).grade).toBe('A');
    expect(findBand(p, new D('49.99')).grade).toBe('B');
    expect(findBand(p, new D('100')).grade).toBe('A');
    expect(findBand(p, new D('0')).grade).toBe('F');
  });
});

const ADMIN = { id: 'a1', role: 'admin' as const, name: 'Admin' };
const SESSION = '11111111-1111-4111-8111-111111111111';
const SCALE = '22222222-2222-4222-8222-222222222222';

function setup(opts: { snapshots?: number } = {}) {
  const existing = { id: SCALE, session_id: SESSION, name: 'Default', is_active: true, bands: good.map((x) => ({ ...x, remark: null })) };
  const tx = {
    gradingScale: {
      updateMany: jest.fn(async () => ({ count: 1 })),
      create: jest.fn(async ({ data }: any) => ({ id: 'new', session_id: data.session_id, name: data.name, is_active: data.is_active, bands: data.bands.create })),
      update: jest.fn(async ({ data }: any) => ({ ...existing, ...data, bands: [] })),
    },
    gradeBand: { deleteMany: jest.fn(async () => ({})), createMany: jest.fn(async () => ({})) },
  };
  const prisma: any = {
    gradingScale: { findUnique: jest.fn(async () => existing), findMany: jest.fn(), findFirst: jest.fn() },
    resultSnapshot: { count: jest.fn(async () => opts.snapshots ?? 0) },
    $transaction: jest.fn(async (fn: any) => fn(tx)),
  };
  const audit: any = { record: jest.fn(async () => undefined) };
  return { svc: new GradingService(prisma, audit), prisma, audit, tx };
}
const body = (over: any = {}) => ({ id: SCALE, name: 'Default', bands: [b('A', '50', '100'), b('B', '33', '49.99'), b('F', '0', '32.99', true)], ...over });

describe('GradingService.put', () => {
  it('is admin only', () => {
    expect(Reflect.getMetadata(ROLES_KEY, GradingController.prototype.put)).toEqual(['admin']);
  });
  it('rejects invalid bands with 422 and per-band codes, writing nothing', async () => {
    const { svc, prisma, audit } = setup();
    await expect(svc.put(body({ bands: [b('A', '51', '100'), b('F', '0', '32.99')] }) as any, ADMIN)).rejects.toMatchObject({ status: 422 });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });
  it('updates in place and audits before/after when no snapshot references it', async () => {
    const { svc, tx, audit } = setup({ snapshots: 0 });
    await svc.put(body({ bands: [b('A', '60', '100'), b('F', '0', '59.99', true)] }) as any, ADMIN);
    expect(tx.gradeBand.deleteMany).toHaveBeenCalled();
    expect(tx.gradingScale.create).not.toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'grading_scale.update', entityType: 'grading_scale', entityId: SCALE, before: expect.anything(), after: expect.anything() }));
  });
  it('rejects a change to a scale referenced by snapshots (409)', async () => {
    const { svc, prisma, audit } = setup({ snapshots: 3 });
    await expect(svc.put(body({ bands: [b('A', '60', '100'), b('F', '0', '59.99', true)] }) as any, ADMIN)).rejects.toMatchObject({ status: 409 });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });
  it('creates a new version instead when new_version=true, leaving the old scale untouched', async () => {
    const { svc, tx, audit } = setup({ snapshots: 3 });
    const out = await svc.put(body({ new_version: true, bands: [b('A', '60', '100'), b('F', '0', '59.99', true)] }) as any, ADMIN);
    expect(out.id).toBe('new');
    expect(tx.gradingScale.create).toHaveBeenCalled();
    expect(tx.gradeBand.deleteMany).not.toHaveBeenCalled();
    expect(tx.gradingScale.updateMany).toHaveBeenCalled(); // old active scale deactivated
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'grading_scale.new_version' }));
  });
  it('allows an unchanged scale (e.g. toggling active) even when snapshots exist', async () => {
    const { svc, tx } = setup({ snapshots: 3 });
    await svc.put(body({ is_active: true }) as any, ADMIN);
    expect(tx.gradingScale.create).not.toHaveBeenCalled();
  });
  it('creating a scale needs session_id', async () => {
    const { svc } = setup();
    await expect(svc.put(body({ id: undefined }) as any, ADMIN)).rejects.toMatchObject({ status: 422 });
  });
});
