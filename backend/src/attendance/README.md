# Attendance

- **First entry stays.** One entry per child and day (`attendance_one_per_day`). All writes go through `place.ts`. The same `client_uuid` or the same status again is a duplicate. A different status becomes a row in `attendance_conflicts` and is not applied.
- **A later scan of a child who is already present or late is a duplicate**, not a conflict.
- **A day counts only after "Save attendance"**: `/attendance/manual`, `/attendance/review/confirm`, or a synced `manual` entry writes `attendance_days`. Scans alone never do. Reports read saved days only.
- **When a phone scanned everyone while offline**, it must still call `/attendance/review/confirm` (with empty `decisions`) to save the day.
- **Present or late** is worked out by the server from the scan time and the school's cut-off, in Pakistan time.
- **Corrections** need a reason and are kept in `attendance_corrections` and the audit log. A teacher may correct their own sections; after an admin's correction only an admin may.
- **Percentage** = (present + late) / (present + late + absent) on saved days. Leave days, and days without an entry for the child, are left out.
- Refused: future dates, weekly off days, dates outside the session.
