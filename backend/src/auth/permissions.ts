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
/** Added for a teacher whom an admin allowed to send (staff_profiles.can_send). */
export const CAN_SEND_PERMISSIONS = ['diary.send_scoped', 'notices.send_scoped'];
