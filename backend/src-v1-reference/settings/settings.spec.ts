import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { AttendanceSettingsDto } from './settings.dto';
import { SettingsService } from './settings.service';

const check = (o: object) => validateSync(plainToInstance(AttendanceSettingsDto, o), { whitelist: true, forbidNonWhitelisted: true });

describe('late cut-off validation', () => {
  it.each(['08:30', '00:00', '23:59', '07:05'])('accepts %s', (t) => {
    expect(check({ late_after_time: t, timezone: 'Asia/Karachi' })).toHaveLength(0);
  });
  it.each(['8:30', '24:00', '08:60', '0830', '08:30:00', 'abc', ''])('rejects %p', (t) => {
    expect(check({ late_after_time: t, timezone: 'Asia/Karachi' }).map((e) => e.property)).toContain('late_after_time');
  });
});

describe('SettingsService', () => {
  const mk = (row: any = null) => {
    const prisma: any = {
      academicSession: { findFirst: jest.fn(async () => ({ id: 'cur' })), findUnique: jest.fn(async ({ where }: any) => (where.id === 'cur' ? { id: 'cur' } : null)) },
      attendanceSetting: { findUnique: jest.fn(async () => row), upsert: jest.fn(async ({ create }: any) => create) },
    };
    return { prisma, svc: new SettingsService(prisma) };
  };

  it('defaults to 08:30 and Asia/Karachi when nothing stored', async () => {
    expect(await mk().svc.getAttendance()).toEqual({ session_id: 'cur', school_start_time: '08:00', late_after_time: '08:30', timezone: 'Asia/Karachi' });
  });
  it('stores a new cut-off against the current session', async () => {
    const { svc, prisma } = mk();
    const r = await svc.putAttendance({ late_after_time: '09:00', timezone: 'Asia/Karachi' });
    expect(r).toMatchObject({ session_id: 'cur', late_after_time: '09:00' });
    expect(prisma.attendanceSetting.upsert).toHaveBeenCalled();
  });
  it('rejects cut-off earlier than start time and bad timezone with 422 and fields', async () => {
    const { svc, prisma } = mk();
    await expect(svc.putAttendance({ school_start_time: '09:00', late_after_time: '08:30', timezone: 'Mars/Base' }))
      .rejects.toMatchObject({ status: 422, response: { code: 'VALIDATION_ERROR', fields: [{ field: 'timezone' }, { field: 'late_after_time' }] } });
    expect(prisma.attendanceSetting.upsert).not.toHaveBeenCalled();
  });
  it('404 for unknown session', async () => {
    await expect(mk().svc.getAttendance('nope')).rejects.toMatchObject({ status: 404 });
  });
});
