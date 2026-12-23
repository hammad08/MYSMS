import { Injectable } from '@nestjs/common';
import { ApiError } from '../common/errors/api-error';
import type { Tx } from '../tenancy/prisma-client';
import {
  AdmissionFormatSettings, counterYear, DEFAULT_FORMAT, FormatPart, parseAdmissionNo, partsFromSettings, renderAdmissionNo,
} from './admission-format';

export interface AdmissionPreview { next: string; year: number; example_after: string[]; counter: number }

const MAX_SKIPS = 200;

/**
 * Admission numbers. The counter lives in admission_counters (one row per school and year) and is incremented with a single
 * INSERT ... ON CONFLICT DO UPDATE ... RETURNING, so the row lock serialises concurrent creators and each gets a different
 * value. The counter never goes down (trigger) and rows are never deleted (no grant), so a number of a deleted student is
 * not handed out again. All methods take the caller's transaction: the increment commits or rolls back with the student.
 */
@Injectable()
export class AdmissionNumberService {
  async format(tx: Tx): Promise<{ settings: AdmissionFormatSettings; parts: FormatPart[] }> {
    const s = await tx.schoolSettings.findFirst({ where: { deletedAt: null }, select: { admissionPrefix: true, admissionIncludeYear: true, admissionDigits: true } });
    const settings: AdmissionFormatSettings = s
      ? { prefix: s.admissionPrefix, includeYear: s.admissionIncludeYear, digits: s.admissionDigits }
      : DEFAULT_FORMAT;
    return { settings, parts: partsFromSettings(settings) };
  }

  /** Assigns and returns the next free number for the year. Call inside the transaction that inserts the student. */
  async generate(tx: Tx, schoolId: string, year: number): Promise<string> {
    const { parts } = await this.format(tx);
    const key = counterYear(parts, year);
    for (let i = 0; i < MAX_SKIPS; i++) {
      const rows = await tx.$queryRaw<{ last_value: number }[]>`
        INSERT INTO admission_counters (school_id, year, last_value) VALUES (${schoolId}::uuid, ${key}, 1)
        ON CONFLICT (school_id, year) DO UPDATE SET last_value = admission_counters.last_value + 1
        RETURNING last_value`;
      const candidate = renderAdmissionNo(parts, year, rows[0].last_value);
      // A hand-typed number that does not follow the format can still be in the way (deleted students count too).
      const taken = await tx.student.findFirst({ where: { admissionNo: candidate }, select: { id: true } });
      if (!taken) return candidate;
    }
    throw ApiError.conflict('Could not find a free admission number; check the admission number format');
  }

  /** A typed or imported number in the school's format moves the counter forward so a generated number never clashes. */
  async noteManual(tx: Tx, schoolId: string, admissionNo: string): Promise<void> {
    const { parts } = await this.format(tx);
    const p = parseAdmissionNo(parts, admissionNo);
    if (!p) return;
    await tx.$executeRaw`
      INSERT INTO admission_counters (school_id, year, last_value) VALUES (${schoolId}::uuid, ${p.year}, ${p.seq})
      ON CONFLICT (school_id, year) DO UPDATE SET last_value = GREATEST(admission_counters.last_value, EXCLUDED.last_value)`;
  }

  /** noteManual and generate for many students at once: `manual` are the typed numbers, `count` how many more are needed. */
  async reserveMany(tx: Tx, schoolId: string, year: number, manual: string[], count: number): Promise<string[]> {
    const { parts } = await this.format(tx);
    const highest = new Map<number, number>();
    for (const no of manual) { const p = parseAdmissionNo(parts, no); if (p) highest.set(p.year, Math.max(p.seq, highest.get(p.year) ?? 0)); }
    for (const [y, seq] of [...highest].sort((a, b) => a[0] - b[0])) {
      await tx.$executeRaw`
        INSERT INTO admission_counters (school_id, year, last_value) VALUES (${schoolId}::uuid, ${y}, ${seq})
        ON CONFLICT (school_id, year) DO UPDATE SET last_value = GREATEST(admission_counters.last_value, EXCLUDED.last_value)`;
    }
    const key = counterYear(parts, year), typed = new Set(manual), out: string[] = [];
    for (let i = 0; out.length < count && i < MAX_SKIPS; i++) {
      const n = count - out.length;
      const rows = await tx.$queryRaw<{ last_value: number }[]>`
        INSERT INTO admission_counters (school_id, year, last_value) VALUES (${schoolId}::uuid, ${key}, ${n})
        ON CONFLICT (school_id, year) DO UPDATE SET last_value = admission_counters.last_value + ${n}
        RETURNING last_value`;
      const candidates = Array.from({ length: n }, (_, k) => renderAdmissionNo(parts, year, rows[0].last_value - n + 1 + k));
      const taken = new Set((await tx.student.findMany({ where: { admissionNo: { in: candidates } }, select: { admissionNo: true } })).map((s) => s.admissionNo));
      out.push(...candidates.filter((c) => !taken.has(c) && !typed.has(c)));
    }
    if (out.length < count) throw ApiError.conflict('Could not find enough free admission numbers; check the admission number format');
    return out;
  }

  /** Read only: what the next number would be. Does not touch the counter. */
  async preview(tx: Tx, year: number): Promise<AdmissionPreview> {
    const { parts } = await this.format(tx);
    const key = counterYear(parts, year);
    const row = await tx.admissionCounter.findFirst({ where: { year: key }, select: { lastValue: true } });
    const counter = row?.lastValue ?? 0;
    const candidates = Array.from({ length: MAX_SKIPS }, (_, i) => renderAdmissionNo(parts, year, counter + 1 + i));
    const existing = new Set((await tx.student.findMany({ where: { admissionNo: { in: candidates } }, select: { admissionNo: true } })).map((s) => s.admissionNo));
    const free = candidates.filter((c) => !existing.has(c));
    return { next: free[0], year, example_after: free.slice(1, 3), counter };
  }
}
