# Backend security review (task Q03)

Reviewer scope: `/home/claude/backend` (NestJS API + worker), `prisma/`, `infra/docker-compose.yml`, `backend/Dockerfile`, `.github/workflows`, `openapi/openapi.yaml`, against ARCHITECTURE.md sections 1, 4 and 8. Review date 2026-12-22. No source file was changed.

**Sign-off status: NOT signed off.** 0 critical, 3 high, 9 medium, 12 low findings (24 total). The three high findings (F-01, F-02, F-03) and F-08/F-09 (the stack does not deploy cleanly as shipped) should be fixed before any real data or WhatsApp credentials are loaded.

## How this was verified

Previous agents wrote the code and its tests, so claims were checked independently:

* **Static reading** of every file listed in the task. Line numbers below are from the files as they stood during the review. `src/cards` and `src/reports` were being edited by another agent; I only read them for the checks that touch them (QR handling, PDF text sanitising, scope-before-cache) and ignored half-finished state. `reports/reports-pdf.spec.ts` had 2 failing tests when I ran the full suite (444 pass, 2 fail); I did not investigate them.
* **Route table built from the real decorators**, not from the docs: a throwaway script loaded the 23 controller classes (21 files) and read `Reflect` metadata (`path`, `method`, `roles`, `isPublic`, `audited`, `__guards__`) for every handler. 84 handlers found. OpenAPI lists 64 paths; the code has 3 paths that the spec lacks (F-24).
* **Live probe of the guard layer**: the real `AppModule` was booted with a stubbed Prisma client (no database) and every one of the 84 routes was called with no token, a teacher JWT and a gate JWT. This proves the global guards and role/gate behaviour end to end. It does **not** prove scope logic that depends on database rows; that was verified by reading the code and by the existing jest suites (which mock Prisma).
* **Small experiments**: webhook signature cases against the real controller; config validation of weak secrets; `stripSecrets` and `csvCell` edge cases; Argon2 parameters and throughput; login-throttle behaviour; `npm audit --omit=dev` (registry reachable).
* Throwaway scripts live in `/tmp/claude-0/-home-claude/925ac85d-9197-5fc5-b387-2f1b9300ae91/scratchpad/` (`matrix.ts`, `e2e.ts`, `probe2.ts`). Nothing was added to `src`.

Not verifiable here (marked UNVERIFIED below): anything needing a running PostgreSQL (audit triggers, partial unique indexes, `prisma migrate deploy`), Docker build/run, the real Meta API, real teacher-scope behaviour against real rows, and the Android app.

---

# (a) Authorisation matrix

How access is decided in this code base:

1. `JwtAuthGuard` (global, `auth/auth.module.ts:30`) rejects any request without a valid HS256 bearer token unless the handler or class is `@Public()`.
2. `RolesGuard` (global, `:31`) checks `@Roles`. A **gate** user is first checked against `GATE_ALLOWLIST` (`auth/roles.guard.ts:12-19`, applied at `:43-45`): anything not on the list gets 403 even if the handler lists `gate` in `@Roles`. For admin/teacher, a route with no `@Roles` is open to any authenticated user (`roles.guard.ts:48`: fail-open, see F-12).
3. `TeacherScopeGuard` (global, `:32`) only acts on handlers decorated `@TeacherScope()`. **No handler uses that decorator** (`grep` finds only the definition, `auth/decorators.ts:21`), so the guard is dead code. Every teacher scope check is a manual call to `TeacherScopeService.assertAccess` / `allowedSections` (or the private `assertTeacherScope` in `exams.service.ts:28`) inside a service. The matrix column "Teacher scope" lists where each route does it.

Columns "Unauthenticated" and "Gate token" are measured results of the live probe (not inferred). "Unauthenticated: 401" means the global guard refused the call. A gate token reaching a handler shows as ALLOWED; everything else was 403.

| # | Method | Path (under /api/v1) | Roles in code | Teacher scope / ownership check | Audit on success | Unauthenticated | Gate token |
|---|---|---|---|---|---|---|---|
| 1 | POST | `/auth/login` | PUBLIC | n/a (public) | failures only (`auth.login_failed`) | reachable (422 on empty body) | public |
| 2 | POST | `/auth/refresh` | PUBLIC | n/a (public) | reuse only | reachable (422 on empty body) | public |
| 3 | POST | `/auth/logout` | admin, teacher, gate | own token only (`logout` checks `row.user_id === userId`) | no | 401 | ALLOWED |
| 4 | GET | `/me` | admin, teacher, gate | own id from JWT | n/a (read) | 401 | ALLOWED |
| 5 | POST | `/auth/change-password` | admin, teacher, gate | own id from JWT | service (`auth.password_changed`) | 401 | ALLOWED |
| 6 | GET | `/users` | admin | admin only | n/a (read) | 401 | 403 |
| 7 | POST | `/users` | admin | admin only | service tx | 401 | 403 |
| 8 | PATCH | `/users/:id` | admin | admin only | service tx (before/after) | 401 | 403 |
| 9 | POST | `/users/:id/reset-password` | admin | admin only | service tx | 401 | 403 |
| 10 | GET | `/teachers/:id/assignments` | admin | admin only | n/a (read) | 401 | 403 |
| 11 | PUT | `/teachers/:id/assignments` | admin | admin only | service tx (count only) | 401 | 403 |
| 12 | GET | `/audit-logs` | admin | admin only | n/a (read) | 401 | 403 |
| 13 | GET | `/sessions` | admin, teacher | none needed (reference data) | n/a (read) | 401 | 403 |
| 14 | POST | `/sessions` | admin | admin only | decorator `session.create` | 401 | 403 |
| 15 | POST | `/sessions/:id/set-current` | admin | admin only | decorator `session.set_current` | 401 | 403 |
| 16 | GET | `/classes` | admin, teacher | none needed (reference data) | n/a (read) | 401 | 403 |
| 17 | POST | `/classes` | admin | admin only | decorator `class.create` | 401 | 403 |
| 18 | GET | `/classes/:id/sections` | admin, teacher | none needed (reference data) | n/a (read) | 401 | 403 |
| 19 | POST | `/classes/:id/sections` | admin | admin only | decorator `section.create` | 401 | 403 |
| 20 | GET | `/subjects` | admin, teacher | none needed (reference data) | n/a (read) | 401 | 403 |
| 21 | POST | `/subjects` | admin | admin only | decorator `subject.create` | 401 | 403 |
| 22 | PUT | `/classes/:id/subjects` | admin | admin only | decorator `class_subjects.set` | 401 | 403 |
| 23 | GET | `/attendance/settings` | admin, teacher | none needed (reference data) | n/a (read) | 401 | 403 |
| 24 | PUT | `/attendance/settings` | admin | admin only | decorator `attendance_settings.update` | 401 | 403 |
| 25 | GET | `/students` | admin, teacher | `StudentsService.list` (students.service.ts:99): teacher limited to current session, assigned class/section pairs, active students | n/a (read) | 401 | 403 |
| 26 | POST | `/students` | admin | admin only | decorator `student.create` | 401 | 403 |
| 27 | POST | `/students/import` | admin | admin only | decorator `student.import` | 401 | 403 |
| 28 | GET | `/students/:id` | admin, teacher | `assertVisible` (students.service.ts:89) -> `TeacherScopeService.assertAccess` on the student's current enrollment | n/a (read) | 401 | 403 |
| 29 | PATCH | `/students/:id` | admin | admin only | decorator `student.update` | 401 | 403 |
| 30 | POST | `/students/:id/photo` | admin | admin only | decorator `student.photo` | 401 | 403 |
| 31 | POST | `/students/:id/enroll` | admin | admin only | decorator `student.enroll` | 401 | 403 |
| 32 | GET | `/students/:id/guardians` | admin, teacher | `assertVisible` (students.service.ts:223) | n/a (read) | 401 | 403 |
| 33 | POST | `/students/:id/guardians` | admin | admin only | decorator `guardian.create` | 401 | 403 |
| 34 | PATCH | `/students/:id/guardians/:guardianId` | admin | admin only | decorator `guardian.update` | 401 | 403 |
| 35 | POST | `/attendance/scan` | admin, gate | admin/gate only; no class scope (card decides the student) | NO | 401 | ALLOWED |
| 36 | POST | `/attendance/scan/batch` | admin, gate | same as scan | NO | 401 | ALLOWED |
| 37 | GET | `/attendance/today` | admin, teacher, gate | gate: global list of today's QR scans (name/photo only); teacher: class+section required, `assertSection` (attendance.service.ts:189) | n/a (read) | 401 | ALLOWED |
| 38 | PUT | `/attendance/manual` | admin, teacher | `assertSection` (attendance.service.ts:224) + every student_id must be in that section's roster + 7-day window | decorator | 401 | 403 |
| 39 | GET | `/attendance/unscanned` | admin, teacher | `assertSection` (:216) | n/a (read) | 401 | 403 |
| 40 | POST | `/attendance/close-day` | admin, teacher | `assertSection` (:260) + roster check + 7-day window | decorator | 401 | 403 |
| 41 | PATCH | `/attendance/:id` | admin, teacher | record -> enrollment -> `assertSection` (:315) + 7-day window | service | 401 | 403 |
| 42 | GET | `/attendance/reports/daily` | admin, teacher | `assertAccess` (attendance-reports.service.ts:64) | n/a (read) | 401 | 403 |
| 43 | GET | `/attendance/reports/monthly` | admin, teacher | `assertAccess` (:122) | n/a (read) | 401 | 403 |
| 44 | GET | `/attendance/reports/student/:id` | admin, teacher | student enrollment -> `assertAccess` (:194); unenrolled = 403 | n/a (read) | 401 | 403 |
| 45 | POST | `/students/:id/card` | admin | admin only | service | 401 | 403 |
| 46 | POST | `/cards/sheet` | admin | admin only | service (per student) | 401 | 403 |
| 47 | POST | `/cards/:id/revoke` | admin | admin only | service | 401 | 403 |
| 48 | GET | `/students/:id/card.pdf` | admin | admin only | service (reissue) | 401 | 403 |
| 49 | GET | `/exams/config` | admin, teacher | **NONE** (any teacher can read max/pass marks of any class); finding F-17 | n/a (read) | 401 | 403 |
| 50 | PUT | `/exams/config` | admin | admin only | decorator `exam_config.set` | 401 | 403 |
| 51 | GET | `/marks` | admin, teacher | `assertTeacherScope` (exams.service.ts:149), own subject-level semantics | n/a (read) | 401 | 403 |
| 52 | PUT | `/marks/bulk` | admin, teacher | `assertTeacherScope` (:178) + students must be active enrollees of the section | service (per-row old/new) | 401 | 403 |
| 53 | GET | `/grading/scales` | admin, teacher | none needed (reference data) | n/a (read) | 401 | 403 |
| 54 | PUT | `/grading/scales` | admin | admin only | service | 401 | 403 |
| 55 | GET | `/results/student/:id` | admin, teacher | enrollment of the term session -> `assertAccess` (results.service.ts:139) | n/a (read) | 401 | 403 |
| 56 | GET | `/results/class` | admin, teacher | `assertAccess` with section, or `allowedSections` filter without section (results.service.ts:147-152) | n/a (read) | 401 | 403 |
| 57 | GET | `/results/student/:id/pdf` | admin, teacher | delegates to `ResultsService.studentResult` BEFORE the PDF cache is read | n/a (read) | 401 | 403 |
| 58 | GET | `/results/class/pdf` | admin, teacher | delegates to `ResultsService.classResult` before the cache | n/a (read) | 401 | 403 |
| 59 | POST | `/reports/send/preview` | admin, teacher | `assertAccess(..., can_send_reports)` (reports-send.service.ts:60); student_ids must be members of the section (:70-73) | NO | 401 | 403 |
| 60 | POST | `/reports/send` | admin, teacher | same resolve as preview; resend additionally requires own batch (:244) | service + batch | 401 | 403 |
| 61 | POST | `/notices` | admin, teacher | `noticeScope`: any assignment with can_send_notices | service | 401 | 403 |
| 62 | GET | `/notices` | admin, teacher | `noticeScope` only; returns ALL notices (finding F-18) | n/a (read) | 401 | 403 |
| 63 | POST | `/notices/send/preview` | admin, teacher | `noticeScope(session)` + audience membership (notices.service.ts:96-170); `notice_id` NOT ownership checked (F-18) | NO | 401 | 403 |
| 64 | POST | `/notices/send` | admin, teacher | same as preview; resend requires own batch | service + batch | 401 | 403 |
| 65 | GET | `/notices/history` | admin, teacher | teacher: own batches only (notices.service.ts:325) | n/a (read) | 401 | 403 |
| 66 | GET | `/diary` | admin, teacher | `assertAccess` (diary.service.ts:130) | n/a (read) | 401 | 403 |
| 67 | POST | `/diary` | admin, teacher | `assertAccess` incl. subject (:156) | service | 401 | 403 |
| 68 | POST | `/diary/publish` | admin, teacher | `assertAccess` (:260) + only drafts of own subjects | service | 401 | 403 |
| 69 | PATCH | `/diary/:id` | admin, teacher | entry -> `assertAccess` (:194,199) + 30-day window | service | 401 | 403 |
| 70 | DELETE | `/diary/:id` | admin, teacher | entry -> `assertAccess` (:238) + 30-day window | service | 401 | 403 |
| 71 | POST | `/diary/send/preview` | admin, teacher | `assertAccess(..., can_send_notices)` (diary-send.service.ts:48) | NO | 401 | 403 |
| 72 | POST | `/diary/send` | admin, teacher | same | service + batch | 401 | 403 |
| 73 | GET | `/settings/whatsapp` | admin | admin only | n/a (read) | 401 | 403 |
| 74 | PUT | `/settings/whatsapp` | admin | admin only | decorator `whatsapp_settings.update` | 401 | 403 |
| 75 | GET | `/whatsapp/templates` | admin, teacher | none needed (template names only) | n/a (read) | 401 | 403 |
| 76 | POST | `/whatsapp/templates/sync` | admin | admin only | decorator `whatsapp_templates.sync` | 401 | 403 |
| 77 | PUT | `/whatsapp/templates/:id/purpose` | admin | admin only | decorator `whatsapp_template.select` | 401 | 403 |
| 78 | GET | `/batches/:id` | admin, teacher | `assertBatchAccess`: admin, or teacher who created the batch (outbox.service.ts:119) | n/a (read) | 401 | 403 |
| 79 | GET | `/batches/:id/messages` | admin, teacher | same | n/a (read) | 401 | 403 |
| 80 | POST | `/batches/:id/retry` | admin, teacher | same (no re-check of can_send_* flag) | service | 401 | 403 |
| 81 | POST | `/messages/:id/retry` | admin, teacher | row -> batch -> same check | service | 401 | 403 |
| 82 | GET | `/webhooks/whatsapp` | PUBLIC | n/a (public, verify_token) | n/a (read) | reachable; 403 without verify_token | public |
| 83 | POST | `/webhooks/whatsapp` | PUBLIC | n/a (public, HMAC signature) | NO (status updates) | reachable; 401 without valid HMAC | public |
| 84 | GET | `/health (no /api/v1 prefix)` | **no @Roles, not @Public** (any authenticated non-gate user) | n/a | n/a (read) | 401 | 403 |

### Endpoints with no `@Roles` or with `@Public`

| Endpoint | Status | Justification / finding |
|---|---|---|
| `POST /auth/login` | `@Public` (auth.controller.ts:13) | Must be reachable without a token. Brute-force protection is an in-memory counter with design flaws: **F-01**, **F-02**. |
| `POST /auth/refresh` | `@Public` (auth.controller.ts:18) | Must be reachable without an access token; protected by a 256-bit random refresh secret stored as HMAC. No throttling (40 rapid calls all answered 401, no 429): **F-02**. |
| `GET /webhooks/whatsapp` | `@Public` (webhook.controller.ts:11) | Meta's subscription handshake; guarded by `hub.verify_token` compared in constant time (`webhook.signature.ts:4-8`). Unthrottled: **F-02**. Response is `text/plain`, so the reflected `hub.challenge` cannot execute as HTML (tested with `<script>`). |
| `POST /webhooks/whatsapp` | `@Public` + `WebhookSignatureGuard` (webhook.controller.ts:22-23) | Meta cannot send a JWT; guarded by HMAC-SHA256 over the raw body. Unthrottled, and every unauthenticated call costs a DB read plus an AES decrypt: **F-02**. |
| `GET /health` (no `/api/v1` prefix) | **No `@Roles` and not `@Public`** (health.controller.ts:3-8) | The only handler without `@Roles`. Because it is not `@Public`, it needs a bearer token (measured: 401 without a token, 200 for teacher, 403 for gate). The compose healthcheck calls it without a token, so it can never become healthy: **F-08**. |

No other handler is public and no other handler lacks `@Roles` (class-level or method-level; a method-level `@Roles` replaces the class value). Nothing was reachable without a bearer token except the four public routes above: all 80 non-public routes (including `/health`) returned 401 to an anonymous call.

Gate accounts reach exactly six handlers: `POST /attendance/scan`, `POST /attendance/scan/batch`, `GET /attendance/today`, `GET /me`, `POST /auth/logout`, `POST /auth/change-password`. Note `scan` and `scan/batch` list only `admin, gate`, so **teachers cannot scan** (a teacher token gets 403). ARCHITECTURE 1.1 says gate is the scanner role, so this is consistent, but the project brief says "teachers/admins scan"; confirm the business rule.

---

# (b) Checks with evidence

Verdicts: **PASS**, **FAIL**, **UNVERIFIED** (could not be confirmed here). "F-nn" points to section (c).

| # | Check | Verdict | Evidence |
|---|---|---|---|
| 1 | Password hashing | **PASS** | Argon2id everywhere: `auth.service.ts:12` (`ARGON_OPTS`), user create/reset `users.service.ts` (`argon2.hash(..., ARGON_OPTS)`), change-password `auth.service.ts:133`, seed `prisma/seed.ts:20`. Measured parameters with the installed library: `m=65536,t=3,p=4`, 125 ms per hash (above the OWASP minimum). Unknown users still run one verify against a dummy hash (`auth.service.ts:76`) so timing does not reveal accounts. Minor policy gaps: F-16. |
| 2 | Login lockout | **FAIL** | 5 failures per login key and 30 per IP lock for 15 min (`login-throttle.service.ts:8`, `auth.service.ts:14,70,79-80`), checked before the password, so an anonymous attacker can lock any account, and everyone behind one IP, out. Counters are in process memory (`:18`). Reproduced: 5 anonymous failures lock `u:admin@school.test` for 900 s; 30 failures lock the IP bucket for 900 s. F-01. |
| 3 | Refresh token rotation and reuse detection | **PASS** | Token = `<family uuid>.<256-bit secret>`; only `family.HMAC-SHA256(secret)` is stored (`auth.service.ts:32-47`). Rotation claims the old row atomically (`updateMany ... revoked_at: null`, `:112-116`); presenting an already revoked token revokes the whole family and writes `auth.refresh_reuse_detected` (`:104-109`). Logout revokes the family (`:120-125`); password change, admin reset and deactivation/role change revoke all of a user's tokens (`auth.service.ts:135`, `users.service.ts:76,97`). Weaknesses (availability, lifetime, no purge): F-15. |
| 4 | JWT secrets validation | **FAIL** (low) | Signing is pinned to HS256 for sign and verify (`auth.module.ts:20`) and the secret must be at least 32 chars (`config.ts:8-9`) - that part is fine. But measured with `validateEnv`: identical access and refresh secrets are **accepted**, `aaaa...` (32 chars) is accepted, `changeme-...` is accepted, an all-zero 32-byte encryption key is accepted. The variable that actually keys the encryption, `WHATSAPP_ENC_KEY`, is not in the schema at all while the validated `SECRETS_ENCRYPTION_KEY` (`config.ts:11`) is used nowhere else. F-13. |
| 5 | Role guard applied globally | **PASS** (default-open caveat F-12) | `APP_GUARD` x3 in a `@Global()` module imported by `AppModule` (`auth.module.ts:30-32`, `app.module.ts:75`). Probe: every non-public route answered 401 anonymously. Caveat: a handler with neither `@Roles` nor `@Public` is allowed for any admin/teacher (`roles.guard.ts:48`); today only `/health` is affected. |
| 6 | Teacher scope on every route that takes a class/section/student/batch id (IDOR) | **PASS with 2 gaps** | Every id-taking teacher route was traced; see the table "Teacher scope trace" below. No cross-class read or write path was found for student, guardian, attendance, marks, results, PDF, diary, report-send, notice-send, diary-send and batch ids. Gaps: `GET /exams/config` has no scope check (F-17); `notice_id` and `GET /notices` are not ownership checked (F-18). The declarative `@TeacherScope` guard is dead code and `rbac.spec.ts:74` tests that dead guard, which gives false assurance (F-12). Runtime behaviour against real rows: UNVERIFIED (jest mocks Prisma). |
| 7 | Gate role allowlist | **PASS** | `roles.guard.ts:12-19,43-45`. Probe with a gate JWT on all 84 routes: only the six allowlisted handlers pass the guard; everything else 403, including routes whose `@Roles` would otherwise be fine. The allowlist is matched on `METHOD path` with the prefix stripped and fails closed for case variants, trailing/double slashes and `HEAD`. |
| 8 | WhatsApp secrets never returned or logged | **PASS** (low: F-20) | `GET/PUT /settings/whatsapp` return only `has_*`/`*_set` flags and masked values (`whatsapp-config.service.ts:49-70`); no other query selects `access_token_encrypted`/`webhook_secret_encrypted`/`verify_token`. Token is decrypted only in the worker (`outbox.processor.ts:59`), passed in an `Authorization` header (`cloud-client.ts`, `whatsapp-api.client.ts:25`), and error text goes through `scrub()` (`classify.ts:11`, `outbox.processor.ts:85,106-107`). No `console`/`Logger` call prints a secret (grep of all `Logger`/`console` use). Audit payloads: `stripSecrets` drops any key matching `/(password|token|secret)/i` (`audit/sanitize.ts:1`); `PUT /settings/whatsapp` response is audited masked. Remaining: last 4 characters of each secret are returned (F-20). |
| 9 | Encryption key handling | **PASS** (with gaps F-13) | AES-256-GCM, random 12-byte IV per message, key id and version bound as AAD (`crypto.service.ts:41-47,60`), tag verified on decrypt, fail-fast at bootstrap when the key is missing or not 32 bytes (`:13-18`, factory in `whatsapp-config.module.ts:11`, also in the worker module). Key is only in the environment, never in the DB. Rotation is supported by `WHATSAPP_ENC_KEY_PREVIOUS`, but `needsRotation()` (`:69`) is never called, so nothing re-encrypts old rows. Two key variables exist (`.env.example:9,11`). |
| 10 | Webhook signature: raw body, constant time, ordering | **PASS** | `rawBody: true` (`main.ts:8`); controller passes `req.rawBody` (`webhook.controller.ts:26-27`); HMAC-SHA256 over the raw bytes, compared with `timingSafeEqual` on HMAC digests (`webhook.signature.ts:4-8,14-17`); the guard runs before the handler and the handler re-parses the **raw** bytes only after verification (`webhook.service.ts:25-28`). Tested against the real controller with the stored (encrypted) secret: valid signature over odd whitespace and non-ASCII JSON = 200; tampered body, wrong secret, no header = 401; non-JSON content type (no raw body captured) = 401; malformed JSON with a valid signature = 200, with an invalid one = 401 (`webhook.module.ts:16-27`). Note: Express' JSON parser does run before the guard (it parses up to the 100 KB limit before authentication) but the parsed body is never used. Replays are harmless (status changes are forward-only, `webhook.service.ts:7-12`). No throttle: F-02. |
| 11 | Rate limiting / throttling on webhook and login | **FAIL** | No throttler package in `package.json`, no `ThrottlerGuard`, no limit middleware (grep). Only the in-memory login counter exists (check 2). Probe: 40 rapid `POST /auth/refresh` and 60 rapid `POST /webhooks/whatsapp` calls all answered normally, no 429. Argon2 throughput measured at 9.4 verifications/s on this 2-core machine, so a modest unauthenticated flood starves the shared thread pool. F-02. |
| 12 | Audit coverage of mutating endpoints and secret stripping | **FAIL** (partial) | Coverage: of the 50 non-GET handlers all except `POST /auth/logout`, `POST /attendance/scan`, `POST /attendance/scan/batch` and the WhatsApp webhook callback write an audit row on success (login and refresh audit failures and token reuse only, not successful logins) (see matrix column "Audit"); QR scans carry `marked_by` on the record instead. Quality gaps: interceptor-based audits store only the response as `after`, with no `before` (`audit.interceptor.ts:20-25`), fire-and-forget (`void`), and service-based audits run after, not inside, the data transaction; guardian phone changes are audited masked and without the old value; denied (403) attempts are never audited. `stripSecrets` keeps `qr_content`, `authorization`, `api_key`, `otp`, `key` (measured), which is harmless today only because the card endpoints are not interceptor-audited. F-06. |
| 13 | Phone number masking | **PASS** (exposures F-19) | `maskPhone` (`students/phone.ts:21`) is used for every preview, skipped-recipient list and send audit (`reports-send.service.ts`, `notices.service.ts`, `diary-send.service.ts`); `auditSafe` masks guardian numbers in student/guardian audit rows (`phone.ts:48`). Full numbers are returned to admin **and teachers** by `GET /students`, `/students/:id`, `/students/:id/guardians` (`students.service.ts:62,223`) and `to_e164` in `GET /batches/:id/messages` (`outbox.service.ts:155`). |
| 14 | QR token: random, hashed, one-time display, revocation | **PASS** (related F-04, F-11) | 128-bit `randomBytes(16)` (`cards/qr.ts:12`); only SHA-256 of `SMS1.<token>` stored (`cards.service.ts:40`, lookup `attendance.service.ts:90`); plaintext is returned once as `qr_content` with `Cache-Control: no-store` and never audited (`cards.service.ts:56-58,81`); old cards are revoked in the same transaction before the new one exists, one active card per student is also enforced by a partial unique index (migration; UNVERIFIED without a DB); a revoked token gets `CARD_INVALID` at the scan. Exceptions: replaying a known `client_event_id` skips the token check (F-11) and reissue happens on a GET (F-04). |
| 15 | SQL injection | **PASS** | No `$queryRaw`, `$executeRaw`, `$queryRawUnsafe`, `Prisma.sql` or `Prisma.raw` anywhere in `src` or `prisma` (grep). All filters use Prisma's parameterised API, including JSON path filters (`notices.service.ts` `audience: { path: [...], equals }`). |
| 16 | File upload handling | **PASS** (validation) / **FAIL** (deployment: F-10) | Photo: type from magic bytes (JPEG/PNG/WebP, `students.service.ts:17-21,211`) with the declared MIME only as a cross-check, 2 MB limit enforced by multer and again in code (`:11,210`, `students.controller.ts:12`), single file, file name is 128 random bits and the extension comes from the sniffed type, folder is a constant, so the client controls no path part; `remove()` re-validates the path with a strict regex (`storage.service.ts:26,33-38`). CSV: 5 MB, 5000 rows. Not found: dimension/decompression-bomb limit, EXIF stripping, any route or static handler that serves `/uploads` (nothing serves it, UNVERIFIED how it will be exposed), writable upload directory in the container. |
| 17 | CSV import and CSV export injection | **PASS** | Export: `csvCell` prefixes `'` to cells starting with `= + - @ TAB CR` and quotes `, " CR LF` (`attendance/reports/csv.util.ts:4-8`); tested: `=1+1`, `-5`, `+92`, `@x` neutralised. Residual: leading space/newline or zero-width character before `=` is not neutralised (spreadsheets generally do not evaluate those, low). Import: custom RFC 4180 parser (`students/csv.ts`), size/row caps, per-row validation, values stored as plain strings; the only export (attendance CSV) goes through `csvCell`, and values reaching WhatsApp/PDF are text parameters. |
| 18 | PDF generation with untrusted text | **PASS** | Every string goes through the sanitiser (`common/pdf-text/pdf-text.sanitise.ts`: control and bidi controls removed, unencodable code points become `?`, never throws) via `PdfTextFonts.clean` in `cards/card-pdf.ts:27` and the reports layout; filenames are slugged (`reports-pdf.service.ts:21`); teacher scope is enforced before the cache lookup (`reports-pdf.service.ts:55,82`), so a cached PDF cannot be served to an unauthorised teacher. Another agent was editing this code; re-check after their change lands. |
| 19 | Mass assignment | **PASS** | `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true })` (`auth/validation.ts:14-19`) is registered globally (`main.ts:10`) and on each controller. Probe: `{login, password, admin: true}` returns 422 `property admin should not exist`. Only two handlers use an untyped body/query (`students.controller.ts:29` reads one key, `webhook.controller.ts:14` reads Meta's fixed keys). `@Allow()` fields (marks, max marks) are parsed by a strict decimal regex (`exams/decimal.ts:13-21`). |
| 20 | Error responses leaking stack traces or SQL | **PASS** (F-14, F-21) | `ProblemDetailFilter` returns `code/message/status/fields/request_id` only; any non-`HttpException` becomes `500 Internal server error` (`problem-detail.filter.ts:24,42-43`). Probe: unknown error and oversize body both returned the generic 500; no stack or SQL in any response. The stack (which for Prisma errors can contain argument values) goes to the log. |
| 21 | CORS and helmet | **CORS PASS / helmet FAIL** | No `enableCors`: browsers cannot call the API cross-origin (probe: OPTIONS gives no `Access-Control-Allow-Origin`); fine for a native client, configure explicitly if a web console is added. `helmet` is not installed; responses carry `X-Powered-By: Express` and none of nosniff/HSTS/frame headers (probe). F-14. |
| 22 | Body size limits | **FAIL** (low) | Only Express' implicit 100 KB JSON default. Oversize bodies are answered `500 INTERNAL_ERROR` instead of 413 (measured with a 200 KB body) because body-parser errors are not `HttpException` (`problem-detail.filter.ts:24,42-43`). A legitimate manual-attendance request with 500 entries and 500-character notes is about 290 KB and would fail the same way; a full 500-scan batch is about 94 KB, just under the limit. F-14. |
| 23 | Dependency risks | **FAIL** | `npm audit --omit=dev`: 0 critical, **6 high**, 4 moderate. High: `@nestjs/platform-express`/`body-parser` (DoS via invalid `limit` and trailing bytes after compressed body, reachable by unauthenticated callers), `multer` (two DoS advisories, admin upload routes), `@nestjs/config` via `lodash` (prototype pollution in `_.unset/_.omit`, code injection in `_.template`; not reachable from user input here), `zod <4.6.6` (memory exhaustion on oversized constrained collections; only used for env validation). Moderate: `@nestjs/core`, `@nestjs/common` (`file-type`), `file-type`, `qs`. F-07. |
| 24 | Docker and compose hygiene | **FAIL** (mixed) | Good: multi-stage build, production deps only, `USER node` (`Dockerfile:16`), `.env` excluded by `.dockerignore`, no secret baked into an image, Postgres and Redis not published. Bad: API published on all interfaces over plain HTTP with no TLS service (`docker-compose.yml:17`, F-03); healthcheck can never pass (F-08); Postgres user `sms` is the superuser (`:29`), so the app can disable the audit trigger; migration chain incomplete (F-09); upload directory not writable by `node` and no volume (F-10); Redis has no password; `node:20-alpine` is end-of-life; both containers get the whole `.env` (F-23). |
| 25 | CI secrets | **PASS** (hygiene F-23) | `ci.yml` and `android.yml` use no secrets and no `pull_request_target`; the only credential is a dummy `ci:ci` database URL for `prisma validate`. Hygiene: no `permissions:` block (default token scope), actions pinned by tag not SHA, `npm install` instead of `npm ci` (`ci.yml:17`), no audit step. |
| 26 | `.env.example` contains real secrets | **PASS** | All secret variables are empty (`JWT_*`, `SECRETS_ENCRYPTION_KEY`, `WHATSAPP_ENC_KEY`, `SEED_ADMIN_*`, `POSTGRES_PASSWORD`); only placeholders such as `change_me` in a local URL (`.env.example:3`). There is no `.gitignore` in the repo or in `backend/`, so a real `.env` can be committed by accident (F-23). |
| 27 | A parent only ever receives their own child's data | **PASS** (caveats F-05, F-19) | See "Privacy trace" below. |

### Teacher scope trace (every route a teacher can reach that takes an id)

| Route | Id(s) | Check | Result |
|---|---|---|---|
| `GET /students` | class, section, session filters | `allowedSections` pairs + current session + active only, filters are intersected (`students.service.ts:99-131`) | OK |
| `GET /students/:id`, `/:id/guardians` | student | `assertVisible` -> `assertAccess(current enrollment)` (`:89-96,133,223`) | OK |
| `GET /attendance/today`, `/unscanned` | class, section | `assertSection` (`attendance.service.ts:189,216`); teacher without class+section gets 422 | OK |
| `PUT /attendance/manual`, `POST /attendance/close-day` | class, section, student ids | `assertSection` (`:224,260`) + students must be on the section roster | OK |
| `PATCH /attendance/:id` | record | record -> enrollment -> `assertSection` (`:306-316`) | OK |
| `GET /attendance/reports/daily|monthly|student/:id` | class, section, student | `assertAccess` (`attendance-reports.service.ts:64,122,194`) | OK |
| `GET /marks`, `PUT /marks/bulk` | class, section, subject, term, student ids | `assertTeacherScope` (`exams.service.ts:149,178`), students must be active section enrollees | OK |
| `GET /exams/config` | session, class, term | **none** | gap F-17 |
| `GET /results/student/:id` (+`/pdf`) | student, term | enrollment -> `assertAccess` (`results.service.ts:131-140`); PDF calls it before the cache | OK |
| `GET /results/class` (+`/pdf`) | class, section, term | `assertAccess` or `allowedSections` filter (`:144-155`) | OK |
| `POST /reports/send(/preview)` | term, class, section, student ids | `assertAccess(..., can_send_reports)` (`reports-send.service.ts:60`), class must match section, student ids must be section members (`:70-73`) | OK |
| `POST /notices/send(/preview)` | notice, class, section, student | `noticeScope` assigned+permitted sets (`notices.service.ts:41,96-170`); whole class only if every section is permitted; `all` is admin-only | OK for audience; `notice_id` gap F-18 |
| `GET/POST /diary*`, `PATCH/DELETE /diary/:id` | class, section, subject, entry | `assertAccess` incl. subject, entry session used for scope (`diary.service.ts:130,156,194,199,238,260`) | OK |
| `POST /diary/send(/preview)` | class, section, student ids | `assertAccess(..., can_send_notices)` (`diary-send.service.ts:48`); student ids only narrow within the section | OK |
| `GET /batches/:id(/messages)`, `POST /batches/:id/retry`, `POST /messages/:id/retry` | batch, message | `assertBatchAccess`: admin or batch creator (`outbox.service.ts:119-125`) | OK |
| `GET /notices/history` | - | teacher sees own batches only (`notices.service.ts:325`) | OK |
| `GET /classes/:id/sections`, `/sessions`, `/subjects`, `/grading/scales`, `/attendance/settings`, `/whatsapp/templates` | reference data | none needed | OK (non-personal) |

### Privacy trace: "a parent only ever receives their own child's data"

`POST /reports/send` -> `ReportsSendService.send` (`reports-send.service.ts:221`):

1. The DTO has no recipient, phone, guardian or marks field, and `forbidNonWhitelisted` rejects any (`reports-send.dto.ts`; probe of the pipe above).
2. `resolve()` (`:48`) re-derives everything server-side: term -> session, section -> class, scope check with `can_send_reports` (`:60`), roster = active enrollees of that section (`:64-68`), optional `student_ids` must be a subset of that roster or the request is refused (`:70-73`). Completeness comes from `ResultsService.classResult`, never from the client.
3. Recipients are the **guardian rows of that same student** (primary only unless `include_secondary_guardians`), numbers normalised from the database (`:91`, `:272`). A `guardian` belongs to exactly one student in the schema, so one student's results cannot be addressed to another student's guardian.
4. The message is built by `buildReportMessage(studentId, termId)` (`:179-191`): one student id in, one snapshot out, with an explicit check that the snapshot's student id equals the requested id (`:189`). The template body carries only that student's name, term, totals, percentage, grade and pass/fail (`reports-send.message.ts`, no rank, no class data).
5. One outbox row per (student, guardian), idempotency key `sha256(kind|term|student|guardian|term)` (`outbox.service.ts`, `idempotency.ts`), so siblings sharing a phone number get separate messages each with their own child's data, and no duplicate row can be created.
6. Notices and diary messages carry no student data at all (`notices.service.ts` `noticeComponents`, `diary-send.service.ts` `diaryComponents`).

Caveats: **F-05** (resend and retry re-use the phone number stored on the old outbox row, not the guardian's current number, so after a number correction a result can go to the previous, possibly wrong, owner); a number mistyped onto two unrelated students is not detected; the stored `result_snapshots` and outbox `payload` hold marks (kept as designed, restricted by the same scope checks).

### UNVERIFIED items

* PostgreSQL behaviour: audit append-only trigger, partial unique indexes, check constraints (migration `0001_init_extras`), and `prisma migrate deploy`. No server was available, and see F-09: the migration chain looks incomplete by inspection.
* Docker image build/run (upload directory permissions, healthcheck) - judged by reading `Dockerfile` and compose only.
* Teacher scope against real data (relies on jest tests that mock Prisma, plus code reading).
* Decompression-bomb behaviour of `pdf-lib` on a crafted PNG/JPEG (not executed to avoid exhausting memory).
* Real Meta API behaviour (error text containing secrets, duplicate delivery after a timeout).
* Android app and certificate handling (out of scope).

---

# (c) Prioritised findings

Severity scale: **critical** = unauthenticated or cross-tenant data exposure or full compromise; **high** = realistic attack or failure that stops the school operating or exposes credentials/PII in normal deployment; **medium** = exploitable by an authenticated or insider user, or a defect that undermines a stated control; **low** = hardening, hygiene, defence in depth.

| ID | Severity | Title |
|---|---|---|
| F-01 | High | Login lockout lets anyone lock out any account, and a whole school behind one IP |
| F-02 | High | No request rate limiting; unauthenticated Argon2 and webhook requests are cheap to flood |
| F-03 | High | Compose ships the API on plain HTTP on all interfaces; no TLS terminator |
| F-04 | Medium | `GET /students/:id/card.pdf?reissue=true` revokes and reissues a card on a GET |
| F-05 | Medium | Resend and retry send to the phone number stored on the old row, not the guardian's current number |
| F-06 | Medium | Audit trail has no "before" value for the most sensitive edits, and is not transactional |
| F-07 | Medium | 6 high and 4 moderate production dependency advisories |
| F-08 | Medium | `/health` requires a JWT, so the compose healthcheck can never pass |
| F-09 | Medium | Migration chain is incomplete and the app connects as the Postgres superuser |
| F-10 | Medium | Photo storage: not writable in the container, never served, no EXIF or dimension handling |
| F-11 | Medium | Scan accepts any `scanned_at`; event replay skips the card check |
| F-12 | Medium | Role guard is default-open; the declarative scope guard is dead code with tests on dead code |
| F-13 | Low | Weak secret validation and two different encryption key variables |
| F-14 | Low | No helmet, no explicit body limit, oversize requests answered as 500 |
| F-15 | Low | Session lifecycle: access tokens outlive deactivation, no revocation of devices, rotation has no grace |
| F-16 | Low | Change-password is unthrottled; weak password policy; temp passwords not forced to change |
| F-17 | Low | `GET /exams/config` has no scope; exam and shared scope helpers disagree; assignments not cross-validated |
| F-18 | Low | Teachers can list all notices and send any notice by id |
| F-19 | Low | Teachers receive full guardian numbers |
| F-20 | Low | Last 4 characters of WhatsApp secrets are returned |
| F-21 | Low | Log hygiene: Prisma errors logged whole, unvalidated request/device ids reflected and stored |
| F-22 | Low | Duplicate WhatsApp delivery window; `Idempotency-Key` header ignored |
| F-23 | Low | Container, compose and CI hygiene |
| F-24 | Low | OpenAPI contract drift (3 routes) |

---

## F-01 (High) Login lockout is an unauthenticated lock-out weapon

**Location:** `src/auth/auth.service.ts:14,70-71,79-80`; `src/auth/login-throttle.service.ts:8,18`; `src/main.ts:8-13` (no `trust proxy`).

**What the code does:** every failed login increments a counter for the login string (limit 5) and for the client IP (limit 30), both in a process-local `Map`. The lock is consulted before the password is checked, so the correct password is refused while locked. The key is whatever string the caller sends (`u:${login.trim().toLowerCase()}`), whether or not the account exists.

**Failure scenario:**
1. Anyone who knows the public URL and the admin's e-mail (or the gate account's) sends 5 wrong passwords. Reproduced: `th.lockedFor('u:admin@school.test')` returns 900 s. Repeating every 15 minutes keeps the admin and the gate scanner unable to log in, indefinitely. The gate device's session only survives while its refresh token keeps working.
2. Independently, 30 failed logins from one IP lock out every user at that IP for 15 minutes. All teachers on the school Wi-Fi share one public IP, so a few teachers mistyping passwords (or one attacker) locks the whole school. Behind a reverse proxy without `trust proxy`, `req.ip` is the proxy's address, so the bucket becomes global for the entire installation.
3. A restart clears all counters, and with more than one API instance the limits multiply.

**Fix:**
* Key the failure counter by `(normalized login, client IP)` and make it a growing delay (1 s, 2 s, 4 s ... capped at 60 s) rather than a 15-minute hard lock; keep a separate high-limit alert counter per login that only notifies the admin.
* Call `app.set('trust proxy', 1)` (or the real hop count) in `main.ts` so `req.ip` is the client; log and audit the IP.
* Raise or remove the per-IP lock (use the rate limiter from F-02 for per-IP protection).
* Store counters in Redis (`INCR` + `EXPIRE`), which the stack already runs, so restarts and replicas share state.
* Add jest tests: 5 anonymous failures must not prevent a login from a different IP with the correct password; 30 failures from one IP must not block another user's correct login.

## F-02 (High) No request rate limiting anywhere

**Location:** `package.json` (no throttler dependency), `src/app.module.ts:75`, `src/auth/auth.service.ts:76-77`, `src/whatsapp/webhook/webhook.config.ts:11-27`, `src/whatsapp/webhook/webhook.guard.ts`.

**What the code does:** no global throttler exists. Public endpoints are open to unlimited calls. Each login with a never-seen login string passes the lock check and runs a full Argon2id verification (64 MiB, about 125 ms). Each unauthenticated webhook POST runs a database read plus an AES-GCM decrypt before it can say 401.

**Evidence:** 40 rapid `POST /auth/refresh` and 60 rapid `POST /webhooks/whatsapp` requests were all processed, none got 429. On this 2-core machine 64 concurrent Argon2 verifications took 6.8 s (9.4 per second). Argon2 runs in libuv's 4-thread pool which also serves file and DNS work, so a flood of about 10 login attempts per second with distinct login strings makes every endpoint that touches the disk or the pool slow for everyone; the per-login lock does not help because each request uses a new key.

**Failure scenario:** a bored student scripts `POST /auth/login` with random e-mails at 20 requests per second. The API stops answering scanners and teachers until the script stops; at the same time the webhook endpoint can be hammered to load the database.

**Fix:**
* Add `@nestjs/throttler` with Redis storage as the first `APP_GUARD`: default about 120 requests per minute per IP, `@Throttle` of 10 per minute on `/auth/login`, 30 per minute on `/auth/refresh`, and a generous limit (for example 600 per minute) on the webhook.
* Put a concurrency limiter in front of Argon2 (for example at most 2 simultaneous verifications; reject with 429 or 503 when more than 20 wait) and set `UV_THREADPOOL_SIZE=8` in the API container.
* Cache the decrypted webhook secret and verify token in memory for 60 s (invalidate on `PUT /settings/whatsapp`), so unauthenticated calls cost one HMAC.
* Test: a 100-request loop against each public route must produce 429s.

## F-03 (High) Plain HTTP on all interfaces, no TLS terminator

**Location:** `infra/docker-compose.yml:17` (`ports: ["3000:3000"]`); ARCHITECTURE.md section 2.1 promises Caddy for TLS, but no proxy service or `Caddyfile` exists in the repo.

**Failure scenario:** following the compose file as shipped exposes the API on port 3000 over HTTP. Passwords, JWTs, refresh tokens, children's names, guardian phone numbers and marks cross the network in clear text; anyone on the school network (or the path to the VPS) can read or replay them. `PUBLIC_BASE_URL` defaults to `http://localhost:3000` (`storage.service.ts:22`), so photo URLs are also HTTP.

**Fix:** add a `caddy` (or nginx) service with automatic TLS publishing only 80/443; change the API to `expose: ["3000"]` (or `127.0.0.1:3000:3000`); send HSTS from the proxy and via helmet (F-14); set `trust proxy` (F-01); document `PUBLIC_BASE_URL=https://...` in `.env.example`; consider certificate pinning in the Android client as ARCHITECTURE section 8 allows.

## F-04 (Medium) State change on a GET: card reissue

**Location:** `src/cards/cards.controller.ts:28-31`, `src/cards/cards.service.ts:92-108`.

`GET /students/:id/card.pdf` without `reissue=true` always answers 409 (the QR cannot be reprinted), so the only useful call is `?reissue=true`, which revokes the active card, issues a new one and returns the PDF.

**Failure scenario:** HTTP clients, proxies and OkHttp (which retries idempotent requests on connection failure) may repeat a GET. A retry after a dropped response issues a second card and revokes the first one the administrator just printed; the student is then rejected at the gate with "card invalid". Prefetching or link-previewing tools can do the same.

**Fix:** make it `POST /students/:id/card.pdf` (body `reason`), require an `Idempotency-Key` header, store the key with the card id for 10 minutes and answer a repeated key with 409 instead of issuing again. Remove the GET variant. Also add a unit test that two identical calls leave exactly one active card.

## F-05 (Medium) Resend and retry use a stale phone number

**Location:** `src/whatsapp/outbox/outbox.service.ts:90-115` (copies `to_e164: row.to_e164` at `:103`), `:193-203` (`retryMessage` re-queues the same row), `src/reports/send/reports-send.service.ts:296-303`, `src/whatsapp/outbox/outbox.processor.ts:35-80` (never re-reads the guardian).

**Failure scenario:** a result is sent to a mistyped number. The administrator corrects the guardian record, then presses "resend". The resend creates a new row with the old number, so the child's marks go again to the stranger (or to the previous owner of a recycled number) and the parent still receives nothing. The same happens for retry of transient failures.

**Fix:** in `resend()` and `retryMessage()`/`retryBatch()` load the guardian by `row.guardian_id`, normalise `whatsapp_e164`, and use that number (update `to_e164` before re-queueing for retry); refuse with 409 if the guardian no longer exists, the student is inactive or the number is invalid. In the worker (`process`) re-check `guardian.whatsapp_e164 === row.to_e164` before sending and fail with `RECIPIENT_CHANGED` otherwise. Add a test: change the guardian number after a failed send, resend, assert the new number is used.

## F-06 (Medium) Audit trail cannot reconstruct the most sensitive changes

**Location:** `src/audit/audit.interceptor.ts:20-25` (records only the response as `after`, `void`, no `before`); `src/students/students.controller.ts:46-52` and `src/students/phone.ts:48` (guardian create/update audited masked, no old value); `@Audited` on `exam_config.set`, `attendance_settings.update`, `session.set_current`, `class_subjects.set`, `student.update` (is_active); service-level audits are written after, not inside, the data transaction (for example `attendance.service.ts:324`, `notices.service.ts`); `src/audit/sanitize.ts:1`.

**Failure scenario:** an administrator (or anyone with their token) changes a guardian's WhatsApp number to their own. The audit row shows only `whatsapp_e164: +********9999`: nobody can tell what it was before or prove it changed. If the process dies between the update and the audit write, or the audit insert fails (logged only), the change has no record. Denied attempts (403) and QR scans are never recorded.

**Fix:** write audit rows inside the same `$transaction` as the change, with `before` and `after` (pattern already used in `users.service.ts:76-81`). For phone numbers store both masked values plus a flag `whatsapp_changed: true`, or an HMAC of the number, so a change is provable without exposing the number. Add `before` capture for the six decorator-audited config endpoints. Audit 403s on mutating routes through a filter hook. Extend `SECRET_KEY` to `/(password|token|secret|authorization|api[_-]?key|qr_content|otp|pin)/i`.

## F-07 (Medium) Vulnerable production dependencies

**Location:** `backend/package.json` (`npm audit --omit=dev`: 6 high, 4 moderate, 0 critical).

High: `@nestjs/platform-express` -> `body-parser <=1.20.8` (DoS: invalid `limit` silently disables size enforcement; trailing bytes after compressed body) - reachable without authentication; `multer <=2.4.0` (two DoS advisories) - reachable by an admin upload; `@nestjs/config` -> `lodash <=4.17.23` (prototype pollution and `_.template` injection; not fed by user input here); `zod <4.6.6` (memory exhaustion on oversized constrained collections; used only to validate the environment). Moderate: `@nestjs/core`, `@nestjs/common` (via `file-type`), `file-type`, `qs`.

**Fix:** upgrade `@nestjs/*` to the fixed line npm reports (`npm audit fix --force` suggests `@nestjs/platform-express@12.7.4`; at minimum >= 11.1.18), `@nestjs/config` to the fixed release, and `zod` to >= 4.6.6 (or record an explicit exception, since zod only sees trusted env input). Add `npm audit --omit=dev --audit-level=high` to `ci.yml` and enable Dependabot.

## F-08 (Medium) `/health` is protected by the JWT guard

**Location:** `src/health/health.controller.ts:3-8` (no `@Public()`), `src/app.module.ts:76`, `infra/docker-compose.yml:18-19`.

Measured: anonymous `GET /health` returns 401, teacher 200, gate 403. The compose healthcheck (`wget -qO- http://localhost:3000/health`) therefore always fails, the API is reported unhealthy, and orchestrators or `docker compose up --wait` will restart or reject it. It is also the only handler without `@Roles`.

**Fix:** add `@Public()` to `HealthController.check`, return only `{status:'ok'}` (drop the timestamp), and add a spec asserting anonymous 200. Optionally add a separate authenticated `/health/ready` that checks DB and Redis.

## F-09 (Medium) Incomplete migrations and superuser database role

**Location:** `prisma/migrations/0001_init_extras/migration.sql:1-3` (states it must run after a `0000_init` migration that does not exist), `prisma/migrations/` (only that one folder, no `migration_lock.toml`), `infra/docker-compose.yml:16,29`.

**Failure scenario:** `npx prisma migrate deploy` on an empty database runs only the "extras" file, which creates indexes on tables that do not exist, so the API container fails at start. Operators then work around it with `prisma db push`, which skips the extras, and the audit append-only triggers and the "one active QR card per student" index silently never exist. Even when applied, the app connects as `POSTGRES_USER=sms`, which is a superuser, so it (or an SQL-injection-grade bug) can `DROP TRIGGER`/`ALTER TABLE ... DISABLE TRIGGER` and rewrite the audit log, and the `REVOKE ... FROM PUBLIC` in the migration does not bind a superuser. Running `migrate deploy` inside every API start also races when two replicas start.

**Fix:** generate and commit `0000_init` (`prisma migrate diff --from-empty --to-schema-datamodel prisma/schema.prisma --script`), add `migration_lock.toml`, add a migration for schema changes made since (diary `title`/`archived`, `send_rate_per_sec`, if not in the init script). Create two roles: `sms_owner` (migrations, owns the tables) and `sms_app` (`GRANT SELECT, INSERT ON audit_logs`, DML elsewhere, no DDL, not superuser) and put `sms_app` in `DATABASE_URL`. Run migrations from a one-shot `migrate` service, not from the API command. Add a CI job with a Postgres service container that runs `migrate deploy` and a test that `UPDATE audit_logs` fails.

## F-10 (Medium) Student photo storage is not deployable and not safe to expose

**Location:** `backend/Dockerfile:16` (`USER node`, `WORKDIR /app` owned by root, no writable directory); `src/students/storage.service.ts:21,30`; `src/students/students.service.ts:207-220`; `infra/docker-compose.yml` (no volume, no `UPLOAD_DIR`); `src/main.ts` (no static handler).

**What happens:** the default upload root is `process.cwd()/uploads` = `/app/uploads`, which the non-root `node` user cannot create, so `POST /students/:id/photo` fails with a 500 in the container. If an operator "fixes" it with `chmod`/`root`, the files are lost on container recreation (no volume) and never shared with the worker. The stored URL points at `/uploads/...`, but nothing in the API serves it; the most likely "fix" is a public static route or reverse-proxy alias, which would publish photos of minors to anyone with the URL. Uploaded images are validated by magic bytes and size only: EXIF (GPS, camera data) is kept, and there is no pixel-dimension limit, so a small PNG that expands to gigapixels can exhaust memory when `pdf-lib` embeds it for cards (not executed here).

**Fix:** mount a named volume at `/data/uploads`, set `UPLOAD_DIR=/data/uploads`, `RUN mkdir -p /data/uploads && chown node:node /data/uploads` in the Dockerfile; serve photos only through an authenticated `GET /students/:id/photo` that streams the file with `Content-Type` taken from the sniffed type, `X-Content-Type-Options: nosniff` and `Cache-Control: private, no-store`, and return that API path instead of an absolute URL; re-encode every upload with `sharp` (strip metadata, cap at about 1024 px) and reject dimensions above a limit before embedding.

## F-11 (Medium) Scan trusts the client clock and replays skip the card check

**Location:** `src/attendance/attendance.dto.ts:12` (`scanned_at` any ISO date), `src/attendance/attendance.service.ts:83-104` (classification and date come from `scannedAt`), `:87-88` (replay branch).

**Failure scenarios:** (1) A gate account (or anyone holding its token, or a student/gate operator with a card) can send `scanned_at` for any past or future date, creating attendance records outside the 7-day window that teachers are held to (`assertDateAllowed`), or pre-marking a future day. Offline replays legitimately arrive late, so some slack is needed, but not unbounded slack. (2) If a `client_event_id` already exists, the stored result is returned without checking that the supplied token belongs to that student, so a gate token plus a known event id returns a student's name and photo for any token value (including a revoked card).

**Fix:** reject `scanned_at` more than 5 minutes in the future and older than a configured window (for example 72 hours) for gate and teacher roles, and record `received_at` next to it; classify late/present from the bounded value. In the replay branch require `hashQrValue(dto.token)` to match a card (active or revoked) of `record.student_id`, else answer `CARD_INVALID`. Add the two negative tests.

## F-12 (Medium) Authorisation is default-open and partly tested on dead code

**Location:** `src/auth/roles.guard.ts:48`; `src/auth/decorators.ts:21`; `src/auth/teacher-scope.guard.ts:22`; `src/auth/auth.module.ts:32`; `src/auth/rbac.spec.ts:74`.

A route with neither `@Roles` nor `@Public` is allowed for any authenticated admin or teacher. `@TeacherScope` is defined, a global guard is registered for it, and a jest test exercises it, but no controller uses it, so scope checks are manual calls scattered over ten services. A new endpoint that forgets either one is silently reachable by every teacher (`/health` already demonstrates the pattern: teacher 200, no `@Roles`). There is no test that walks all routes and asserts a role decision plus a scope strategy.

**Fix:** make `RolesGuard` default-deny (`if (!roles?.length) throw forbidden()` for non-public routes) and add an explicit `@Roles('admin','teacher')` where intended; delete `@TeacherScope` and its guard or actually use it; add a route-matrix spec that loads every controller (the approach used for this review) and fails when a handler lacks `@Roles`/`@Public`, and snapshot the matrix so changes are reviewed; add database-backed (Postgres in CI) IDOR tests for the table "Teacher scope trace" with two teachers and two sections.

## F-13 (Low) Secret and key validation

**Location:** `src/common/config.ts:8-11`; `src/whatsapp/config/crypto.service.ts:28,69`; `.env.example:5-14`.

Measured with `validateEnv`: same value for access and refresh secret accepted; 32 repeated characters accepted; placeholder text accepted; an all-zero 32-byte `SECRETS_ENCRYPTION_KEY` accepted. `SECRETS_ENCRYPTION_KEY` is validated but unused, while `WHATSAPP_ENC_KEY` (the real key) is not validated by the schema, so an operator can fill the wrong one; the app still fails fast at bootstrap on a missing `WHATSAPP_ENC_KEY`, which limits impact to confusion and weak keys. `needsRotation()` is never used so rotation leaves old ciphertexts under the previous key forever.

**Fix:** in `config.ts` require `JWT_ACCESS_SECRET !== JWT_REFRESH_SECRET`, at least 32 distinct-ish bytes (reject fewer than 12 distinct characters or known placeholders), and in production 64 hex characters; replace `SECRETS_ENCRYPTION_KEY` by `WHATSAPP_ENC_KEY` in the schema and `.env.example` (one variable), reject low-entropy keys (all-equal bytes); add a `prisma/rotate-secrets.ts` script that re-encrypts rows where `needsRotation()` is true.

## F-14 (Low) HTTP hardening and size limits

**Location:** `src/main.ts:8-13`; `src/common/problem-detail.filter.ts:24,42-43`.

No `helmet`; `X-Powered-By: Express` is sent; no HSTS/nosniff/frame headers; JSON responses have no `Cache-Control`; body size is Express' implicit 100 KB; body-parser errors (413, malformed bodies) are not `HttpException`s so the filter turns 413 into `500 INTERNAL_ERROR` and logs a stack (measured with a 200 KB body). Manual attendance with long notes (about 290 KB for 500 rows) and, close to the edge, a full 500-scan offline batch (about 94 KB) are affected.

**Fix:** `app.use(helmet())`, `app.disable('x-powered-by')`; `app.useBodyParser('json', { limit: '256kb' })` (explicit and documented; larger only on the batch routes if needed); in the filter map errors with `status`/`statusCode` 4xx to the matching problem response (`PAYLOAD_TOO_LARGE` for 413); add `Cache-Control: no-store` for authenticated JSON through a small middleware.

## F-15 (Low) Session lifecycle

**Location:** `src/auth/jwt-auth.guard.ts:20-21`; `src/auth/auth.service.ts:11,44,112-116`.

* The guard trusts `role` and `sub` from the JWT without consulting the database, so a deactivated or demoted user keeps full access for up to 15 minutes (refresh is blocked immediately).
* Each rotation issues a new 30-day token with no absolute cap on the chain; expired and revoked rows are never purged.
* No admin endpoint revokes a single device or lists active sessions (a lost gate tablet stays valid until its user is deactivated).
* Two concurrent refreshes with the same token (typical after a dropped response on a flaky link) look like theft and revoke the whole family (`:112-116`), logging out the gate scanner mid-shift.

**Fix:** add a short-lived cache (Redis, 30-60 s) of `{is_active, role, token_version}` checked in the guard and bump `token_version` on deactivate/role change; add an absolute session age (for example 90 days from family creation); on a reuse within 10 seconds of rotation return 409 without revoking the family; nightly job to delete expired rows; `GET/DELETE /users/:id/sessions`.

## F-16 (Low) Passwords

**Location:** `src/auth/auth.service.ts:128-137`; `src/auth/auth.dto.ts:13`; `src/users/users.dto.ts:14`; `src/users/users.service.ts:93`.

`POST /auth/change-password` has no throttle, so a stolen 15-minute access token can be used to guess the current password at full speed (each wrong guess only returns 422). Minimum length is 8 with no other rule, the new password may equal the old one, and an admin-reset temporary password is valid indefinitely with no forced change.

**Fix:** count failed current-password checks in the throttle keyed by user id; require 10+ characters and a common-password check (for example a top-10k list); reject `new === current`; add `must_change_password` set by reset/create and enforce it in `JwtAuthGuard` for everything except `change-password` and `logout`.

## F-17 (Low) Exam scope inconsistencies

**Location:** `src/exams/exams.service.ts:43` (`getConfig`, no scope), `:28-38` (`assertTeacherScope`); `src/users/users.service.ts:121-143` (`putAssignments`).

`GET /exams/config` returns the max/pass marks of any class to any teacher. `assertTeacherScope` treats a teacher having both a section-wide assignment and one subject row as a subject-only teacher (the shared helper treats `subject_id = null` as covering all subjects, `teacher-scope.service.ts`), so the same teacher can enter marks in one place and not another. `PUT /teachers/:id/assignments` validates only that ids exist, not that the section belongs to the class or the subject to the class.

**Fix:** reuse `TeacherScopeService.assertAccess` with `subjectId` for marks, and require an assignment for the class on `GET /exams/config`; validate `section.class_id === class_id` and `class_subjects` membership when saving assignments.

## F-18 (Low) Notices are global to every permitted teacher

**Location:** `src/notices/notices.service.ts:81-84` (`list` returns all notices), `:104` (`resolve` loads any `notice_id`).

A teacher with `can_send_notices` on one section sees every notice, including administrator drafts, and can send any of them to their own audience by id.

**Fix:** for teachers filter `list` by `created_by = user.id` plus an explicit `shared` flag set by admins, and require ownership or `shared` in `resolve`.

## F-19 (Low) Full guardian numbers go to teachers

**Location:** `src/students/students.service.ts:62,223-227` (`guardians: true`, `whatsapp_e164` in `toGuardian`), `src/whatsapp/outbox/outbox.service.ts:155` (`to_e164`).

Previews and audit rows are masked, but `GET /students`, `GET /students/:id`, `GET /students/:id/guardians` and `GET /batches/:id/messages` return complete numbers to teachers (within their sections, and only their own batches for messages). These are minors' families' personal numbers and ARCHITECTURE section 8 asks to restrict exports.

**Fix:** return `whatsapp_masked` for teachers and the full number only for admins; if teachers need to call a parent, expose it by an explicit audited action.

## F-20 (Low) Secrets partially echoed

**Location:** `src/whatsapp/config/whatsapp-config.service.ts:12-14,61-63`.

`maskSecret` returns `****` plus the last 4 characters for secrets of 12 or more characters; verify tokens and webhook secrets are often 12-16 characters, so a quarter to a third of the secret leaves the server on every `GET /settings/whatsapp`.

**Fix:** return only the `*_set` booleans and `updated_at`; if a hint is wanted, show the key id or the last 2 characters only for values of 32+ characters.

## F-21 (Low) Logging and untrusted header values

**Location:** `src/common/problem-detail.filter.ts:43,46`; `src/audit/audit.interceptor.ts:19-22`.

The filter logs `exception.stack` for every unexpected error. Prisma validation errors embed the offending query arguments (for example a password hash on a user write, or a guardian phone number on a student write), so personal data and hashes can land in logs. `x-request-id` is copied unvalidated into the JSON error body; `x-device-id` is stored unvalidated in `audit_logs.device_id`. There is no request-id middleware or request log at all (ARCHITECTURE section 9 asks for structured logs and request ids).

**Fix:** log `name`, Prisma `code`, `meta.target` and the route, not `message` for Prisma errors; generate the request id server-side (ignore the client value); validate `x-device-id` as a UUID before storing; add `nestjs-pino` with `redact` for `req.headers.authorization` and body fields.

## F-22 (Low) Duplicate delivery window and ignored `Idempotency-Key`

**Location:** `src/whatsapp/outbox/outbox.processor.ts:44-48,70-79`; `src/whatsapp/outbox/cloud-client.ts:24-27`; `src/reports/send/reports-send.controller.ts:17-19` (same in notices and diary send controllers).

The "atomic claim" only increments `attempts`; it does not change the status, so two workers could both pass it (BullMQ's unique job id makes this rare). If Meta accepts a message but the response is lost (20 s timeout or network error), the row stays queued, is classified as transient and is sent again after backoff, so a parent can receive the same result twice. The `Idempotency-Key` header documented in ARCHITECTURE section 5 is accepted and ignored.

**Fix:** claim with a compare-and-set to a `sending` status (`updateMany ... where status in (pending, queued)` then check `count === 1`), sweep `sending` rows older than 10 minutes to `unknown` for manual review instead of auto-retrying a possibly delivered message, and implement the header (store key plus response for 24 hours per user and route).

## F-23 (Low) Container, compose and CI hygiene

**Location:** `backend/Dockerfile:1,8`; `infra/docker-compose.yml:5,39-40`; `.github/workflows/ci.yml:13-17`; repo root.

* `node:20-alpine` is past end-of-life (Node 20 reached EOL in April 2026); images are not pinned by digest; `postgres:16` and `redis:7` float.
* Both `api` and `worker` load the whole `.env` (`env_file`), including secrets the worker never needs; no `cap_drop`, `read_only`, or `no-new-privileges`; Redis has no password.
* CI runs `npm install` (not `npm ci`), has no `permissions:` block (default token scope), pins actions by tag, and has no dependency-audit step.
* No `.gitignore` exists in the repo or in `backend/`, so a real `.env`, `uploads/` or `dist/` can be committed; `.env.example` omits `PUBLIC_BASE_URL`, `UPLOAD_DIR` and `SCHOOL_NAME`, which the code reads.

**Fix:** move to the current Node LTS image pinned by digest; add `cap_drop: [ALL]`, `read_only: true` with tmpfs, `security_opt: [no-new-privileges:true]`; give `worker` an explicit `environment:` list; `--requirepass` for Redis; CI: `permissions: contents: read`, `npm ci`, `npm audit --omit=dev --audit-level=high`, SHA-pin actions, Dependabot; add `.gitignore` and complete `.env.example`.

## F-24 (Low) OpenAPI drift

**Location:** `openapi/openapi.yaml` vs code.

Routes present in code but absent from the spec: `POST /diary/send/preview`, `PUT /whatsapp/templates/{id}/purpose`, `GET /health`. The Kotlin client is generated from this file, so these cannot be called type-safely.

**Fix:** add them and add a contract test that fails when the set of routes in the code and the spec differ (the route-matrix spec from F-12 can provide the code side).

---

## Things that were checked and found sound

* Global JWT + role guards, with the gate allowlist failing closed.
* Refresh tokens stored as HMAC, rotated atomically, family revoked on reuse.
* Argon2id at sensible parameters; constant-time dummy verification for unknown users.
* Webhook: raw-body HMAC, constant-time compare, malformed-JSON path, forward-only status updates.
* AES-256-GCM with AAD and per-message IV; secrets never returned in full, never logged, scrubbed from error text.
* No raw SQL anywhere; strict validation pipe with whitelist and `forbidNonWhitelisted` everywhere.
* QR tokens are 128-bit random, only hashed, shown once, revocation immediate.
* Report, notice and diary sends re-resolve every recipient on the server, from the student's own guardian rows, after a scope check; per-student message builder verified with an explicit student-id assertion.
* CSV export formula neutralisation; PDF text sanitising; photo type by magic bytes, random file names, no path traversal.
* Error responses never include stack traces or SQL.

## Order of work

1. F-01, F-02, F-03 (before any pilot with real data).
2. F-08, F-09, F-10 (the stack must deploy and keep its audit guarantees), F-04, F-05, F-11.
3. F-06, F-07, F-12.
4. The low findings as hardening in the next iteration.
