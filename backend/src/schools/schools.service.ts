import { Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { ApiError } from '../common/errors/api-error';
import { paginate, PaginationQuery, skipTake } from '../common/http/pagination';
import { RequestContext } from '../tenancy/request-context';
import { SystemTx } from '../tenancy/system-tx';
import { StaffAccountService, toStaffUser } from '../staff/staff-account.service';
import { AdminCreateDto } from '../staff/staff.dto';
import { toSchoolDto } from './school.mapper';
import { SchoolCreateDto, SchoolListQuery, SchoolUpdateDto } from './schools.dto';

/** Names the field, so that the app can tell it from an email that is taken. */
const nameTaken = () => ApiError.conflict('A school with this name already exists', [{ field: 'name', code: 'taken', message: 'A school with this name already exists' }]);

export interface Actor { id?: string | null; role?: string | null; name?: string | null }

/**
 * Platform side of schools: only the super admin routes and the create-school script reach it. It runs under SystemTx
 * (schools are platform rows and a super admin has no school of its own), and routes are @Roles('super_admin').
 */
@Injectable()
export class SchoolsService {
  constructor(private readonly sys: SystemTx, private readonly ctx: RequestContext, private readonly accounts: StaffAccountService, private readonly audit: AuditService) {}

  /** The audit and transaction helpers need a request store; scripts and jobs have none, so open one. */
  private scoped<T>(fn: () => Promise<T>): Promise<T> { return this.ctx.store() ? fn() : this.ctx.run('internal', fn); }
  private actorOpt(actor?: Actor) { return actor ? { actor } : {}; }

  createSchool(dto: SchoolCreateDto, actor?: Actor) {
    return this.scoped(() => this.sys.run(async (db) => {
      const dup = await db.school.findFirst({ where: { name: { equals: dto.name, mode: 'insensitive' }, deletedAt: null } });
      if (dup) throw nameTaken();
      const school = await db.school.create({ data: { name: dto.name } });
      const settings = await db.schoolSettings.create({ data: { schoolId: school.id, defaultLanguage: dto.default_language ?? 'en' } });
      await this.accounts.create(db, {
        schoolId: school.id, role: 'admin', name: dto.first_admin.name, email: dto.first_admin.email, phone: dto.first_admin.phone,
        preferredLanguage: dto.first_admin.preferred_language ?? dto.default_language, temporaryPassword: dto.first_admin.temporary_password,
      }, async () => {
        // Inside the account's compensation window: if this audit row fails, the new login is disabled again.
        await this.audit.log('school.create', 'school', school.id, { after: { name: school.name, default_language: settings.defaultLanguage, first_admin: dto.first_admin.email, invite: !dto.first_admin.temporary_password } }, { schoolId: school.id, ...this.actorOpt(actor) });
      });
      return toSchoolDto(school, settings);
    }));
  }

  listSchools(q: SchoolListQuery) {
    return this.sys.run(async (db) => {
      const where = { deletedAt: null };
      const [rows, total] = await Promise.all([db.school.findMany({ where, include: { settings: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }], ...skipTake(q) }), db.school.count({ where })]);
      return paginate(rows.map((s: any) => toSchoolDto(s, s.settings)), total, q);
    });
  }

  private async find(db: any, id: string) {
    const s = await db.school.findFirst({ where: { id, deletedAt: null }, include: { settings: true } });
    if (!s) throw ApiError.notFound('School not found');
    return s;
  }

  getSchool(id: string) { return this.sys.run(async (db) => { const s = await this.find(db, id); return toSchoolDto(s, s.settings); }); }

  updateSchool(id: string, dto: SchoolUpdateDto) {
    return this.sys.run(async (db) => {
      const cur = await this.find(db, id);
      if (dto.name && dto.name.toLowerCase() !== cur.name.toLowerCase()) {
        const dup = await db.school.findFirst({ where: { name: { equals: dto.name, mode: 'insensitive' }, deletedAt: null, id: { not: id } } });
        if (dup) throw nameTaken();
      }
      const school = await db.school.update({ where: { id }, data: { ...(dto.name !== undefined ? { name: dto.name } : {}), ...(dto.is_active !== undefined ? { isActive: dto.is_active } : {}) } });
      const settings = dto.default_language !== undefined
        ? await db.schoolSettings.update({ where: { schoolId: id }, data: { defaultLanguage: dto.default_language } })
        : cur.settings;
      await this.audit.log(dto.is_active === false ? 'school.deactivate' : 'school.update', 'school', id,
        { before: { name: cur.name, is_active: cur.isActive, default_language: cur.settings?.defaultLanguage }, after: { name: school.name, is_active: school.isActive, default_language: settings?.defaultLanguage } }, { schoolId: id });
      return toSchoolDto(school, settings);
    });
  }

  /** Scanner device login for the gate (script use; there is no HTTP route for it in the contract). */
  addGate(schoolId: string, g: { name: string; email: string; password: string }, actor?: Actor) {
    return this.scoped(() => this.sys.run(async (db) => {
      await this.find(db, schoolId);
      const gate = await this.accounts.create(db, { schoolId, role: 'gate', name: g.name, email: g.email, temporaryPassword: g.password });
      await this.audit.log('staff.create', 'staff', gate.authUserId, { after: { name: gate.name, email: gate.email, role: 'gate' } }, { schoolId, ...this.actorOpt(actor) });
      return toStaffUser(gate);
    }));
  }

  listAdmins(schoolId: string, q: PaginationQuery) {
    return this.sys.run(async (db) => {
      await this.find(db, schoolId);
      const where = { schoolId, role: 'admin', deletedAt: null };
      const [rows, total] = await Promise.all([db.staffProfile.findMany({ where, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], ...skipTake(q) }), db.staffProfile.count({ where })]);
      return paginate(rows.map(toStaffUser), total, q);
    });
  }

  /** Only for admins: a school's teachers get their passwords from its admin. */
  setAdminPassword(schoolId: string, adminId: string, password: string) {
    return this.sys.run(async (db) => {
      await this.find(db, schoolId);
      const admin = await db.staffProfile.findFirst({ where: { schoolId, authUserId: adminId, role: 'admin', deletedAt: null } });
      if (!admin) throw ApiError.notFound('Admin not found');
      await this.audit.log('staff.password_reset', 'staff', admin.authUserId, { after: { name: admin.name, role: 'admin' } }, { schoolId });
      await this.accounts.setPassword(admin.authUserId, password); // last: when it fails, the log says nothing
      return toStaffUser(admin);
    });
  }

  addAdmin(schoolId: string, dto: AdminCreateDto) {
    return this.sys.run(async (db) => {
      const s = await this.find(db, schoolId);
      const admin = await this.accounts.create(db, {
        schoolId, role: 'admin', name: dto.name, email: dto.email, phone: dto.phone, preferredLanguage: dto.preferred_language ?? s.settings?.defaultLanguage, temporaryPassword: dto.temporary_password,
      });
      await this.audit.log('staff.create', 'staff', admin.authUserId, { after: { name: admin.name, email: admin.email, role: 'admin', phone: admin.phone, invite: !dto.temporary_password } }, { schoolId });
      return toStaffUser(admin);
    });
  }
}
