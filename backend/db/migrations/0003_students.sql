-- 0003_students: students, enrollments, guardians, admission_counters.
-- Child tables reference parents with composite (school_id, id) FKs so a row can never point at another school's row.

-- ---------------------------------------------------------------- students
CREATE TABLE students (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id               uuid NOT NULL REFERENCES schools(id),
  admission_no            text NOT NULL CHECK (length(btrim(admission_no)) > 0),
  name                    text NOT NULL CHECK (length(btrim(name)) > 0),
  gender                  text NOT NULL CHECK (gender IN ('M', 'F')),
  date_of_birth           date NOT NULL,
  address                 text NOT NULL DEFAULT '',
  father_name             text NOT NULL CHECK (length(btrim(father_name)) > 0),
  guardian_name           text,
  -- AES-256-GCM ciphertext (enc:v1:...) and keyed HMAC for sibling linking. The plain CNIC is never stored.
  father_cnic_enc         text CHECK (father_cnic_enc IS NULL OR father_cnic_enc LIKE 'enc:v1:%'),
  father_cnic_hash        text CHECK (father_cnic_hash IS NULL OR father_cnic_hash ~ '^[0-9a-f]{64}$'),
  -- Mirror of the primary guardian's number and consent (kept in step by the students service).
  whatsapp_number         text CHECK (whatsapp_number IS NULL OR whatsapp_number ~ '^\+[1-9][0-9]{7,14}$'),
  whatsapp_opt_in         boolean NOT NULL DEFAULT false,   -- never pre-ticked
  opted_in_at             timestamptz,
  opt_in_source           text CHECK (opt_in_source IN ('admin', 'import', 'parent_reply')),
  opted_out_at            timestamptz,
  opt_out_source          text CHECK (opt_out_source IN ('admin', 'stop_reply')),
  preferred_language      text CHECK (preferred_language IN ('en', 'ur')),
  qr_version              integer NOT NULL DEFAULT 1 CHECK (qr_version >= 1),
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now(),
  deleted_at              timestamptz,
  CONSTRAINT students_school_id_id UNIQUE (school_id, id),
  CONSTRAINT students_opt_in_needs_number CHECK (NOT whatsapp_opt_in OR whatsapp_number IS NOT NULL)
);
-- Not partial: a soft-deleted student keeps its number reserved, so a number is never handed out twice.
CREATE UNIQUE INDEX students_school_admission_no ON students (school_id, admission_no);
CREATE INDEX students_school_name ON students (school_id, lower(name)) WHERE deleted_at IS NULL;
CREATE INDEX students_school_cnic_hash ON students (school_id, father_cnic_hash) WHERE father_cnic_hash IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX students_school_number ON students (school_id, whatsapp_number) WHERE whatsapp_number IS NOT NULL AND deleted_at IS NULL;

-- ---------------------------------------------------------------- enrollments (one per student per academic year)
CREATE TABLE enrollments (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id         uuid NOT NULL REFERENCES schools(id),
  student_id        uuid NOT NULL,
  academic_year_id  uuid NOT NULL,
  section_id        uuid NOT NULL,
  roll_no           integer CHECK (roll_no IS NULL OR roll_no > 0),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  deleted_at        timestamptz,
  CONSTRAINT enrollments_school_id_id UNIQUE (school_id, id),
  CONSTRAINT enrollments_student_fk FOREIGN KEY (school_id, student_id) REFERENCES students (school_id, id),
  CONSTRAINT enrollments_year_fk FOREIGN KEY (school_id, academic_year_id) REFERENCES academic_years (school_id, id),
  CONSTRAINT enrollments_section_fk FOREIGN KEY (school_id, section_id) REFERENCES sections (school_id, id)
);
CREATE UNIQUE INDEX enrollments_student_year ON enrollments (school_id, student_id, academic_year_id) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX enrollments_section_roll ON enrollments (school_id, section_id, roll_no) WHERE roll_no IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX enrollments_section ON enrollments (school_id, section_id) WHERE deleted_at IS NULL;

-- The section must belong to the academic year the enrollment names.
CREATE FUNCTION enrollments_check_section_year() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE y uuid;
BEGIN
  SELECT c.academic_year_id INTO y
    FROM sections s JOIN classes c ON c.school_id = s.school_id AND c.id = s.class_id
   WHERE s.school_id = NEW.school_id AND s.id = NEW.section_id;
  IF y IS DISTINCT FROM NEW.academic_year_id THEN
    RAISE EXCEPTION 'section % does not belong to academic year %', NEW.section_id, NEW.academic_year_id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER enrollments_section_year BEFORE INSERT OR UPDATE OF section_id, academic_year_id ON enrollments
  FOR EACH ROW EXECUTE FUNCTION enrollments_check_section_year();

-- ---------------------------------------------------------------- guardians
CREATE TABLE guardians (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id        uuid NOT NULL REFERENCES schools(id),
  student_id       uuid NOT NULL,
  relation         text NOT NULL CHECK (relation IN ('father', 'mother', 'guardian', 'other')),
  name             text NOT NULL CHECK (length(btrim(name)) > 0),
  whatsapp_number  text NOT NULL CHECK (whatsapp_number ~ '^\+[1-9][0-9]{7,14}$'),
  is_primary       boolean NOT NULL DEFAULT false,
  whatsapp_opt_in  boolean NOT NULL DEFAULT false,          -- never pre-ticked
  opted_in_at      timestamptz,
  opt_in_source    text CHECK (opt_in_source IN ('admin', 'import', 'parent_reply')),
  opted_out_at     timestamptz,
  opt_out_source   text CHECK (opt_out_source IN ('admin', 'stop_reply')),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  deleted_at       timestamptz,
  CONSTRAINT guardians_school_id_id UNIQUE (school_id, id),
  CONSTRAINT guardians_student_fk FOREIGN KEY (school_id, student_id) REFERENCES students (school_id, id)
);
-- At most one primary per student ...
CREATE UNIQUE INDEX guardians_one_primary ON guardians (school_id, student_id) WHERE is_primary AND deleted_at IS NULL;
CREATE INDEX guardians_student ON guardians (school_id, student_id) WHERE deleted_at IS NULL;
CREATE INDEX guardians_number ON guardians (school_id, whatsapp_number) WHERE deleted_at IS NULL;

-- ... and at least one: a student that has active guardians must have a primary one (checked at commit, so a replace
-- that deletes and re-inserts inside one transaction is fine).
CREATE FUNCTION guardians_require_primary() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE sid uuid; sch uuid; n_active integer; n_primary integer;
BEGIN
  sid := COALESCE(NEW.student_id, OLD.student_id);
  sch := COALESCE(NEW.school_id, OLD.school_id);
  SELECT count(*), count(*) FILTER (WHERE is_primary) INTO n_active, n_primary
    FROM guardians WHERE school_id = sch AND student_id = sid AND deleted_at IS NULL;
  IF n_active > 0 AND n_primary <> 1 THEN
    RAISE EXCEPTION 'student % must have exactly one primary guardian (has %)', sid, n_primary USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER guardians_primary_check AFTER INSERT OR UPDATE OR DELETE ON guardians
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION guardians_require_primary();

-- ---------------------------------------------------------------- admission_counters
-- One row per school and year (year 0 = the single counter used when the number format has no year). last_value only ever goes up and rows are never deleted (no DELETE grant), so a number is
-- never handed out twice, even after the student that held it is deleted.
CREATE TABLE admission_counters (
  school_id   uuid NOT NULL REFERENCES schools(id),
  year        integer NOT NULL CHECK (year = 0 OR year BETWEEN 1900 AND 9999),
  last_value  integer NOT NULL DEFAULT 0 CHECK (last_value >= 0),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (school_id, year)
);
CREATE FUNCTION admission_counters_monotonic() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.last_value < OLD.last_value THEN
    RAISE EXCEPTION 'admission counter cannot go backwards (% -> %)', OLD.last_value, NEW.last_value USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER admission_counters_monotonic BEFORE UPDATE ON admission_counters
  FOR EACH ROW EXECUTE FUNCTION admission_counters_monotonic();

-- ---------------------------------------------------------------- updated_at, RLS, grants
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['students', 'enrollments', 'guardians', 'admission_counters'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION set_updated_at()', t || '_updated_at', t);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
      USING (school_id = app_school_id() OR app_role() = 'system')
      WITH CHECK (school_id = app_school_id() OR app_role() = 'system')$p$, t);
  END LOOP;
END
$$;
GRANT SELECT, INSERT, UPDATE, DELETE ON students, enrollments, guardians TO app_api;
GRANT SELECT, INSERT, UPDATE ON admission_counters TO app_api; -- no DELETE: counters are never reset
