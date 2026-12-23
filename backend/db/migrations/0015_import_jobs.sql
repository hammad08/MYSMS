-- 0015_import_jobs: one row per uploaded Excel file of students (task ST2). The tracker had reserved 0004, but a school that is
-- already running applies migrations in order, so the next free number is used.

CREATE TABLE import_jobs (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id        uuid NOT NULL REFERENCES schools(id),
  file_name        text NOT NULL CHECK (length(file_name) BETWEEN 1 AND 200),
  status           text NOT NULL DEFAULT 'previewed' CHECK (status IN ('previewed', 'committed', 'failed')),
  total_rows       integer NOT NULL CHECK (total_rows > 0),
  error_rows       integer NOT NULL DEFAULT 0 CHECK (error_rows >= 0),
  created_rows     integer NOT NULL DEFAULT 0 CHECK (created_rows >= 0),
  updated_rows     integer NOT NULL DEFAULT 0 CHECK (updated_rows >= 0),
  skipped_rows     integer NOT NULL DEFAULT 0 CHECK (skipped_rows >= 0),
  errors           jsonb NOT NULL DEFAULT '[]'::jsonb,      -- [{row, column, code, message}]; never a CNIC or a phone number
  -- The rows of the file, encrypted because they hold CNICs and phone numbers. Kept only between preview and import.
  rows_enc         text CHECK (rows_enc IS NULL OR rows_enc LIKE 'enc:v1:%'),
  created_by       uuid NOT NULL,
  created_by_name  text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  committed_at     timestamptz,
  CONSTRAINT import_jobs_school_id_id UNIQUE (school_id, id),
  CONSTRAINT import_jobs_committed CHECK ((status = 'committed') = (committed_at IS NOT NULL)),
  CONSTRAINT import_jobs_rows_gone CHECK (status <> 'committed' OR rows_enc IS NULL)
);
CREATE INDEX import_jobs_waiting ON import_jobs (school_id, created_at) WHERE rows_enc IS NOT NULL;

CREATE TRIGGER import_jobs_updated_at BEFORE UPDATE ON import_jobs FOR EACH ROW EXECUTE FUNCTION set_updated_at();
ALTER TABLE import_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE import_jobs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON import_jobs USING (school_id = app_school_id() OR app_role() = 'system') WITH CHECK (school_id = app_school_id() OR app_role() = 'system');
GRANT SELECT, INSERT, UPDATE ON import_jobs TO app_api;
