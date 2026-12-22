-- 0010_staff_can_send_gate_audit_cols (task BD1)
-- * staff_profiles.can_send: per-teacher permission to send diary and notices (results stay admin-only). Admin-editable only.
-- * staff_profiles.role gains 'gate': the scanner device account (attendance scan and sync only).
-- * audit_logs gains actor_name, reason, request_id (columns of the AuditLog contract schema). Table stays append-only.
-- No new tables, so no new RLS policy is needed: the existing tenant_isolation policies still cover these rows.

ALTER TABLE staff_profiles ADD COLUMN can_send boolean NOT NULL DEFAULT false;

ALTER TABLE staff_profiles DROP CONSTRAINT staff_profiles_role_check;
ALTER TABLE staff_profiles ADD CONSTRAINT staff_profiles_role_check CHECK (role IN ('admin', 'teacher', 'gate'));
-- Only teachers carry the flag (admins can always send; a gate account never can).
ALTER TABLE staff_profiles ADD CONSTRAINT staff_profiles_can_send_teacher_only CHECK (can_send = false OR role = 'teacher');

ALTER TABLE audit_logs ADD COLUMN actor_name text;
ALTER TABLE audit_logs ADD COLUMN reason text;
ALTER TABLE audit_logs ADD COLUMN request_id text;

-- school_settings: the contract's weekly_off is a list of days (0 = Sunday). weekly_off_days is authoritative; the old
-- single-day weekly_off column is kept in step (first day, or 0) for code that still reads it.
ALTER TABLE school_settings ADD COLUMN weekly_off_days smallint[] NOT NULL DEFAULT '{0}';
UPDATE school_settings SET weekly_off_days = ARRAY[weekly_off];
ALTER TABLE school_settings ADD CONSTRAINT school_settings_weekly_off_days_check
  CHECK (weekly_off_days <@ ARRAY[0,1,2,3,4,5,6]::smallint[] AND cardinality(weekly_off_days) <= 6);
-- The contract allows 1 to 10 digits in admission numbers (0001 allowed only 1 to 8).
ALTER TABLE school_settings DROP CONSTRAINT school_settings_admission_digits_check;
ALTER TABLE school_settings ADD CONSTRAINT school_settings_admission_digits_check CHECK (admission_digits BETWEEN 1 AND 10);
