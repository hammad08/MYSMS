/** Prisma returns a `time` column as a Date on 1970-01-01 (UTC). */
export const timeToHHMM = (d: Date): string => `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
export const hhmmToTime = (s: string): Date => new Date(`1970-01-01T${s}:00.000Z`);

/** The contract's School object. student_count and active_grading_scheme_id are owned by other tasks and stay null here. */
export function toSchoolDto(school: any, settings: any | null) {
  return {
    id: school.id,
    name: school.name,
    default_language: (settings?.defaultLanguage ?? 'en') as 'en' | 'ur',
    is_active: school.isActive,
    admission_prefix: settings?.admissionPrefix ? settings.admissionPrefix : null,
    admission_include_year: settings?.admissionIncludeYear ?? true,
    admission_digits: settings?.admissionDigits ?? 4,
    active_grading_scheme_id: null as string | null,
    late_cutoff: settings ? timeToHHMM(settings.lateCutoff) : '08:30',
    student_count: null as number | null,
    created_at: school.createdAt.toISOString(),
  };
}
