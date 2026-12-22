-- 0005_exams (task BD2): grading schemes and bands, max marks per subject and term, result publications.
-- Child tables reference parents with composite (school_id, id) FKs so a row can never point at another school's row.
-- Terms are the numbers 1, 2 and 3; they have no table. A class belongs to one academic year, so (class, term_no) is "a term of a year".

-- ---------------------------------------------------------------- grading_schemes
-- One live (editable) scheme per school (is_active, not is_snapshot). Publishing copies it into a sealed snapshot row that the
-- publication points to, so later edits never change a published result. Snapshots are reused when the content is identical.
CREATE TABLE grading_schemes (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id    uuid NOT NULL REFERENCES schools(id),
  name         text NOT NULL CHECK (length(btrim(name)) > 0),
  pass_mark    smallint NOT NULL CHECK (pass_mark IN (33, 40, 50)),
  is_active    boolean NOT NULL DEFAULT false,
  is_snapshot  boolean NOT NULL DEFAULT false,
  sealed       boolean NOT NULL DEFAULT false,         -- a sealed row (and its bands) can never change again
  signature    text,                                    -- content hash of pass mark + bands, for snapshots
  snapshot_of  uuid,                                    -- the live scheme a snapshot was copied from
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  deleted_at   timestamptz,
  CONSTRAINT grading_schemes_school_id_id UNIQUE (school_id, id),
  CONSTRAINT grading_schemes_snapshot_shape CHECK ((is_snapshot AND NOT is_active AND signature IS NOT NULL) OR (NOT is_snapshot AND NOT sealed))
);
CREATE UNIQUE INDEX grading_schemes_one_active ON grading_schemes (school_id) WHERE is_active AND NOT is_snapshot AND deleted_at IS NULL;
CREATE UNIQUE INDEX grading_schemes_snapshot_signature ON grading_schemes (school_id, signature) WHERE is_snapshot;

CREATE TABLE grade_bands (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id   uuid NOT NULL REFERENCES schools(id),
  scheme_id   uuid NOT NULL,
  grade       text NOT NULL CHECK (length(btrim(grade)) > 0),
  min_pct     numeric(5,2) NOT NULL CHECK (min_pct BETWEEN 0 AND 100),
  max_pct     numeric(5,2) NOT NULL CHECK (max_pct BETWEEN 0 AND 100),
  is_fail     boolean NOT NULL DEFAULT false,
  sort_order  integer NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT grade_bands_school_id_id UNIQUE (school_id, id),
  CONSTRAINT grade_bands_range CHECK (min_pct <= max_pct),
  CONSTRAINT grade_bands_scheme_fk FOREIGN KEY (school_id, scheme_id) REFERENCES grading_schemes (school_id, id),
  CONSTRAINT grade_bands_scheme_grade UNIQUE (school_id, scheme_id, grade)
);
CREATE INDEX grade_bands_scheme ON grade_bands (school_id, scheme_id);

-- ---------------------------------------------------------------- subject_term_max
CREATE TABLE subject_term_max (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id        uuid NOT NULL REFERENCES schools(id),
  class_subject_id uuid NOT NULL,
  term_no          smallint NOT NULL CHECK (term_no BETWEEN 1 AND 3),
  max_marks        numeric(6,2) NOT NULL CHECK (max_marks > 0),
  updated_by       uuid,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  deleted_at       timestamptz,
  CONSTRAINT subject_term_max_school_id_id UNIQUE (school_id, id),
  CONSTRAINT subject_term_max_cs_fk FOREIGN KEY (school_id, class_subject_id) REFERENCES class_subjects (school_id, id)
);
CREATE UNIQUE INDEX subject_term_max_unique ON subject_term_max (school_id, class_subject_id, term_no) WHERE deleted_at IS NULL;

-- ---------------------------------------------------------------- result_publications
-- History of a section's term result. At most one "current" row (draft or published) per section and term. Publishing turns the
-- draft (or a new row) into 'published' with a frozen scheme; unpublishing marks it 'superseded' (kept, with the reason) and opens
-- a new 'draft' row with version + 1. Messages key on (section, term, version), so a corrected result is never a duplicate.
CREATE TABLE result_publications (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id            uuid NOT NULL REFERENCES schools(id),
  section_id           uuid NOT NULL,
  term_no              smallint NOT NULL CHECK (term_no BETWEEN 1 AND 3),
  version              integer NOT NULL CHECK (version >= 1),
  status               text NOT NULL CHECK (status IN ('draft', 'published', 'superseded')),
  scheme_id            uuid,
  publish_source       text CHECK (publish_source IN ('admin', 'send')),
  published_at         timestamptz,
  published_by         uuid,
  published_by_name    text,
  unpublished_at       timestamptz,
  unpublished_by       uuid,
  unpublished_by_name  text,
  unpublish_reason     text,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT result_publications_school_id_id UNIQUE (school_id, id),
  CONSTRAINT result_publications_version UNIQUE (school_id, section_id, term_no, version),
  CONSTRAINT result_publications_section_fk FOREIGN KEY (school_id, section_id) REFERENCES sections (school_id, id),
  CONSTRAINT result_publications_scheme_fk FOREIGN KEY (school_id, scheme_id) REFERENCES grading_schemes (school_id, id),
  CONSTRAINT result_publications_published_shape CHECK (status NOT IN ('published', 'superseded') OR (scheme_id IS NOT NULL AND published_at IS NOT NULL)),
  CONSTRAINT result_publications_draft_shape CHECK (status <> 'draft' OR (published_at IS NULL AND scheme_id IS NULL)),
  CONSTRAINT result_publications_superseded_shape CHECK (status <> 'superseded' OR (unpublished_at IS NOT NULL AND length(btrim(coalesce(unpublish_reason, ''))) >= 3))
);
CREATE UNIQUE INDEX result_publications_current ON result_publications (school_id, section_id, term_no) WHERE status IN ('draft', 'published');
CREATE INDEX result_publications_school_published ON result_publications (school_id) WHERE status = 'published';

-- ---------------------------------------------------------------- freeze rules (backstop; the services check first and give friendly errors)
-- A sealed scheme and its bands never change. The live scheme and its bands are read-only while any result of the school is published.
CREATE FUNCTION grading_schemes_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.sealed OR OLD.is_snapshot THEN RAISE EXCEPTION 'grading scheme % is frozen' , OLD.id USING ERRCODE = 'check_violation'; END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.sealed THEN
    RAISE EXCEPTION 'grading scheme % is frozen (published results use it)', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND NOT NEW.is_snapshot AND (NEW.pass_mark IS DISTINCT FROM OLD.pass_mark)
     AND EXISTS (SELECT 1 FROM result_publications p WHERE p.school_id = NEW.school_id AND p.status = 'published') THEN
    RAISE EXCEPTION 'grading scheme is locked while results are published' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER grading_schemes_guard BEFORE UPDATE OR DELETE ON grading_schemes FOR EACH ROW EXECUTE FUNCTION grading_schemes_guard();

-- Snapshot bands are inserted before the snapshot row is sealed, in the same transaction; the guard lets INSERT into a not-yet-sealed
-- snapshot through (is_snapshot rows are sealed by the same transaction), so it only checks UPDATE and DELETE on snapshots and every
-- operation on live schemes.
CREATE FUNCTION grade_bands_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s record; r record;
BEGIN
  r := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  SELECT sealed, is_snapshot INTO s FROM grading_schemes WHERE school_id = r.school_id AND id = r.scheme_id;
  IF s.sealed OR (s.is_snapshot AND TG_OP <> 'INSERT') THEN
    RAISE EXCEPTION 'grade bands of a frozen scheme cannot change' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT s.is_snapshot AND EXISTS (SELECT 1 FROM result_publications p WHERE p.school_id = r.school_id AND p.status = 'published') THEN
    RAISE EXCEPTION 'grade bands are locked while results are published' USING ERRCODE = 'check_violation';
  END IF;
  RETURN r;
END
$$;
CREATE TRIGGER grade_bands_guard BEFORE INSERT OR UPDATE OR DELETE ON grade_bands FOR EACH ROW EXECUTE FUNCTION grade_bands_guard();

-- ---------------------------------------------------------------- updated_at, RLS, grants
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['grading_schemes', 'grade_bands', 'subject_term_max', 'result_publications'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION set_updated_at()', t || '_updated_at', t);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
      USING (school_id = app_school_id() OR app_role() = 'system')
      WITH CHECK (school_id = app_school_id() OR app_role() = 'system')$p$, t);
  END LOOP;
END
$$;
GRANT SELECT, INSERT, UPDATE ON grading_schemes, subject_term_max, result_publications TO app_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON grade_bands TO app_api;
