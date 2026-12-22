-- 0007_attendance (task BD4): entries, saved days, corrections and sync conflicts.
-- One entry per enrollment and day. A scan writes its entry at once, but a section's day counts in reports only after staff tap
-- "Save attendance", which writes the attendance_days row. The section is kept on the entry so a later transfer does not rewrite history.

CREATE TABLE attendance (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id       uuid NOT NULL REFERENCES schools(id),
  enrollment_id   uuid NOT NULL,
  section_id      uuid NOT NULL,
  date            date NOT NULL,
  status          text NOT NULL CHECK (status IN ('present', 'absent', 'late', 'leave')),
  source          text NOT NULL CHECK (source IN ('qr', 'manual')),
  marked_at       timestamptz NOT NULL,        -- when the card was scanned or the entry was made (phone time when offline)
  marked_by       uuid NOT NULL,               -- auth user id
  marked_by_name  text,
  client_uuid     uuid,                        -- made by the phone; the same id is accepted once
  corrected_role  text CHECK (corrected_role IN ('admin', 'teacher')), -- who corrected it last; an admin's edit is final for teachers
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT attendance_school_id_id UNIQUE (school_id, id),
  CONSTRAINT attendance_one_per_day UNIQUE (school_id, enrollment_id, date),
  CONSTRAINT attendance_client_uuid UNIQUE (school_id, client_uuid),
  CONSTRAINT attendance_enrollment_fk FOREIGN KEY (school_id, enrollment_id) REFERENCES enrollments (school_id, id),
  CONSTRAINT attendance_section_fk FOREIGN KEY (school_id, section_id) REFERENCES sections (school_id, id)
);
CREATE INDEX attendance_section_date ON attendance (school_id, section_id, date);

CREATE TABLE attendance_days (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id      uuid NOT NULL REFERENCES schools(id),
  section_id     uuid NOT NULL,
  date           date NOT NULL,
  saved_at       timestamptz NOT NULL DEFAULT now(),
  saved_by       uuid NOT NULL,
  saved_by_name  text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT attendance_days_school_id_id UNIQUE (school_id, id),
  CONSTRAINT attendance_days_one UNIQUE (school_id, section_id, date),
  CONSTRAINT attendance_days_section_fk FOREIGN KEY (school_id, section_id) REFERENCES sections (school_id, id)
);

-- Append-only history of changes to an entry. The audit log has the same facts for the admin's activity screen.
CREATE TABLE attendance_corrections (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id        uuid NOT NULL REFERENCES schools(id),
  attendance_id    uuid NOT NULL,
  old_status       text NOT NULL,
  new_status       text NOT NULL,
  reason           text NOT NULL CHECK (length(btrim(reason)) >= 3),
  changed_by       uuid NOT NULL,
  changed_by_name  text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT attendance_corrections_fk FOREIGN KEY (school_id, attendance_id) REFERENCES attendance (school_id, id)
);
CREATE INDEX attendance_corrections_entry ON attendance_corrections (school_id, attendance_id, created_at);

-- A second, different status for a day that already has an entry. The first entry stays; staff see both and may correct it.
CREATE TABLE attendance_conflicts (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id        uuid NOT NULL REFERENCES schools(id),
  attendance_id    uuid NOT NULL,
  client_uuid      uuid,
  rejected_status  text NOT NULL CHECK (rejected_status IN ('present', 'absent', 'late', 'leave')),
  rejected_source  text NOT NULL CHECK (rejected_source IN ('qr', 'manual')),
  rejected_at      timestamptz NOT NULL,
  rejected_by      uuid NOT NULL,
  resolved_at      timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT attendance_conflicts_client_uuid UNIQUE (school_id, client_uuid),
  CONSTRAINT attendance_conflicts_fk FOREIGN KEY (school_id, attendance_id) REFERENCES attendance (school_id, id)
);
CREATE INDEX attendance_conflicts_entry ON attendance_conflicts (school_id, attendance_id);

CREATE TRIGGER attendance_updated_at BEFORE UPDATE ON attendance FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER attendance_days_updated_at BEFORE UPDATE ON attendance_days FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER attendance_conflicts_updated_at BEFORE UPDATE ON attendance_conflicts FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['attendance', 'attendance_days', 'attendance_corrections', 'attendance_conflicts'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (school_id = app_school_id() OR app_role() = ''system'') WITH CHECK (school_id = app_school_id() OR app_role() = ''system'')', t);
  END LOOP;
END
$$;
GRANT SELECT, INSERT, UPDATE ON attendance, attendance_conflicts TO app_api;
GRANT SELECT, INSERT ON attendance_days, attendance_corrections TO app_api;
