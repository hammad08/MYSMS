import { Injectable } from '@nestjs/common';
import { toCsv } from '../attendance-reports/csv';
import { AuditService } from '../audit/audit.service';
import { FieldEncryptionService } from '../common/crypto/field-encryption.service';
import { HashService } from '../common/crypto/hash.service';
import { ApiError } from '../common/errors/api-error';
import { GuardiansService } from '../students/guardians.service';
import { StudentsService } from '../students/students.service';
import type { Prisma, Tx } from '../tenancy/prisma-client';
import { RequestContext } from '../tenancy/request-context';
import { TenantTx } from '../tenancy/tenant-tx';
import { ImportCommitDto } from './imports.dto';
import { changesOf, leavesRoll, OnExisting, PlannedRow, planRows, sectionsOf } from './planner';
import { RawRow, readRows, RowError } from './rows';
import { buildTemplate } from './template';

export interface UploadedExcel { originalname: string; buffer: Buffer }

const ROWS_AAD = 'import_jobs.rows';
/** A preview older than this is about a school that may have changed, and its rows are deleted. */
const KEEP_MS = 24 * 3_600_000;
const SAMPLE = 10;
/** 3000 rows with changes take longer than an ordinary request may. */
const COMMIT_TIMEOUT_MS = 120_000;

/** What the preview said about each row: an error, a new student, or the id of a student the school has. */
type Verdict = 'error' | 'new' | string;
interface Kept { yearId: string; rows: RawRow[]; verdicts: Verdict[] }
const verdict = (r: PlannedRow): Verdict => (r.errors.length ? 'error' : r.existing?.id ?? 'new');

@Injectable()
export class ImportsService {
  constructor(
    private readonly tx: TenantTx,
    private readonly ctx: RequestContext,
    private readonly students: StudentsService,
    private readonly guardians: GuardiansService,
    private readonly enc: FieldEncryptionService,
    private readonly hash: HashService,
    private readonly audit: AuditService,
  ) {}

  template(): Promise<Uint8Array> {
    return this.tx.run(async (db) => {
      const year = await db.academicYear.findFirst({ where: { isCurrent: true, deletedAt: null } });
      return buildTemplate((year ? await sectionsOf(db, year.id) : []).map((s) => ({ className: s.className, sectionName: s.name })));
    });
  }

  async preview(file: UploadedExcel | undefined) {
    if (!file?.buffer?.length) throw ApiError.validation([{ field: 'file', code: 'required', message: 'Choose an Excel file (.xlsx)' }]);
    const raw = readRows(file.buffer), fileName = cleanFileName(file.originalname);
    return this.tx.run(async (db) => {
      const auth = this.ctx.auth!, schoolId = auth.schoolId!;
      const year = await this.currentYear(db);
      const rows = await this.plan(db, raw, 'update', year.id);
      const errors = rows.flatMap((r) => r.errors), ready = rows.filter((r) => verdict(r) === 'new'), existing = rows.filter((r) => !r.errors.length && r.existing);
      await db.importJob.updateMany({ where: { rowsEnc: { not: null }, createdAt: { lt: new Date(Date.now() - KEEP_MS) } }, data: { rowsEnc: null } });
      const kept: Kept = { yearId: year.id, rows: raw, verdicts: rows.map(verdict) };
      const job = await db.importJob.create({ data: {
        schoolId, fileName, totalRows: rows.length, errorRows: rows.length - ready.length - existing.length, errors: errors as unknown as Prisma.InputJsonValue,
        rowsEnc: this.enc.encrypt(JSON.stringify(kept), ROWS_AAD), createdBy: auth.userId, createdByName: (auth.displayName ?? auth.email)?.slice(0, 120) ?? null,
      } });
      return {
        import_job_id: job.id, file_name: fileName, total_rows: rows.length, ready_rows: ready.length, error_rows: job.errorRows, existing_rows: existing.length,
        generated_admission_rows: ready.filter((r) => !r.dto.admission_no).length, errors, sample_ready: ready.slice(0, SAMPLE).map(rowView), existing: existing.map(rowView),
      };
    });
  }

  /**
   * Imports what the preview showed, in one transaction: all of it or nothing. Everything is checked again first, because the school may
   * have changed since. A repeated request for a finished import (the first answer got lost) gets the same answer and adds nobody twice.
   */
  async commit(dto: ImportCommitDto) {
    let started = false;
    try {
      return await this.tx.run(async (db) => {
        await db.$queryRaw`SELECT id FROM import_jobs WHERE id = ${dto.import_job_id}::uuid FOR UPDATE`;
        const job = await this.load(db, dto.import_job_id);
        if (job.status === 'committed') return jobView(job);
        if (!job.rowsEnc || job.createdAt.getTime() < Date.now() - KEEP_MS) throw ApiError.conflict('This preview is older than a day. Upload the file again');
        if (dto.only_valid_rows === false && job.errorRows) throw ApiError.validation((job.errors as unknown as RowError[]).map(detail), 'Some rows have errors, so nothing was imported');
        started = true;

        await this.students.lockForImport(db);
        const kept = JSON.parse(this.enc.decrypt(job.rowsEnc, ROWS_AAD)) as Kept, year = await this.currentYear(db);
        if (year.id !== kept.yearId) throw ApiError.conflict('The current session was changed after the preview. Upload the file again');
        const rows = await this.plan(db, kept.rows, dto.on_existing, year.id);
        const wanted = rows.filter((_r, i) => kept.verdicts[i] !== 'error');
        const changed = rows.filter((r, i) => kept.verdicts[i] !== 'error' && verdict(r) !== kept.verdicts[i]);
        if (changed.length) {
          throw ApiError.conflict('Some rows no longer fit the students in the app, so nothing was imported. Upload the file again',
            changed.flatMap((r) => (r.errors.length ? r.errors : [{ row: r.raw.row, column: 'Student Name', code: 'changed', message: 'This student was added or removed after the preview', detail: null }]).map(detail)));
        }

        const existing = wanted.filter((r) => r.existing), fresh = wanted.filter((r) => !r.existing);
        const updated = dto.on_existing === 'update' ? await this.updateExisting(db, existing, year.id) : 0;
        await this.students.createMany(db, year, fresh.map((r) => r.dto));
        const done = await db.importJob.update({ where: { id: job.id }, data: {
          status: 'committed', committedAt: new Date(), rowsEnc: null, createdRows: fresh.length, updatedRows: updated, skippedRows: existing.length - updated,
        } });
        await this.audit.log('students.import', 'import_job', job.id, { after: { file_name: job.fileName, created: fresh.length, updated, skipped: existing.length - updated, errors: job.errorRows } });
        return jobView(done);
      }, { timeoutMs: COMMIT_TIMEOUT_MS });
    } catch (e) {
      // Everything was rolled back. The rows are kept, so the same import can be tried again.
      if (started) await this.tx.run((db) => db.importJob.updateMany({ where: { id: dto.import_job_id, status: 'previewed' }, data: { status: 'failed' } })).catch(() => undefined);
      throw e;
    }
  }

  job(id: string) { return this.tx.run(async (db) => jobView(await this.load(db, id))); }

  errorsCsv(id: string) {
    return this.tx.run(async (db) => {
      const errors = (await this.load(db, id)).errors as unknown as RowError[];
      return toCsv(['Row', 'Column', 'Problem'], errors.map((e) => [e.row, e.column, e.message]));
    });
  }

  // ------------------------------------------------------------------ helpers

  /** Through StudentsService.update, so permission, family links and the activity log follow the same rules as in the app. */
  private async updateExisting(db: Tx, rows: PlannedRow[], yearId: string): Promise<number> {
    const todo = rows.flatMap((r) => { const patch = changesOf(r); return patch ? [{ r, patch }] : []; });
    // Free the roll numbers first: two students of the file may swap theirs.
    const leaving = todo.filter(({ r }) => leavesRoll(r)).map(({ r }) => r.existing!.id);
    if (leaving.length) await db.enrollment.updateMany({ where: { studentId: { in: leaving }, academicYearId: yearId, deletedAt: null }, data: { rollNo: null } });
    for (const { r, patch } of todo) await this.students.update(r.existing!.id, patch);
    return todo.length;
  }

  private plan(db: Tx, raw: RawRow[], mode: OnExisting, yearId: string) {
    return planRows(db, raw, mode, {
      yearId, cnicHash: (cnic) => this.hash.cnicHash(cnic),
      stopped: async (tx, numbers) => new Set((await this.guardians.stoppedNumbers(tx, numbers)).keys()),
    });
  }

  private async currentYear(db: Tx) {
    const year = await db.academicYear.findFirst({ where: { isCurrent: true, deletedAt: null }, select: { id: true, startDate: true } });
    if (!year) throw ApiError.conflict('There is no current academic session; create one first');
    return year;
  }

  private async load(db: Tx, id: string) {
    const job = await db.importJob.findFirst({ where: { id } });
    if (!job) throw ApiError.notFound('Import not found');
    return job;
  }
}

const detail = (e: RowError) => ({ field: `row ${e.row}: ${e.column}`, code: e.code, message: e.message });

const rowView = (r: PlannedRow) => ({
  row: r.raw.row, admission_no: r.existing?.admissionNo ?? r.dto.admission_no ?? null, name: r.dto.name, class: r.section!.className, section: r.section!.name,
  will_generate_admission_no: !r.existing && !r.dto.admission_no, existing_student_id: r.existing?.id ?? null,
});

const jobView = (j: Prisma.ImportJobGetPayload<object>) => ({
  id: j.id, file_name: j.fileName, status: j.status, total_rows: j.totalRows, created_rows: j.createdRows, updated_rows: j.updatedRows, skipped_rows: j.skippedRows,
  error_rows: j.errorRows, created_by: j.createdBy, created_at: j.createdAt.toISOString(), committed_at: j.committedAt?.toISOString() ?? null,
});

/** Multer reads the name as Latin-1; phones send UTF-8, so an Urdu name would be unreadable. */
function cleanFileName(raw: string): string {
  const utf8 = Buffer.from(raw, 'latin1').toString('utf8'), name = /^[\u0000-\u00ff]*$/.test(raw) && !utf8.includes('\ufffd') ? utf8 : raw; // eslint-disable-line no-control-regex
  return name.replace(/^.*[\\/]/, '').replace(/\p{C}/gu, '').trim().slice(0, 200) || 'students.xlsx';
}
