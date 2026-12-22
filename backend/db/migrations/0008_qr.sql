-- 0008_qr (task BD4): one Ed25519 key pair per school for signing QR cards. The private key is stored encrypted (AES-256-GCM,
-- FieldEncryptionService) and never leaves the API. students.qr_version (0003) is the version a valid card must carry.

CREATE TABLE school_qr_keys (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id        uuid NOT NULL REFERENCES schools(id),
  public_key       text NOT NULL,        -- base64, raw 32 bytes
  private_key_enc  text NOT NULL CHECK (private_key_enc LIKE 'enc:v1:%'),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT school_qr_keys_one_per_school UNIQUE (school_id)
);
CREATE TRIGGER school_qr_keys_updated_at BEFORE UPDATE ON school_qr_keys FOR EACH ROW EXECUTE FUNCTION set_updated_at();
ALTER TABLE school_qr_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE school_qr_keys FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON school_qr_keys
  USING (school_id = app_school_id() OR app_role() = 'system')
  WITH CHECK (school_id = app_school_id() OR app_role() = 'system');
GRANT SELECT, INSERT, UPDATE ON school_qr_keys TO app_api;  -- UPDATE only for re-encrypting with a new FIELD_ENC_KEY
