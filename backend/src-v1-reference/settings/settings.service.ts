import { Injectable } from '@nestjs/common';
import { PrismaService } from '../auth/prisma.service';
import { notFound, validation } from '../auth/errors';
import type { AttendanceSettingsDto } from './settings.dto';

export const DEFAULT_START_TIME = '08:00';
export const DEFAULT_LATE_AFTER = '08:30';
export const DEFAULT_TIMEZONE = 'Asia/Karachi';

const out = (s: any) => ({ session_id: s.session_id, school_start_time: s.school_start_time, late_after_time: s.late_after_time, timezone: s.timezone });

export function validTimezone(tz: string): boolean {
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return tz.includes('/') || tz === 'UTC'; } catch { return false; }
}

@Injectable()
export class SettingsService {
  constructor(private readonly prisma: PrismaService) {}

  private async resolveSession(id?: string): Promise<string> {
    if (id) {
      if (!(await this.prisma.academicSession.findUnique({ where: { id } }))) throw notFound('Session not found');
      return id;
    }
    const cur = await this.prisma.academicSession.findFirst({ where: { is_current: true } });
    if (!cur) throw notFound('No current session');
    return cur.id;
  }

  async getAttendance(session?: string) {
    const sessionId = await this.resolveSession(session);
    const row = await this.prisma.attendanceSetting.findUnique({ where: { session_id: sessionId } });
    return out(row ?? { session_id: sessionId, school_start_time: DEFAULT_START_TIME, late_after_time: DEFAULT_LATE_AFTER, timezone: DEFAULT_TIMEZONE });
  }

  async putAttendance(b: AttendanceSettingsDto) {
    const errs: { field: string; message: string }[] = [];
    if (!validTimezone(b.timezone)) errs.push({ field: 'timezone', message: 'timezone must be a valid IANA zone, e.g. Asia/Karachi' });
    const sessionId = await this.resolveSession(b.session_id);
    const existing = await this.prisma.attendanceSetting.findUnique({ where: { session_id: sessionId } });
    const start = b.school_start_time ?? existing?.school_start_time ?? DEFAULT_START_TIME;
    if (b.late_after_time < start) errs.push({ field: 'late_after_time', message: 'late_after_time must not be earlier than school_start_time' });
    if (errs.length) throw validation('Validation failed', errs);
    const data = { school_start_time: start, late_after_time: b.late_after_time, timezone: b.timezone };
    const row = await this.prisma.attendanceSetting.upsert({ where: { session_id: sessionId }, create: { session_id: sessionId, ...data }, update: data });
    return out(row);
  }
}
