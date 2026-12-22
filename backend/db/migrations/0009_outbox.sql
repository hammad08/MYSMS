-- 0009_outbox (task BD3): WhatsApp platform config, template registry, send batches and the message outbox (the queue).
-- Platform tables (whatsapp_platform_config, whatsapp_templates) belong to no school: only super_admin and system may touch them.
-- Business tables (message_batches, messages) follow the standard tenant_isolation pattern.

-- ---------------------------------------------------------------- whatsapp_platform_config (one row for the whole platform)
CREATE TABLE whatsapp_platform_config (
  id                 boolean PRIMARY KEY DEFAULT true CHECK (id),   -- singleton
  phone_number_id    text,
  waba_id            text,
  -- Secrets are AES-256-GCM ciphertext (enc:v1:...). They are never returned by the API and never logged.
  access_token_enc   text CHECK (access_token_enc IS NULL OR access_token_enc LIKE 'enc:v1:%'),
  app_secret_enc     text CHECK (app_secret_enc IS NULL OR app_secret_enc LIKE 'enc:v1:%'),
  verify_token_enc   text CHECK (verify_token_enc IS NULL OR verify_token_enc LIKE 'enc:v1:%'),
  api_version        text NOT NULL DEFAULT 'v21.0' CHECK (api_version ~ '^v[0-9]+\.[0-9]+$'),
  send_rate_per_sec  integer NOT NULL DEFAULT 10 CHECK (send_rate_per_sec BETWEEN 1 AND 80),   -- global pacing of the worker
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER whatsapp_platform_config_updated_at BEFORE UPDATE ON whatsapp_platform_config FOR EACH ROW EXECUTE FUNCTION set_updated_at();
ALTER TABLE whatsapp_platform_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE whatsapp_platform_config FORCE ROW LEVEL SECURITY;
CREATE POLICY platform_all ON whatsapp_platform_config
  USING (app_role() IN ('super_admin', 'system'))
  WITH CHECK (app_role() IN ('super_admin', 'system'));
GRANT SELECT, INSERT, UPDATE ON whatsapp_platform_config TO app_api;

-- ---------------------------------------------------------------- whatsapp_templates (4 names x en/ur)
CREATE TABLE whatsapp_templates (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name              text NOT NULL CHECK (name ~ '^[a-z0-9_]+$'),
  language          text NOT NULL CHECK (language IN ('en', 'ur')),
  category          text NOT NULL DEFAULT 'UTILITY' CHECK (category IN ('UTILITY', 'MARKETING', 'AUTHENTICATION')),
  status            text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending', 'approved', 'rejected', 'paused', 'disabled')),
  variable_count    integer NOT NULL CHECK (variable_count BETWEEN 0 AND 20),
  header_type       text NOT NULL DEFAULT 'none' CHECK (header_type IN ('none', 'document')),
  body              text,
  footer            text,
  sample_values     jsonb NOT NULL DEFAULT '[]'::jsonb,
  meta_template_id  text,
  rejection_reason  text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT whatsapp_templates_name_language UNIQUE (name, language)
);
CREATE TRIGGER whatsapp_templates_updated_at BEFORE UPDATE ON whatsapp_templates FOR EACH ROW EXECUTE FUNCTION set_updated_at();
ALTER TABLE whatsapp_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE whatsapp_templates FORCE ROW LEVEL SECURITY;
CREATE POLICY platform_all ON whatsapp_templates
  USING (app_role() IN ('super_admin', 'system'))
  WITH CHECK (app_role() IN ('super_admin', 'system'));
GRANT SELECT, INSERT, UPDATE ON whatsapp_templates TO app_api;

-- The eight registry rows start as drafts; the Super Admin submits them and records Meta's decision.
INSERT INTO whatsapp_templates (name, language, variable_count, header_type)
SELECT t.name, l.language, t.variable_count, t.header_type
FROM (VALUES ('result_report', 7, 'document'), ('school_notice', 3, 'none'), ('school_notice_pdf', 2, 'document'), ('daily_diary', 5, 'document')) AS t(name, variable_count, header_type)
CROSS JOIN (VALUES ('en'), ('ur')) AS l(language);

-- ---------------------------------------------------------------- message_batches (one per send action)
CREATE TABLE message_batches (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id        uuid NOT NULL REFERENCES schools(id),
  kind             text NOT NULL CHECK (kind IN ('result', 'notice', 'diary')),
  label            text,
  ref              jsonb NOT NULL DEFAULT '{}'::jsonb,   -- what was sent to whom: section, session, term, notice id, audience ...
  created_by       uuid,
  created_by_name  text,
  total            integer NOT NULL DEFAULT 0 CHECK (total >= 0),       -- items offered to the queue
  skipped          integer NOT NULL DEFAULT 0 CHECK (skipped >= 0),     -- no consent, opted out or invalid number at enqueue time
  duplicates       integer NOT NULL DEFAULT 0 CHECK (duplicates >= 0),  -- items that already existed (idempotency key)
  cancelled_at     timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT message_batches_school_id_id UNIQUE (school_id, id)
);
CREATE INDEX message_batches_school_created ON message_batches (school_id, created_at DESC);
CREATE TRIGGER message_batches_updated_at BEFORE UPDATE ON message_batches FOR EACH ROW EXECUTE FUNCTION set_updated_at();
ALTER TABLE message_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE message_batches FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON message_batches
  USING (school_id = app_school_id() OR app_role() = 'system')
  WITH CHECK (school_id = app_school_id() OR app_role() = 'system');
GRANT SELECT, INSERT, UPDATE ON message_batches TO app_api;

-- ---------------------------------------------------------------- messages (the outbox / queue)
CREATE TABLE messages (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id        uuid NOT NULL REFERENCES schools(id),
  batch_id         uuid NOT NULL,
  student_id       uuid NOT NULL,
  guardian_id      uuid,
  kind             text NOT NULL CHECK (kind IN ('result', 'notice', 'diary')),
  -- unique per school: school + student + kind + session + term/date + version (built by the caller)
  idempotency_key  text NOT NULL CHECK (length(idempotency_key) BETWEEN 8 AND 200),
  recipient_e164   text CHECK (recipient_e164 IS NULL OR recipient_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  template_name    text NOT NULL,
  language         text NOT NULL CHECK (language IN ('en', 'ur')),
  variables        jsonb NOT NULL DEFAULT '[]'::jsonb,   -- ordered array of single-line strings
  media_ref        text,        -- private storage path of the PDF (the worker loads it and uploads it to Meta)
  media_filename   text,
  media_id         text,        -- Meta media id once uploaded (shared by every row with the same media_ref)
  media_uploaded_at timestamptz,
  status           text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'delivered', 'read', 'failed', 'skipped', 'cancelled')),
  attempts         integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at  timestamptz NOT NULL DEFAULT now(),   -- also the worker's lease while a row is being sent
  meta_message_id  text,
  error_code       text,        -- failure code, or the skip / cancel reason (NO_CONSENT, OPTED_OUT, ...)
  error_message    text,        -- scrubbed: no tokens, no phone numbers
  sent_at          timestamptz,
  delivered_at     timestamptz,
  read_at          timestamptz,
  version          integer NOT NULL DEFAULT 1,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT messages_school_id_id UNIQUE (school_id, id),
  CONSTRAINT messages_idempotency UNIQUE (school_id, idempotency_key),
  CONSTRAINT messages_batch_fk FOREIGN KEY (school_id, batch_id) REFERENCES message_batches (school_id, id),
  CONSTRAINT messages_student_fk FOREIGN KEY (school_id, student_id) REFERENCES students (school_id, id),
  CONSTRAINT messages_guardian_fk FOREIGN KEY (school_id, guardian_id) REFERENCES guardians (school_id, id),
  CONSTRAINT messages_number_unless_skipped CHECK (status IN ('skipped', 'cancelled') OR recipient_e164 IS NOT NULL),
  CONSTRAINT messages_variables_array CHECK (jsonb_typeof(variables) = 'array')
);
-- Meta message ids are globally unique; the webhook finds the tenant through this index.
CREATE UNIQUE INDEX messages_meta_message_id ON messages (meta_message_id) WHERE meta_message_id IS NOT NULL;
-- The worker's claim query.
CREATE INDEX messages_due ON messages (next_attempt_at, created_at) WHERE status = 'pending';
CREATE INDEX messages_batch ON messages (school_id, batch_id, status);
CREATE INDEX messages_student ON messages (school_id, student_id, created_at DESC);
CREATE INDEX messages_recipient_pending ON messages (recipient_e164) WHERE status = 'pending';
CREATE INDEX messages_media_ref ON messages (school_id, media_ref) WHERE media_id IS NOT NULL;

CREATE FUNCTION messages_bump_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.version = OLD.version + 1;
  RETURN NEW;
END
$$;
CREATE TRIGGER messages_version BEFORE UPDATE ON messages FOR EACH ROW EXECUTE FUNCTION messages_bump_version();
CREATE TRIGGER messages_updated_at BEFORE UPDATE ON messages FOR EACH ROW EXECUTE FUNCTION set_updated_at();
ALTER TABLE messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE messages FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON messages
  USING (school_id = app_school_id() OR app_role() = 'system')
  WITH CHECK (school_id = app_school_id() OR app_role() = 'system');
GRANT SELECT, INSERT, UPDATE ON messages TO app_api;
