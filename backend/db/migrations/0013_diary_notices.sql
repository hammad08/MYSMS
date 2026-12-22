-- 0013_diary_notices (task SN3): the daily diary with its versions, and notices.
-- A diary is one entry per section and day. Every edit adds a diary_versions row, so what parents were sent can always be shown.
-- Sending goes through the outbox (0009); message_batches.ref carries diary_id or notice_id.

CREATE TABLE diary_entries (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id          uuid NOT NULL REFERENCES schools(id),
  section_id         uuid NOT NULL,
  date               date NOT NULL,
  version            integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  last_sent_version  integer,
  created_by         uuid NOT NULL,               -- auth user id
  created_by_name    text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  deleted_at         timestamptz,
  CONSTRAINT diary_entries_sent_version CHECK (last_sent_version IS NULL OR last_sent_version BETWEEN 1 AND version),
  CONSTRAINT diary_entries_school_id_id UNIQUE (school_id, id),
  CONSTRAINT diary_entries_section_fk FOREIGN KEY (school_id, section_id) REFERENCES sections (school_id, id)
);
CREATE UNIQUE INDEX diary_entries_one_per_day ON diary_entries (school_id, section_id, date) WHERE deleted_at IS NULL;
CREATE INDEX diary_entries_date ON diary_entries (school_id, date DESC);

-- lines: [{subject_id, subject_name, homework, notes, deadline}], in the class's subject order. The name is kept as it was when written.
CREATE TABLE diary_versions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id       uuid NOT NULL REFERENCES schools(id),
  diary_id        uuid NOT NULL,
  version         integer NOT NULL CHECK (version >= 1),
  lines           jsonb NOT NULL CHECK (jsonb_typeof(lines) = 'array' AND jsonb_array_length(lines) > 0),
  edited_by       uuid NOT NULL,
  edited_by_name  text,
  edited_at       timestamptz NOT NULL DEFAULT now(),
  sent_at         timestamptz,                    -- first time this version was queued for a parent
  CONSTRAINT diary_versions_school_id_id UNIQUE (school_id, id),
  CONSTRAINT diary_versions_one UNIQUE (school_id, diary_id, version),
  CONSTRAINT diary_versions_entry_fk FOREIGN KEY (school_id, diary_id) REFERENCES diary_entries (school_id, id)
);

-- pending_approval, approved and rejected belong to the approval workflow (NA1). Until then a notice goes from draft to sent.
CREATE TABLE notices (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id          uuid NOT NULL REFERENCES schools(id),
  title              text NOT NULL CHECK (length(btrim(title)) > 0),
  body               text NOT NULL CHECK (length(btrim(body)) > 0),
  language           text NOT NULL CHECK (language IN ('en', 'ur')),   -- of title and body
  translation_title  text,                                             -- the same notice in the other language, optional
  translation_body   text,
  status             text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending_approval', 'approved', 'rejected', 'sent')),
  audience_type      text CHECK (audience_type IN ('all', 'class', 'section', 'student')),
  audience_ref       uuid,                                             -- class, section or student id; null for all
  as_pdf             boolean NOT NULL DEFAULT false,
  created_by         uuid NOT NULL,
  created_by_name    text,
  submitted_at       timestamptz,
  approved_by        uuid,
  approved_at        timestamptz,
  rejection_reason   text,
  sent_at            timestamptz,                                      -- last send
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  deleted_at         timestamptz,
  CONSTRAINT notices_audience CHECK ((audience_type IS NULL OR audience_type = 'all') = (audience_ref IS NULL)),
  CONSTRAINT notices_translation CHECK (translation_title IS NULL OR translation_body IS NOT NULL),
  CONSTRAINT notices_school_id_id UNIQUE (school_id, id)
);
CREATE INDEX notices_list ON notices (school_id, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX message_batches_notice ON message_batches (school_id, created_at DESC) WHERE kind = 'notice';

CREATE TRIGGER diary_entries_updated_at BEFORE UPDATE ON diary_entries FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER notices_updated_at BEFORE UPDATE ON notices FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['diary_entries', 'diary_versions', 'notices'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (school_id = app_school_id() OR app_role() = ''system'') WITH CHECK (school_id = app_school_id() OR app_role() = ''system'')', t);
  END LOOP;
END
$$;
GRANT SELECT, INSERT, UPDATE ON diary_entries, notices TO app_api;
GRANT SELECT, INSERT, UPDATE (sent_at) ON diary_versions TO app_api;
