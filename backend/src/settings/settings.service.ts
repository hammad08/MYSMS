import { Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { ApiError } from '../common/errors/api-error';
import { assertUnchanged } from '../common/http/changes';
import { RequestContext } from '../tenancy/request-context';
import { SystemTx } from '../tenancy/system-tx';
import { TenantTx } from '../tenancy/tenant-tx';
import type { Tx } from '../tenancy/prisma-client';
import { hhmmToTime, timeToHHMM, toSchoolDto } from '../schools/school.mapper';
import { AdmissionNumberingDto, SchoolSettingsUpdateDto, AttendanceSettingsDto } from './settings.dto';

export const PASS_MARK_PRESETS = [33, 40, 50] as const;
export type PassMarkPreset = (typeof PASS_MARK_PRESETS)[number];

@Injectable()
export class SettingsService {
  constructor(private readonly tx: TenantTx, private readonly sys: SystemTx, private readonly ctx: RequestContext, private readonly audit: AuditService) {}

  private get schoolId() { return this.ctx.auth!.schoolId!; }

  /** The school's settings row, created with defaults if a school was inserted without one. */
  private async settings(db: Tx) {
    return (await db.schoolSettings.findFirst({ where: { schoolId: this.schoolId } })) ?? db.schoolSettings.create({ data: { schoolId: this.schoolId } });
  }

  private async school(db: Tx) {
    const s = await db.school.findFirst({ where: { id: this.schoolId, deletedAt: null } });
    if (!s) throw ApiError.notFound('School not found');
    return s;
  }

  getSchool() { return this.tx.run(async (db) => toSchoolDto(await this.school(db), await this.settings(db))); }

  /**
   * A school admin may rename their own school, but the schools table is a platform table (admins can only read their row),
   * so this one write runs under SystemTx. The school id comes from the verified token, never from the request, and only
   * name and language can change here (is_active stays with the super admin).
   */
  updateSchool(dto: SchoolSettingsUpdateDto) {
    const schoolId = this.schoolId;
    return this.sys.run(async (db) => {
      const cur = await db.school.findFirst({ where: { id: schoolId, deletedAt: null } });
      if (!cur) throw ApiError.notFound('School not found');
      const curSet = (await db.schoolSettings.findFirst({ where: { schoolId } })) ?? await db.schoolSettings.create({ data: { schoolId } });
      assertUnchanged(dto.base, { name: cur.name, default_language: curSet.defaultLanguage }, dto);
      const school = dto.name !== undefined ? await db.school.update({ where: { id: schoolId }, data: { name: dto.name } }) : cur;
      const set = dto.default_language !== undefined ? await db.schoolSettings.update({ where: { id: curSet.id }, data: { defaultLanguage: dto.default_language } }) : curSet;
      await this.audit.log('settings.school_update', 'school', schoolId, { before: { name: cur.name, default_language: curSet.defaultLanguage }, after: { name: school.name, default_language: set.defaultLanguage } }, { schoolId });
      return toSchoolDto(school, set);
    });
  }

  // ---------------------------------------------------------------- admission numbering
  private numbering(s: any) { return { prefix: s.admissionPrefix ? (s.admissionPrefix as string) : null, include_year: s.admissionIncludeYear as boolean, digits: s.admissionDigits as number }; }

  getAdmissionNumbering() { return this.tx.run(async (db) => this.numbering(await this.settings(db))); }

  putAdmissionNumbering(dto: AdmissionNumberingDto) {
    return this.tx.run(async (db) => {
      const cur = await this.settings(db);
      assertUnchanged(dto.base, this.numbering(cur), { ...dto, prefix: dto.prefix || null });
      const next = await db.schoolSettings.update({ where: { id: cur.id }, data: { admissionPrefix: dto.prefix ?? '', admissionIncludeYear: dto.include_year, admissionDigits: dto.digits } });
      await this.audit.log('settings.admission_numbering', 'school_settings', cur.id, { before: this.numbering(cur), after: this.numbering(next) });
      return this.numbering(next);
    });
  }

  // ---------------------------------------------------------------- attendance settings
  private att(s: any) { return { late_cutoff: timeToHHMM(s.lateCutoff), weekly_off: [...(s.weeklyOffDays as number[])].sort((a, b) => a - b) }; }

  getAttendance() { return this.tx.run(async (db) => this.att(await this.settings(db))); }

  putAttendance(dto: AttendanceSettingsDto) {
    return this.tx.run(async (db) => {
      const cur = await this.settings(db);
      const days = [...dto.weekly_off].sort((a, b) => a - b);
      assertUnchanged(dto.base, this.att(cur), { late_cutoff: dto.late_cutoff, weekly_off: days });
      const next = await db.schoolSettings.update({ where: { id: cur.id }, data: { lateCutoff: hhmmToTime(dto.late_cutoff), weeklyOffDays: days, weeklyOff: days[0] ?? 0 } });
      await this.audit.log('settings.attendance', 'school_settings', cur.id, { before: this.att(cur), after: this.att(next) });
      return this.att(next);
    });
  }

  // ---------------------------------------------------------------- grading preset (the grading task owns the bands and /grading routes)
  getPassMarkPreset(): Promise<PassMarkPreset> { return this.tx.run(async (db) => (await this.settings(db)).passMarkPreset as PassMarkPreset); }

  async setPassMarkPreset(preset: number): Promise<PassMarkPreset> {
    if (!(PASS_MARK_PRESETS as readonly number[]).includes(preset)) throw ApiError.validation([{ field: 'preset', code: 'invalid', message: 'Preset must be 33, 40 or 50' }]);
    return this.tx.run(async (db) => {
      const cur = await this.settings(db);
      if (cur.passMarkPreset !== preset) {
        await db.schoolSettings.update({ where: { id: cur.id }, data: { passMarkPreset: preset } });
        await this.audit.log('settings.pass_mark_preset', 'school_settings', cur.id, { before: { pass_mark_preset: cur.passMarkPreset }, after: { pass_mark_preset: preset } });
      }
      return preset as PassMarkPreset;
    });
  }
}
