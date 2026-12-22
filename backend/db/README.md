# Database migrations

Hand-written SQL, applied in order. Prisma Migrate is not used; `prisma/schema/*.prisma` mirrors the SQL for the client only.

## Naming and ownership
- `backend/db/migrations/NNNN_snake_case.sql`, numbers contiguous from `0000` (the test harness rejects gaps and bad names).
- Existing: `0000_init` (role, helpers), `0001_platform_tenancy` (schools, school_settings, staff_profiles), `0002_academic_structure`. Tasks add `0003`..`0009`, one number per owner.
- Never edit an applied migration; add a new one. Add the matching `prisma/schema/NN_*.prisma` models and run `npm run prisma:generate:v2`.
- Run all DB tests: `npm run test:db` (PGlite, real Postgres). Use `createTestDb()` and `withSchool(schoolId, role, fn)` from `test/db/harness.ts`.

## Template for a business table
```sql
CREATE TABLE things (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id   uuid NOT NULL REFERENCES schools(id),
  -- parent refs use composite FKs so rows cannot link across schools:
  class_id    uuid NOT NULL,
  name        text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz,                       -- only where soft delete applies
  CONSTRAINT things_school_id_id UNIQUE (school_id, id),
  CONSTRAINT things_class_fk FOREIGN KEY (school_id, class_id) REFERENCES classes (school_id, id)
);
CREATE UNIQUE INDEX things_school_name ON things (school_id, name) WHERE deleted_at IS NULL; -- uniques always include school_id
CREATE TRIGGER things_updated_at BEFORE UPDATE ON things FOR EACH ROW EXECUTE FUNCTION set_updated_at();
ALTER TABLE things ENABLE ROW LEVEL SECURITY;
ALTER TABLE things FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON things
  USING (school_id = app_school_id() OR app_role() = 'system')
  WITH CHECK (school_id = app_school_id() OR app_role() = 'system');
GRANT SELECT, INSERT, UPDATE, DELETE ON things TO app_api;  -- minimal grants; no default privileges
```
`test/db/rls.spec.ts` enumerates `pg_class`, so a table missing FORCE RLS, the `tenant_isolation` policy (USING and WITH CHECK) or `school_id NOT NULL` fails automatically. A deliberate exception (platform table) must be added to `PLATFORM_TABLES` in that test with its own policy tests.

## Platform tables
Writable only when `app_role() IN ('super_admin','system')` (see `schools`). A school's users may get a SELECT policy limited to their own row.

## Runtime contract
API connects as `app_api` (set its password outside migrations). Per request, in one transaction: `SELECT set_config('app.school_id', $1, true)` and `set_config('app.role', $2, true)`. No school set means no rows. Role `system` is set only by server code (jobs, webhook), never from client input. Tests run as superuser in PGlite, so the harness issues `SET LOCAL ROLE app_api`.
