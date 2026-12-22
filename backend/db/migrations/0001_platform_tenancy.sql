-- 0001_platform_tenancy: schools (platform table), school_settings, staff_profiles.

-- ---------------------------------------------------------------- schools
CREATE TABLE schools (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL CHECK (length(btrim(name)) > 0),
  is_active   boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz
);
CREATE TRIGGER schools_updated_at BEFORE UPDATE ON schools FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE schools ENABLE ROW LEVEL SECURITY;
ALTER TABLE schools FORCE ROW LEVEL SECURITY;
-- Platform table: only super_admin and system may read or write everything.
CREATE POLICY platform_all ON schools
  USING (app_role() IN ('super_admin', 'system'))
  WITH CHECK (app_role() IN ('super_admin', 'system'));
-- A school's own users may read just their own row.
CREATE POLICY own_school_read ON schools FOR SELECT
  USING (id = app_school_id());
GRANT SELECT, INSERT, UPDATE ON schools TO app_api;

-- ---------------------------------------------------------------- school_settings
CREATE TABLE school_settings (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id               uuid NOT NULL REFERENCES schools(id),
  default_language        text NOT NULL DEFAULT 'en' CHECK (default_language IN ('en', 'ur')),
  late_cutoff             time NOT NULL DEFAULT '08:30',
  pass_mark_preset        smallint NOT NULL DEFAULT 33 CHECK (pass_mark_preset IN (33, 40, 50)),
  weekly_off              smallint NOT NULL DEFAULT 0 CHECK (weekly_off BETWEEN 0 AND 6), -- 0 = Sunday
  admission_prefix        text NOT NULL DEFAULT '',
  admission_include_year  boolean NOT NULL DEFAULT true,
  admission_digits        smallint NOT NULL DEFAULT 4 CHECK (admission_digits BETWEEN 1 AND 8),
  created_at              timestamptz NOT NULL DEFAULT now(),
  updated_at              timestamptz NOT NULL DEFAULT now(),
  deleted_at              timestamptz,
  CONSTRAINT school_settings_one_per_school UNIQUE (school_id)
);
CREATE TRIGGER school_settings_updated_at BEFORE UPDATE ON school_settings FOR EACH ROW EXECUTE FUNCTION set_updated_at();
ALTER TABLE school_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE school_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON school_settings
  USING (school_id = app_school_id() OR app_role() = 'system')
  WITH CHECK (school_id = app_school_id() OR app_role() = 'system');
GRANT SELECT, INSERT, UPDATE, DELETE ON school_settings TO app_api;

-- ---------------------------------------------------------------- staff_profiles
CREATE TABLE staff_profiles (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id           uuid NOT NULL REFERENCES schools(id),
  auth_user_id        uuid NOT NULL, -- Supabase auth.users.id (no FK: auth schema is outside our migrations)
  role                text NOT NULL CHECK (role IN ('admin', 'teacher')),
  name                text NOT NULL CHECK (length(btrim(name)) > 0),
  email               text,
  phone               text,
  preferred_language  text NOT NULL DEFAULT 'en' CHECK (preferred_language IN ('en', 'ur')),
  is_active           boolean NOT NULL DEFAULT true,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  deleted_at          timestamptz,
  CONSTRAINT staff_profiles_school_id_id UNIQUE (school_id, id) -- target for composite tenant-safe FKs
);
CREATE UNIQUE INDEX staff_profiles_school_auth_user ON staff_profiles (school_id, auth_user_id) WHERE deleted_at IS NULL;
CREATE TRIGGER staff_profiles_updated_at BEFORE UPDATE ON staff_profiles FOR EACH ROW EXECUTE FUNCTION set_updated_at();
ALTER TABLE staff_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE staff_profiles FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON staff_profiles
  USING (school_id = app_school_id() OR app_role() = 'system')
  WITH CHECK (school_id = app_school_id() OR app_role() = 'system');
GRANT SELECT, INSERT, UPDATE, DELETE ON staff_profiles TO app_api;
