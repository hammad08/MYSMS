# School Management System: build plan v2

Replaces `ARCHITECTURE.md` (single school). Source of truth for behaviour: the project's Design Document and `ui-design-spec.md` (approved 22 Dec 2026). Where this file and the Design Document disagree, the Design Document wins; tell the owner.

## Decisions from the owner (22 Dec 2026)

1. Re-plan and build to the approved design: many schools, Supabase, PDFs over WhatsApp.
2. Results and diary: one message (with its own PDF) per student, even for siblings sharing a number. Notices: sent once per family.
3. Urdu on printed PDFs: keep Noto Naskh.
4. Earlier answers still apply: late cut-off 08:30 and configurable, entry scan only, teacher reviews before anyone is marked absent, lost cards reissued (old one invalid), corrections audited, no parent alerts for attendance yet.
5. Rules confirmed: absent exam mark = 0 and fail, incomplete results never sent or printed, pass mark 33/40/50 per school, Sunday weekly off.

Notice "once per family": students share a family when `father_cnic_hash` matches (or, if no CNIC, the same WhatsApp number). The notice goes to one number per family: the one on the first student by name. Preview shows the others as `same_family`.

## Stack

| Layer | Choice |
|---|---|
| Android | Kotlin, Compose, Room, WorkManager, CameraX + ML Kit, Retrofit, Hilt (unchanged) |
| API | Node.js TypeScript, NestJS (kept), one API for the app, jobs and webhook |
| Data | Supabase Postgres, Auth and Storage |
| DB access | Prisma client with `engineType = "client"` and `@prisma/adapter-pg`; schema split into `backend/prisma/schema/*.prisma`; **SQL migrations written by hand** in `backend/db/migrations/NNNN_name.sql` (Prisma Migrate cannot run here and is not used) |
| Queue | Table in Postgres, claimed with `FOR UPDATE SKIP LOCKED`. **No Redis, no BullMQ** |
| PDFs | pdf-lib, Noto Naskh (done), layouts follow the printed-page mockups |
| Tests | Jest. Database behaviour is tested on **PGlite** (real Postgres in WASM) so migrations, constraints and RLS are really executed |

Spike result (22 Dec): `PRISMA_SCHEMA_ENGINE_BINARY=/bin/true PRISMA_ENGINES_CHECKSUM_IGNORE_MISSING=1 npx prisma generate` works offline from the registry; Prisma + adapter-pg + PGlite (`@electric-sql/pglite-socket`) ran queries; RLS isolated two schools and blocked a cross-school insert. Not testable here: Supabase Auth, Supabase Storage, the real Meta API, Android builds.

## Multi-school isolation

- Every business table has `school_id uuid not null`, `created_at`, `updated_at`, `deleted_at` (soft delete). Unique constraints include `school_id`.
- Every such table: `ENABLE` and `FORCE ROW LEVEL SECURITY`, policy `tenant_isolation` with `USING` and `WITH CHECK` of `school_id = app_school_id() OR app_role() = 'system'`.
- Helper functions (migration 0001): `app_school_id()` = `NULLIF(current_setting('app.school_id', true), '')::uuid`; `app_role()` = `NULLIF(current_setting('app.role', true), '')`.
- Platform tables (`schools`, platform WhatsApp config and templates, `usage_counters` reads) are readable and writable by `app_role() = 'super_admin'` or `'system'`; `schools` is also readable by its own admins (their row only).
- The API connects as `app_api` (`NOSUPERUSER NOBYPASSRLS`). Per request it opens a transaction, runs `SELECT set_config('app.school_id', $1, true)` and `set_config('app.role', $2, true)`. Jobs and the webhook set role `system` in server code only; a client can never choose it.
- No school set means no rows (fail closed). On Supabase, Prisma connects as `app_api`, never as `postgres`.
- In tests, PGlite ignores the login user, so the harness runs `SET LOCAL ROLE app_api` inside each transaction.

## Auth and roles

Supabase Auth; the API verifies the Supabase JWT (secret or JWKS from env) and reads `app_metadata.school_id` and `app_metadata.role` (`super_admin`, `admin`, `teacher`). The app talks only to the API (`/auth/login|refresh|logout` proxy Supabase). Staff accounts are created by the API through the Supabase admin API (behind an interface, with a fake for tests). Teachers see only their assigned sections and subjects.

| Action | Super Admin | Admin | Teacher |
|---|---|---|---|
| Create schools and first admin | yes | no | no |
| School setup, students (with CNIC), grading, exams config, publish | no | yes | no |
| Students (no CNIC), marks entry, attendance, diary and diary send | no | yes | own sections |
| Send results, send notices, approve notices, retry | no | yes | no |
| Draft and submit a notice | no | yes | yes |
| Platform WhatsApp settings and templates, usage of all schools | yes | no | no |

## WhatsApp

One platform number for all schools, configured by the Super Admin. Every message names the school. Four templates in `en` and `ur`: `result_report` (document header, 7 variables), `school_notice` (text, 3), `school_notice_pdf` (document header, 2), `daily_diary` (document header, 5). Variable values are single line. Send flow: build the student's PDF, store it privately, upload to Meta's media endpoint, send the template with the media id, update from the webhook. Language follows the student's `preferred_language`, else the school default. Students without `whatsapp_opt_in`, without a valid number, or opted out by a STOP reply are `skipped`. Retries: up to 3 with growing delay; permanent errors wait for a manual retry after the number is fixed. Message statuses: pending, sent, delivered, read, failed, skipped, cancelled. The unique `idempotency_key` includes school, student, kind, session, term or date and version.

## Attendance and QR

QR text holds a signed token (school, student, `qr_version`) signed with a per-school Ed25519 key. The phone caches the section's students and the school public key and verifies scans offline. Regenerating raises `qr_version` and the old card fails. `POST /attendance/sync` takes client-generated ids and returns accepted, duplicate and conflict lists; the first entry stays, admin edits win. Staff must tap Save attendance; nothing counts as marked until then (UI spec). Unscanned students are set to Absent in the list for checking. Percentage = (present + late) / days attendance was taken; leave days are shown separately.

## Working rules for agents

- One task, one owner folder (see `tasks_v2.json`, field `owns`). Do not edit files outside it. If a shared file must change (`app.module.ts`, a migration someone else owns), say so in the report; the coordinator makes the change.
- Every database change is a new numbered SQL migration under `backend/db/migrations/` owned by one task, plus the matching `backend/prisma/schema/NN_*.prisma` file. Never edit an applied migration.
- Every new table follows the RLS pattern above and ships with isolation tests on PGlite.
- Tests that depend on SQL behaviour (unique, partial index, RLS, transactions, queue claims) must run on PGlite, not on a mocked Prisma.
- Money of academic data: marks and percentages are decimals (decimal.js), never floats.
- Never log or return secrets, tokens, CNIC or full phone numbers.
- Reuse code from the first build in `backend/src` where the task's `reuse` field points to it, adding `school_id` handling; keep its tests passing or update them with a reason.

## What carries over from the first build

Calculation functions in `src/results/results.calc.ts` and `src/grading/bands.ts` (verified on 3,000 cases), `src/exams/decimal.ts`, phone and CSV helpers in `src/students`, webhook signature code, outbox retry classification ideas, `src/common/pdf-text` (Urdu), PDF layouts as a starting point, audit sanitising.

## Needs from the owner (cannot be done from this workspace)

- A Supabase project (database, auth, storage) and its keys.
- A Meta business account with WhatsApp Cloud API, business verification, the platform number, and the eight template submissions.
- A native Urdu speaker to approve the Urdu template wording.
- A decision on where the Node API is hosted.
- Android: either allow the SDK, Gradle and Maven hosts for this workspace, or link your computer in the Claude desktop app so builds and the emulator run there.

## Changes agreed on 22 Dec 2026 (review of plan)

- **What a teacher may send:** an admin chooses it for each teacher, when adding them or later: `can_send_results`, `can_send_diary`, `can_send_notices`, all off at first. A teacher sends only to the parents of their own sections. Sending results locks the marks; only an admin unlocks them. (Decided by the owner on 23 December 2026; before, one flag covered diary and notices, and results were for admins only.)
- **Gate scanner role:** a limited login that can only scan and sync attendance, for the school's gate device.
- **Year rollover:** promoting students to the next class and year, transfers and withdrawals (task YR1, after the pilot).
- **PDF retention:** stored PDFs are deleted after 7 days. Meta keeps its own copy of sent media.
- **Pilot scope:** first real send needs students, marks, results, diary, notices, attendance and QR. Excel import (ST2) was moved ahead of the pilot. Deferred until after the pilot: notice approval and CNIC family dedupe (NA1), usage counters and Super Admin screens (UC1, AN9), year rollover (YR1). Schools are created by script for the pilot. Until NA1, notices to siblings sharing a number are de-duplicated by phone number only.
- **Bundles:** tasks are merged into bundles (BD1 to BD4) to cut agent cold starts. Agents port code from `backend/src-v1-reference/` instead of rewriting it.
- **Outside work starts now (owner):** Supabase project, Meta business verification, WhatsApp number, template submission (EX1, QA5).
- **Agents:** up to 3 at once on this machine, to be watched for memory.
