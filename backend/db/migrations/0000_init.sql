-- 0000_init: roles, helper functions, shared trigger functions.
-- gen_random_uuid() is built into Postgres 13+ (PGlite and Supabase), so pgcrypto is not required here.

-- The API role. NOSUPERUSER NOBYPASSRLS so row level security always applies.
-- The password (and LOGIN on Supabase) is set by operations outside this file; never put secrets in migrations.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_api') THEN
    CREATE ROLE app_api LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  ELSE
    ALTER ROLE app_api NOSUPERUSER NOBYPASSRLS;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO app_api;

-- Per-request context, set by the API with set_config(..., true) inside a transaction.
CREATE FUNCTION app_school_id() RETURNS uuid
  LANGUAGE sql STABLE
  AS $$ SELECT NULLIF(current_setting('app.school_id', true), '')::uuid $$;

CREATE FUNCTION app_role() RETURNS text
  LANGUAGE sql STABLE
  AS $$ SELECT NULLIF(current_setting('app.role', true), '') $$;

GRANT EXECUTE ON FUNCTION app_school_id() TO app_api;
GRANT EXECUTE ON FUNCTION app_role() TO app_api;

-- Keeps updated_at current. Attach to every table that has the column.
CREATE FUNCTION set_updated_at() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END
$$;
