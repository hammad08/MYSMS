import { Role } from '../tenancy/auth-context';

/** Coarse capability names returned in /me for the app to show or hide screens. The server still enforces every route. */
export const PERMISSIONS: Record<Role, string[]> = {
  super_admin: ['schools.manage', 'platform.whatsapp.manage', 'usage.read_all', 'audit.read_all'],
  admin: [
    'school.settings', 'grading.manage', 'staff.manage', 'students.manage', 'students.cnic', 'exams.configure', 'exams.publish',
    'marks.enter', 'attendance.manage', 'attendance.correct', 'diary.manage', 'diary.send', 'results.send', 'notices.send', 'notices.approve', 'audit.read', 'usage.read',
  ],
  gate: ['attendance.scan'],
  teacher: ['students.read_scoped', 'marks.enter_scoped', 'attendance.manage_scoped', 'attendance.correct_scoped', 'diary.manage_scoped', 'notices.draft'],
};
/** Added for a teacher, one for each thing an admin allowed them to send to the parents of their own classes. */
export const sendPermissions = (s: { canSendResults: boolean; canSendDiary: boolean; canSendNotices: boolean }): string[] =>
  [s.canSendResults && 'results.send_scoped', s.canSendDiary && 'diary.send_scoped', s.canSendNotices && 'notices.send_scoped'].filter((p): p is string => !!p);
