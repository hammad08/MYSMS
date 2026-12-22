-- Extras that Prisma cannot express. Apply AFTER the generated table-creation migration.
-- (Generate that one with: prisma migrate diff --from-empty --to-schema-datamodel prisma/schema.prisma --script
--  and save it as prisma/migrations/0000_init/migration.sql so it sorts before this file.)

-- One active QR card per student.
CREATE UNIQUE INDEX "qr_cards_one_active_per_student"
  ON "qr_cards" ("student_id") WHERE "status" = 'active';

-- Teacher assignment uniqueness when subject_id IS NULL (NULLs are distinct in unique indexes).
CREATE UNIQUE INDEX "teacher_assignments_null_subject_uniq"
  ON "teacher_assignments" ("teacher_id", "session_id", "class_id", "section_id")
  WHERE "subject_id" IS NULL;

-- Domain checks.
ALTER TABLE "terms" ADD CONSTRAINT "terms_number_chk" CHECK ("number" IN (1, 2, 3));
ALTER TABLE "exam_subject_config" ADD CONSTRAINT "esc_marks_chk"
  CHECK ("max_marks" > 0 AND "pass_marks" >= 0 AND "pass_marks" <= "max_marks");
ALTER TABLE "marks" ADD CONSTRAINT "marks_nonneg_chk"
  CHECK ("obtained_marks" IS NULL OR "obtained_marks" >= 0);
CREATE UNIQUE INDEX "grading_scales_one_active_per_session"
  ON "grading_scales" ("session_id") WHERE "is_active";
CREATE UNIQUE INDEX "academic_sessions_one_current"
  ON "academic_sessions" ("is_current") WHERE "is_current";

-- Audit log is append-only.
REVOKE UPDATE, DELETE, TRUNCATE ON "audit_logs" FROM PUBLIC;
-- Also block the table owner (REVOKE does not bind owners/superusers' app role) via trigger.
CREATE OR REPLACE FUNCTION audit_logs_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER audit_logs_no_update_delete
  BEFORE UPDATE OR DELETE ON "audit_logs"
  FOR EACH ROW EXECUTE FUNCTION audit_logs_immutable();
CREATE TRIGGER audit_logs_no_truncate
  BEFORE TRUNCATE ON "audit_logs"
  FOR EACH STATEMENT EXECUTE FUNCTION audit_logs_immutable();
-- If the app connects as a dedicated non-owner role, also run:
--   GRANT SELECT, INSERT ON audit_logs TO <app_role>;

-- Down (manual): DROP TRIGGER ...; DROP FUNCTION audit_logs_immutable(); DROP INDEX ...; ALTER TABLE ... DROP CONSTRAINT ...;

-- At most one primary guardian per student (also enforced in the service transaction).
CREATE UNIQUE INDEX "guardians_one_primary_per_student"
  ON "guardians" ("student_id") WHERE "is_primary" = true;
