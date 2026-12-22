-- 0002_academic_structure: academic_years, classes, sections, subjects, class_subjects,
-- teacher_assignments, audit_logs.
-- Child tables reference parents with composite (school_id, id) FKs so a row can never point at another school's row.

CREATE TABLE academic_years (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id   uuid NOT NULL REFERENCES schools(id),
  name        text NOT NULL CHECK (length(btrim(name)) > 0),
  start_date  date NOT NULL,
  end_date    date NOT NULL,
  is_current  boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz,
  CONSTRAINT academic_years_dates CHECK (end_date > start_date),
  CONSTRAINT academic_years_school_id_id UNIQUE (school_id, id)
);
CREATE UNIQUE INDEX academic_years_school_name ON academic_years (school_id, name) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX academic_years_one_current ON academic_years (school_id) WHERE is_current AND deleted_at IS NULL;

CREATE TABLE classes (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id        uuid NOT NULL REFERENCES schools(id),
  academic_year_id uuid NOT NULL,
  name             text NOT NULL CHECK (length(btrim(name)) > 0),
  display_order    integer NOT NULL DEFAULT 0,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  deleted_at       timestamptz,
  CONSTRAINT classes_school_id_id UNIQUE (school_id, id),
  CONSTRAINT classes_year_fk FOREIGN KEY (school_id, academic_year_id) REFERENCES academic_years (school_id, id)
);
CREATE UNIQUE INDEX classes_school_year_name ON classes (school_id, academic_year_id, name) WHERE deleted_at IS NULL;

CREATE TABLE sections (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id   uuid NOT NULL REFERENCES schools(id),
  class_id    uuid NOT NULL,
  name        text NOT NULL CHECK (length(btrim(name)) > 0),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz,
  CONSTRAINT sections_school_id_id UNIQUE (school_id, id),
  CONSTRAINT sections_class_fk FOREIGN KEY (school_id, class_id) REFERENCES classes (school_id, id)
);
CREATE UNIQUE INDEX sections_school_class_name ON sections (school_id, class_id, name) WHERE deleted_at IS NULL;

CREATE TABLE subjects (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id      uuid NOT NULL REFERENCES schools(id),
  name           text NOT NULL CHECK (length(btrim(name)) > 0),
  display_order  integer NOT NULL DEFAULT 0,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  deleted_at     timestamptz,
  CONSTRAINT subjects_school_id_id UNIQUE (school_id, id)
);
CREATE UNIQUE INDEX subjects_school_name ON subjects (school_id, name) WHERE deleted_at IS NULL;

CREATE TABLE class_subjects (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id      uuid NOT NULL REFERENCES schools(id),
  class_id       uuid NOT NULL,
  subject_id     uuid NOT NULL,
  display_order  integer NOT NULL DEFAULT 0,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  deleted_at     timestamptz,
  CONSTRAINT class_subjects_school_id_id UNIQUE (school_id, id),
  CONSTRAINT class_subjects_class_fk FOREIGN KEY (school_id, class_id) REFERENCES classes (school_id, id),
  CONSTRAINT class_subjects_subject_fk FOREIGN KEY (school_id, subject_id) REFERENCES subjects (school_id, id)
);
CREATE UNIQUE INDEX class_subjects_school_class_subject ON class_subjects (school_id, class_id, subject_id) WHERE deleted_at IS NULL;

-- subject_id NULL means the teacher is assigned to the whole section.
CREATE TABLE teacher_assignments (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id   uuid NOT NULL REFERENCES schools(id),
  staff_id    uuid NOT NULL,
  section_id  uuid NOT NULL,
  subject_id  uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz,
  CONSTRAINT teacher_assignments_staff_fk FOREIGN KEY (school_id, staff_id) REFERENCES staff_profiles (school_id, id),
  CONSTRAINT teacher_assignments_section_fk FOREIGN KEY (school_id, section_id) REFERENCES sections (school_id, id),
  CONSTRAINT teacher_assignments_subject_fk FOREIGN KEY (school_id, subject_id) REFERENCES subjects (school_id, id)
);
CREATE UNIQUE INDEX teacher_assignments_unique ON teacher_assignments
  (school_id, staff_id, section_id, COALESCE(subject_id, '00000000-0000-0000-0000-000000000000'::uuid))
  WHERE deleted_at IS NULL;

-- Append-only audit trail. No updated_at / deleted_at by design.
CREATE TABLE audit_logs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id   uuid NOT NULL REFERENCES schools(id),
  actor_id    uuid,
  actor_role  text,
  action      text NOT NULL,
  entity      text NOT NULL,
  entity_id   text,
  before      jsonb,
  after       jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_logs_school_created ON audit_logs (school_id, created_at DESC);
CREATE INDEX audit_logs_school_entity ON audit_logs (school_id, entity, entity_id);

CREATE FUNCTION audit_logs_block_mutation() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only (% blocked)', TG_OP USING ERRCODE = 'insufficient_privilege';
END
$$;
CREATE TRIGGER audit_logs_no_update_delete BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION audit_logs_block_mutation();
CREATE TRIGGER audit_logs_no_truncate BEFORE TRUNCATE ON audit_logs
  FOR EACH STATEMENT EXECUTE FUNCTION audit_logs_block_mutation();

-- updated_at triggers, RLS, grants
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['academic_years','classes','sections','subjects','class_subjects','teacher_assignments','audit_logs'] LOOP
    IF t <> 'audit_logs' THEN
      EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION set_updated_at()', t || '_updated_at', t);
    END IF;
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
      USING (school_id = app_school_id() OR app_role() = 'system')
      WITH CHECK (school_id = app_school_id() OR app_role() = 'system')$p$, t);
  END LOOP;
END
$$;
GRANT SELECT, INSERT, UPDATE, DELETE ON academic_years, classes, sections, subjects, class_subjects, teacher_assignments TO app_api;
GRANT SELECT, INSERT ON audit_logs TO app_api; -- no UPDATE/DELETE: also blocked by trigger
