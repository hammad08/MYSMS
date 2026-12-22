import { Injectable } from '@nestjs/common';
import * as argon2 from 'argon2';
import { randomBytes } from 'crypto';
import { PrismaService } from '../auth/prisma.service';
import { ARGON_OPTS } from '../auth/auth.service';
import { conflict, notFound, validation } from '../auth/errors';
import type { AssignmentDto, ListUsersQuery, UserCreateDto, UserUpdateDto } from './users.dto';

const toUser = (u: any) => ({
  id: u.id, name: u.name, email: u.email ?? undefined, phone: u.phone ?? undefined, role: u.role, is_active: u.is_active,
});

function tempPassword(): string {
  // 12 chars, unambiguous alphabet, always mixed case + digit.
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const bytes = randomBytes(12);
  let s = '';
  for (let i = 0; i < 9; i++) s += alphabet[bytes[i] % alphabet.length];
  return `${s}${'ABCDEFGHJK'[bytes[9] % 10]}${'abcdefghij'[bytes[10] % 10]}${2 + (bytes[11] % 8)}`;
}

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async list(q: ListUsersQuery) {
    const where: Record<string, unknown> = {};
    if (q.role) where.role = q.role;
    if (q.q) where.OR = [
      { name: { contains: q.q, mode: 'insensitive' } },
      { email: { contains: q.q, mode: 'insensitive' } },
      { phone: { contains: q.q } },
    ];
    const [rows, total] = await Promise.all([
      this.prisma.user.findMany({ where, orderBy: { name: 'asc' }, skip: (q.page - 1) * q.page_size, take: q.page_size }),
      this.prisma.user.count({ where }),
    ]);
    return { data: rows.map(toUser), meta: { page: q.page, page_size: q.page_size, total } };
  }

  async create(actorId: string, dto: UserCreateDto) {
    if (!dto.email && !dto.phone) throw validation('email or phone is required to log in', [{ field: 'email', message: 'email or phone is required' }]);
    if (dto.role === 'teacher' && !dto.employee_no) throw validation('employee_no is required for teachers', [{ field: 'employee_no', message: 'required for teachers' }]);
    const password_hash = await argon2.hash(dto.password, ARGON_OPTS);
    try {
      const user = await this.prisma.$transaction(async (tx: any) => {
        const u = await tx.user.create({
          data: { name: dto.name, email: dto.email?.toLowerCase(), phone: dto.phone, role: dto.role, password_hash },
        });
        if (dto.role === 'teacher') await tx.teacher.create({ data: { user_id: u.id, employee_no: dto.employee_no, phone: dto.phone } });
        await tx.auditLog.create({ data: { actor_user_id: actorId, action: 'user.create', entity_type: 'user', entity_id: u.id, after: { role: u.role, email: u.email, phone: u.phone } } });
        return u;
      });
      return toUser(user);
    } catch (e) {
      throw this.mapDbError(e);
    }
  }

  async update(actorId: string, id: string, dto: UserUpdateDto) {
    const existing = await this.prisma.user.findUnique({ where: { id }, include: { teacher: true } });
    if (!existing) throw notFound('User not found');
    if (id === actorId && (dto.is_active === false || (dto.role && dto.role !== existing.role))) {
      throw conflict('You cannot deactivate or change the role of your own account');
    }
    const data: Record<string, unknown> = {};
    for (const k of ['name', 'phone', 'role', 'is_active'] as const) if (dto[k] !== undefined) data[k] = dto[k];
    if (dto.email !== undefined) data.email = dto.email.toLowerCase();
    try {
      const user = await this.prisma.$transaction(async (tx: any) => {
        const u = await tx.user.update({ where: { id }, data });
        if (dto.role === 'teacher' && !existing.teacher) {
          await tx.teacher.create({ data: { user_id: id, employee_no: `T-${randomBytes(4).toString('hex')}`, phone: u.phone } });
        }
        if (dto.is_active === false || (dto.role && dto.role !== existing.role)) {
          await tx.refreshToken.updateMany({ where: { user_id: id, revoked_at: null }, data: { revoked_at: new Date() } });
        }
        await tx.auditLog.create({
          data: { actor_user_id: actorId, action: 'user.update', entity_type: 'user', entity_id: id,
            before: { name: existing.name, role: existing.role, is_active: existing.is_active }, after: data as any },
        });
        return u;
      });
      return toUser(user);
    } catch (e) {
      throw this.mapDbError(e);
    }
  }

  async resetPassword(actorId: string, id: string) {
    const existing = await this.prisma.user.findUnique({ where: { id } });
    if (!existing) throw notFound('User not found');
    const temporary_password = tempPassword();
    const password_hash = await argon2.hash(temporary_password, ARGON_OPTS);
    await this.prisma.$transaction(async (tx: any) => {
      await tx.user.update({ where: { id }, data: { password_hash } });
      await tx.refreshToken.updateMany({ where: { user_id: id, revoked_at: null }, data: { revoked_at: new Date() } });
      await tx.auditLog.create({ data: { actor_user_id: actorId, action: 'user.reset_password', entity_type: 'user', entity_id: id } });
    });
    return { temporary_password };
  }

  // ---- teacher assignments ----------------------------------------------
  private async findTeacher(id: string) {
    const t = await this.prisma.teacher.findFirst({ where: { OR: [{ id }, { user_id: id }] } });
    if (!t) throw notFound('Teacher not found');
    return t;
  }

  private toAssignment = (a: any) => ({
    session_id: a.session_id, class_id: a.class_id, section_id: a.section_id, subject_id: a.subject_id ?? null,
    can_send_notices: a.can_send_notices, can_send_reports: a.can_send_reports,
  });

  async getAssignments(id: string) {
    const t = await this.findTeacher(id);
    const rows = await this.prisma.teacherAssignment.findMany({ where: { teacher_id: t.id }, orderBy: [{ class_id: 'asc' }, { section_id: 'asc' }] });
    return { items: rows.map(this.toAssignment) };
  }

  async putAssignments(actorId: string, id: string, items: AssignmentDto[]) {
    const t = await this.findTeacher(id);
    const seen = new Set<string>();
    items.forEach((a, i) => {
      const k = [a.session_id, a.class_id, a.section_id, a.subject_id ?? ''].join('|');
      if (seen.has(k)) throw validation('Duplicate assignment', [{ field: `items.${i}`, message: 'duplicate assignment' }]);
      seen.add(k);
    });
    const data = items.map((a) => ({
      teacher_id: t.id, session_id: a.session_id, class_id: a.class_id, section_id: a.section_id, subject_id: a.subject_id ?? null,
      can_send_notices: a.can_send_notices ?? false, can_send_reports: a.can_send_reports ?? false,
    }));
    try {
      await this.prisma.$transaction(async (tx: any) => {
        await tx.teacherAssignment.deleteMany({ where: { teacher_id: t.id } });
        if (data.length) await tx.teacherAssignment.createMany({ data });
        await tx.auditLog.create({ data: { actor_user_id: actorId, action: 'teacher.assignments_replace', entity_type: 'teacher', entity_id: t.id, after: { count: data.length } } });
      });
    } catch (e) {
      throw this.mapDbError(e);
    }
    return { items: data.map(this.toAssignment) };
  }

  private mapDbError(e: any) {
    if (e?.code === 'P2002') return conflict(`Already in use: ${(e.meta?.target ?? []).join?.(', ') ?? 'unique field'}`);
    if (e?.code === 'P2003') return validation('Referenced session, class, section or subject does not exist');
    return e;
  }
}
