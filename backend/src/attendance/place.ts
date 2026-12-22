import type { Tx } from '../tenancy/prisma-client';
import type { Source, Status } from './attendance.dto';
import { fromDb, toDb } from './dates';
import type { EntryRow } from './entry.view';

export interface NewEntry { clientUuid: string; enrollmentId: string; sectionId: string; date: string; status: Status; source: Source; markedAt: Date }
export type Placed =
  | { kind: 'accepted'; row: EntryRow }
  | { kind: 'duplicate'; row: EntryRow; reason: 'same_client_uuid' | 'already_marked' }
  | { kind: 'conflict'; row: EntryRow }
  /** The phone used one id for two different entries. Nothing is stored for the second. */
  | { kind: 'reused_id' };

export interface Actor { schoolId: string; userId: string; name: string | null }

const keyOf = (enrollmentId: string, date: string) => `${enrollmentId}:${date}`;
const attended = (s: string) => s === 'present' || s === 'late';

/**
 * The one place that writes entries, for scans, manual saves, reviews and sync. The first entry of a day stays:
 *  - the same client_uuid again is harmless, so a phone may repeat a sync it is unsure about;
 *  - the same status again is a duplicate, and so is a later scan of a child who is already in school (present, then "late" at 09:10);
 *  - a different status is a conflict: stored once for staff to look at, never applied.
 * The insert skips taken days and ids in the database, then the rows are read back, so two phones saving at the same moment
 * get the same answer as two phones saving one after the other. Results follow the order of `items`.
 */
export async function placeEntries(db: Tx, actor: Actor, items: NewEntry[], opts: { recordConflicts: boolean }): Promise<Placed[]> {
  if (!items.length) return [];
  const uuids = items.map((i) => i.clientUuid);
  const known = new Set((await db.attendance.findMany({ where: { clientUuid: { in: uuids } }, select: { clientUuid: true } })).map((r) => r.clientUuid));

  // Earliest first, so within one upload the first scan of the day is the one that stays.
  const order = items.map((_, i) => i).sort((a, b) => items[a].markedAt.getTime() - items[b].markedAt.getTime() || a - b);
  const seenId = new Set<string>(), firstOfDay = new Set<number>(), seenDay = new Set<string>();
  for (const i of order) {
    const it = items[i], day = keyOf(it.enrollmentId, it.date);
    if (known.has(it.clientUuid) || seenId.has(it.clientUuid)) continue;
    seenId.add(it.clientUuid);
    if (seenDay.has(day)) continue;
    seenDay.add(day);
    firstOfDay.add(i);
  }
  // Inserted in a fixed order, so two uploads with the same children wait for each other instead of deadlocking.
  const fresh = [...firstOfDay].map((i) => items[i]).sort((a, b) => keyOf(a.enrollmentId, a.date).localeCompare(keyOf(b.enrollmentId, b.date)));
  if (fresh.length) {
    await db.attendance.createMany({
      data: fresh.map((f) => ({
        schoolId: actor.schoolId, enrollmentId: f.enrollmentId, sectionId: f.sectionId, date: toDb(f.date), status: f.status, source: f.source,
        markedAt: f.markedAt, markedBy: actor.userId, markedByName: actor.name, clientUuid: f.clientUuid,
      })),
      skipDuplicates: true,
    });
  }

  const rows = await db.attendance.findMany({
    where: { OR: [{ clientUuid: { in: uuids } }, { enrollmentId: { in: [...new Set(items.map((i) => i.enrollmentId))] }, date: { in: [...new Set(items.map((i) => i.date))].map(toDb) } }] },
  });
  const byId = new Map(rows.map((r) => [r.clientUuid, r])), byDay = new Map(rows.map((r) => [keyOf(r.enrollmentId, fromDb(r.date)), r]));
  const conflicts: { it: NewEntry; row: EntryRow }[] = [];
  const out = items.map((it, i): Placed => {
    const mine = byId.get(it.clientUuid), day = byDay.get(keyOf(it.enrollmentId, it.date));
    if (mine) {
      if (mine.id !== day?.id) return { kind: 'reused_id' };
      return firstOfDay.has(i) && !known.has(it.clientUuid) ? { kind: 'accepted', row: mine } : { kind: 'duplicate', row: mine, reason: 'same_client_uuid' };
    }
    if (!day) return { kind: 'reused_id' };
    const laterScan = it.source === 'qr' && attended(day.status) && it.markedAt >= day.markedAt;
    if (day.status === it.status || laterScan) return { kind: 'duplicate', row: day, reason: 'already_marked' };
    conflicts.push({ it, row: day });
    return { kind: 'conflict', row: day };
  });
  if (opts.recordConflicts && conflicts.length) {
    // The same disagreement is listed once while it is open, however often a form is saved again.
    const key = (attendanceId: string, status: string, source: string) => `${attendanceId}:${status}:${source}`;
    const open = new Set((await db.attendanceConflict.findMany({ where: { attendanceId: { in: conflicts.map((c) => c.row.id) }, resolvedAt: null } })).map((c) => key(c.attendanceId, c.rejectedStatus, c.rejectedSource)));
    const unseen = conflicts.filter(({ it, row }) => { const k = key(row.id, it.status, it.source); return !open.has(k) && !!open.add(k); });
    await db.attendanceConflict.createMany({
      data: unseen.map(({ it, row }) => ({
        schoolId: actor.schoolId, attendanceId: row.id, clientUuid: it.clientUuid, rejectedStatus: it.status, rejectedSource: it.source, rejectedAt: it.markedAt, rejectedBy: actor.userId,
      })),
      skipDuplicates: true,
    });
  }
  return out;
}
