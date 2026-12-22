import { existsSync } from 'fs';
import { join } from 'path';
import { createTestDb, TestDb } from './harness';
import { createPrismaHarness } from './prisma-harness';

const generated = existsSync(join(__dirname, '..', '..', 'prisma', 'generated', 'client', 'index.js'));
(generated ? describe : describe.skip)('prisma client over PGlite', () => {
  let t: TestDb;
  let h: Awaited<ReturnType<typeof createPrismaHarness>>;
  beforeAll(async () => { t = await createTestDb(); h = await createPrismaHarness(t, 54391); });
  afterAll(async () => { await h.close(); await t.close(); });

  it('creates and reads rows per school and isolates them', async () => {
    const a = await t.createSchool('A');
    const b = await t.createSchool('B');
    const year = await h.scoped(a, 'admin', (tx) => tx.academicYear.create({ data: { schoolId: a, name: '2026', startDate: new Date('2026-04-01'), endDate: new Date('2027-03-31') } }));
    await h.scoped(a, 'admin', (tx) => tx.class.create({ data: { schoolId: a, academicYearId: year.id, name: 'Class 1' } }));
    expect(await h.scoped(a, 'admin', (tx) => tx.class.count())).toBe(1);
    expect(await h.scoped(b, 'admin', (tx) => tx.class.count())).toBe(0);
    expect(await h.scoped(null, null, (tx) => tx.class.count())).toBe(0);
    await expect(h.scoped(b, 'admin', (tx) => tx.class.create({ data: { schoolId: a, academicYearId: year.id, name: 'x' } }))).rejects.toThrow();
  });

  it('school settings defaults come back typed', async () => {
    const s = await t.createSchool('C');
    const row = await h.scoped(s, 'admin', (tx) => tx.schoolSettings.create({ data: { schoolId: s } }));
    expect(row.passMarkPreset).toBe(33);
    expect(row.weeklyOff).toBe(0);
  });
});
