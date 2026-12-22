-- 0006_marks (task BD2): marks, one live row per enrollment, subject and term.
-- Marks hang off enrollments (one per student per academic year). A cleared cell is soft-deleted (deleted_at), never removed.
-- Absent is stored as obtained 0 with is_absent true. "Not entered yet" is the absence of a live row.

CREATE TABLE marks (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id         uuid NOT NULL REFERENCES schools(id),
  enrollment_id     uuid NOT NULL,
  class_subject_id  uuid NOT NULL,
  term_no           smallint NOT NULL CHECK (term_no BETWEEN 1 AND 3),
  obtained          numeric(6,2) NOT NULL CHECK (obtained >= 0),
  is_absent         boolean NOT NULL DEFAULT false,
  entered_by        uuid,            -- auth user id of whoever created the row
  entered_by_name   text,
  updated_by        uuid,            -- last writer (auth user id) and display name
  updated_by_name   text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  deleted_at        timestamptz,
  CONSTRAINT marks_school_id_id UNIQUE (school_id, id),
  CONSTRAINT marks_absent_is_zero CHECK (NOT is_absent OR obtained = 0),
  CONSTRAINT marks_enrollment_fk FOREIGN KEY (school_id, enrollment_id) REFERENCES enrollments (school_id, id),
  CONSTRAINT marks_class_subject_fk FOREIGN KEY (school_id, class_subject_id) REFERENCES class_subjects (school_id, id)
);
CREATE UNIQUE INDEX marks_cell ON marks (school_id, enrollment_id, class_subject_id, term_no) WHERE deleted_at IS NULL;
CREATE INDEX marks_subject_term ON marks (school_id, class_subject_id, term_no) WHERE deleted_at IS NULL;

-- Backstop for the services: the subject must belong to the enrollment's class, the section/term must not be published, and the
-- value must be within 0..max for that subject and term. The API checks all three first and answers with a clear error.
CREATE FUNCTION marks_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE sec uuid; cls uuid; cs_cls uuid; mx numeric;
BEGIN
  SELECT e.section_id, s.class_id INTO sec, cls
    FROM enrollments e JOIN sections s ON s.school_id = e.school_id AND s.id = e.section_id
   WHERE e.school_id = NEW.school_id AND e.id = NEW.enrollment_id;
  SELECT class_id INTO cs_cls FROM class_subjects WHERE school_id = NEW.school_id AND id = NEW.class_subject_id;
  IF sec IS NULL OR cs_cls IS DISTINCT FROM cls THEN
    RAISE EXCEPTION 'subject does not belong to the class of this enrollment' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM result_publications p WHERE p.school_id = NEW.school_id AND p.section_id = sec AND p.term_no = NEW.term_no AND p.status = 'published') THEN
    RAISE EXCEPTION 'marks are locked: this term is published' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.deleted_at IS NULL THEN
    SELECT max_marks INTO mx FROM subject_term_max
     WHERE school_id = NEW.school_id AND class_subject_id = NEW.class_subject_id AND term_no = NEW.term_no AND deleted_at IS NULL;
    IF mx IS NULL THEN RAISE EXCEPTION 'max marks are not set for this subject and term' USING ERRCODE = 'check_violation'; END IF;
    IF NEW.obtained > mx THEN RAISE EXCEPTION 'obtained % exceeds max %', NEW.obtained, mx USING ERRCODE = 'check_violation'; END IF;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER marks_guard BEFORE INSERT OR UPDATE ON marks FOR EACH ROW EXECUTE FUNCTION marks_guard();

-- Max marks cannot be set or changed for a published term, cannot go below an entered mark, and cannot be removed while marks exist.
CREATE FUNCTION subject_term_max_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE cls uuid;
BEGIN
  SELECT class_id INTO cls FROM class_subjects WHERE school_id = NEW.school_id AND id = NEW.class_subject_id;
  IF TG_OP = 'INSERT' OR NEW.max_marks IS DISTINCT FROM OLD.max_marks OR (NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL) THEN
    IF EXISTS (SELECT 1 FROM result_publications p JOIN sections s ON s.school_id = p.school_id AND s.id = p.section_id
                WHERE p.school_id = NEW.school_id AND s.class_id = cls AND p.term_no = NEW.term_no AND p.status = 'published') THEN
      RAISE EXCEPTION 'max marks are locked: this term is published' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.deleted_at IS NULL AND NEW.max_marks < OLD.max_marks
       AND EXISTS (SELECT 1 FROM marks m WHERE m.school_id = NEW.school_id AND m.class_subject_id = NEW.class_subject_id AND m.term_no = NEW.term_no AND m.deleted_at IS NULL AND m.obtained > NEW.max_marks) THEN
      RAISE EXCEPTION 'max marks cannot go below a mark already entered' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.deleted_at IS NOT NULL AND OLD.deleted_at IS NULL
       AND EXISTS (SELECT 1 FROM marks m WHERE m.school_id = NEW.school_id AND m.class_subject_id = NEW.class_subject_id AND m.term_no = NEW.term_no AND m.deleted_at IS NULL) THEN
      RAISE EXCEPTION 'max marks cannot be removed while marks are entered' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER subject_term_max_guard BEFORE INSERT OR UPDATE ON subject_term_max FOR EACH ROW EXECUTE FUNCTION subject_term_max_guard();

CREATE TRIGGER marks_updated_at BEFORE UPDATE ON marks FOR EACH ROW EXECUTE FUNCTION set_updated_at();
ALTER TABLE marks ENABLE ROW LEVEL SECURITY;
ALTER TABLE marks FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON marks
  USING (school_id = app_school_id() OR app_role() = 'system')
  WITH CHECK (school_id = app_school_id() OR app_role() = 'system');
GRANT SELECT, INSERT, UPDATE ON marks TO app_api;
