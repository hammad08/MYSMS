# School Management System: Architecture Proposal

Version 1.0 · 2026-12-21 · Scope: Android app (Admin, Teacher, Gate/Scanner) + central backend + WhatsApp Business Cloud API. No parent login or parent app.

---

## 1. Requirements analysis

### 1.1 Roles
| Role | Purpose | Access |
|---|---|---|
| Admin | Full control | Everything, including settings, grading, WhatsApp credentials, card reissue |
| Teacher | Day-to-day work | Only assigned class/section pairs: attendance, marks, diary, permitted notices/reports |
| Gate (Scanner) | Fixed scanner station | Only `POST /attendance/scan` and a read-only "today's scans" list |

### 1.2 Decisions already confirmed (attendance)
| Rule | Decision |
|---|---|
| Late cut-off | 8:30 AM, admin-configurable |
| Scan type | Entry only, one scan per student per day |
| Absent marking | Teacher reviews the unscanned list, then confirms Absent |
| Offline gate device | Scans stored locally, synced automatically |
| Lost/damaged card | Admin reissues; old QR invalidated immediately |
| Corrections | Teachers may change a QR-recorded status with reason; audit logged |
| Parent attendance alerts | Out of scope for now |

### 1.3 Assumptions I made (please confirm or edit, see section 11)
Exam, grading, WhatsApp and diary rules not yet specified are listed with defaults in section 11.

---

## 2. System architecture

```
┌──────────────────────────── Android app (Kotlin, Compose) ────────────────────────────┐
│  Admin/Teacher UI   │   Scanner Mode (kiosk)   │   Room cache + outbox   │  WorkManager │
└───────────────┬──────────────────────────────────────────────────────────────────────┘
                │ HTTPS, JWT (access 15 min + refresh 30 days, rotating)
┌───────────────▼───────────────────────────────────────────────────────────────────────┐
│ Backend API (NestJS, TypeScript)  modular monolith                                     │
│  auth · users · academic · students · cards · attendance · exams · grading ·           │
│  reports · diary · notices · whatsapp · audit · settings                               │
└──────┬─────────────────────┬──────────────────────────┬───────────────────────────────┘
       │                     │                          │
  PostgreSQL            Redis + BullMQ            Object storage (S3-compatible)
  (system of record)    (WhatsApp send queue,     (student photos, result PDFs,
                         rate limiting)            card PDFs)
                               │
                       WhatsApp worker ──► Meta WhatsApp Business Cloud API
                               ▲
                       Webhook (delivery status) ◄── Meta
```

### 2.1 Technology choices and why
| Layer | Choice | Reason |
|---|---|---|
| Android | Kotlin, Jetpack Compose, Material 3, Hilt, Retrofit/OkHttp, Room, WorkManager, CameraX + ML Kit Barcode | Modern, offline-capable, no licence cost for scanning |
| Backend | NestJS (TypeScript) + Prisma ORM | Modular structure, strong validation, one language for API and workers |
| Database | PostgreSQL 16 | Relational integrity, unique constraints enforce "no duplicate attendance/message" |
| Queue | Redis + BullMQ | Reliable retries, rate limiting, delayed jobs for WhatsApp |
| PDFs | Server-side (pdf-lib / Puppeteer) | Result cards and ID card sheets are rendered once and cached |
| Hosting | Docker Compose on one VPS to start (API, worker, Postgres, Redis, Caddy for TLS) | Cheap and simple; scales to managed services later |
| API contract | OpenAPI 3.1, single source of truth; Kotlin client generated from it | Lets backend and Android teams work in parallel |

### 2.2 Android module structure
```
app/                  navigation host, DI wiring, theme
core/ui               design system, shared composables
core/network          Retrofit, auth interceptor, error mapping
core/database         Room, outbox tables
core/common           models, validators, date/time utils
feature/auth          login, session, role routing
feature/home          dashboard with the six tiles
feature/students      list, search/filter, form, profile, card/QR
feature/attendance    manual marking, review-unscanned, reports
feature/scanner       Scanner Mode kiosk, offline queue
feature/exams         config, marks entry, results, grading settings
feature/diary         entries, publish, send
feature/whatsapp      Send Reports, Send Notice, status/retry, history
feature/settings      academic session, late cut-off, WhatsApp config, users
```
Each feature module owns its screens, ViewModels, repository and tests. Modules depend only on `core/*`, never on each other (navigation via route contracts). This is what allows parallel work.

### 2.3 Backend module structure
```
src/
  auth/ users/ academic/ students/ cards/ attendance/
  exams/ grading/ reports/ diary/ notices/ whatsapp/
  audit/ settings/ common/ (guards, pipes, filters)
prisma/schema.prisma
openapi/openapi.yaml
```

---

## 3. Database design

### 3.1 Entities
**Identity and access**
- `users` (id, name, email/phone login, password_hash, role ENUM[admin, teacher, gate], is_active)
- `teachers` (id, user_id, employee_no, phone)
- `teacher_assignments` (teacher_id, session_id, class_id, section_id, subject_id NULLABLE, can_send_notices, can_send_reports), unique on all keys
- `devices` (id, name, user_id, last_seen), for scanner stations
- `refresh_tokens` (id, user_id, token_hash, device_id, expires_at, revoked_at)

**Academic structure**
- `academic_sessions` (id, name e.g. 2026-27, start_date, end_date, is_current)
- `classes` (id, name, level_order)
- `sections` (id, class_id, name), unique (class_id, name)
- `subjects` (id, name, code)
- `class_subjects` (session_id, class_id, subject_id), subjects taught per class

**Students**
- `students` (id, admission_no UNIQUE, full_name, dob, gender, photo_url, address, is_active)
- `guardians` (id, student_id, name, relation, whatsapp_e164, is_primary), WhatsApp numbers stored in E.164 and validated
- `enrollments` (id, student_id, session_id, class_id, section_id, roll_no), unique (student_id, session_id)

**QR cards**
- `qr_cards` (id, student_id, token_hash, status ENUM[active, revoked], issued_at, issued_by, revoked_at, revoked_by, revoke_reason)
  - Only one `active` card per student (partial unique index).
  - Token is 128-bit random; only its SHA-256 hash is stored. QR content is `SMS1.<token>`.

**Attendance**
- `attendance_settings` (session_id, school_start_time, late_after_time, timezone)
- `attendance_records` (id, student_id, session_id, date, status ENUM[present, absent, late, leave], source ENUM[qr, manual], scanned_at, device_id, marked_by, note, client_event_id), **unique (student_id, date)**
- `attendance_corrections` (id, record_id, old_status, new_status, reason, changed_by, changed_at)
- `attendance_day_closures` (session_id, class_id, section_id, date, confirmed_by, confirmed_at), records the teacher's "review then mark absent" confirmation

**Exams and results**
- `terms` (id, session_id, number ∈ {1,2,3}, name)
- `exam_subject_config` (id, session_id, class_id, subject_id, term_id, max_marks, pass_marks), unique per combination
- `marks` (id, student_id, exam_subject_config_id, obtained_marks NULLABLE, is_absent, entered_by, updated_at), unique (student_id, config_id)
- `grading_scales` (id, session_id, name, is_active) and `grade_bands` (scale_id, grade, min_percent, max_percent, remark, is_fail)
- `term_weights` (session_id, class_id, term_id, weight), used only if weighted cumulative is chosen
- Results are **computed**, not stored. A `result_snapshots` table (student_id, session_id, term_id, payload JSON, grading_scale_id, generated_at, version) is written when results are sent, so what a parent received can always be reproduced.

**Diary**
- `diary_entries` (id, session_id, class_id, section_id, date, subject_id, homework, notes, due_date, status ENUM[draft, published], created_by, updated_by)

**Communication**
- `whatsapp_config` (id, phone_number_id, waba_id, access_token_encrypted, webhook_secret_encrypted, verify_token), secrets encrypted with AES-256-GCM, key from environment/secret manager, never returned by the API
- `whatsapp_templates` (id, name, language, purpose ENUM[result, notice, diary], status ENUM[pending, approved, rejected], variables_schema JSON)
- `notices` (id, title, body, created_by, created_at, template_id)
- `message_batches` (id, kind ENUM[report, notice, diary], created_by, audience JSON, session_id, term_id NULLABLE, created_at)
- `message_outbox` (id, batch_id, student_id, guardian_id, to_e164, template_id, payload JSON, **idempotency_key UNIQUE**, status ENUM[pending, queued, sent, delivered, read, failed], attempts, wa_message_id, error_code, error_message, queued_at, sent_at, updated_at)
  - Idempotency key = hash(kind, content_id, student_id, guardian_id, term_id or date). Same key can never produce two rows, which prevents duplicate sends.

**Audit**
- `audit_logs` (id, actor_user_id, action, entity_type, entity_id, before JSON, after JSON, ip, device_id, created_at), append-only (no UPDATE/DELETE grants)

### 3.2 Key relationships
```
academic_sessions 1─* enrollments *─1 students 1─* guardians
classes 1─* sections 1─* enrollments
students 1─* qr_cards (one active)
students 1─* attendance_records (unique per date)
students 1─* marks *─1 exam_subject_config *─1 terms
message_batches 1─* message_outbox *─1 guardians
```

---

## 4. Core business logic

### 4.1 Attendance
**QR scan** `POST /attendance/scan {token, client_event_id, scanned_at, device_id}`
1. Hash token, find `active` card. Unknown or revoked → `404 CARD_INVALID` (red screen).
2. Find current enrollment. Not enrolled → `409 NOT_ENROLLED`.
3. Insert record with status `present` if `scanned_at` local time ≤ late cut-off, else `late`.
4. Unique (student_id, date) conflict → `200 ALREADY_MARKED` with the original time (amber screen, no change).
5. `client_event_id` is also unique so offline replays are idempotent.

**Offline sync:** scanner stores `{token, scanned_at, client_event_id}` in Room, WorkManager uploads in batches. Server classifies with the **device's scan time**, not upload time. The device clock is checked against server time on every successful call, and a drift over 2 minutes shows a warning on the scanner.

**Absent review:** after the cut-off, teacher opens "Review unscanned" for their section, sees students with no record, marks each Present/Absent/Leave/Late, and taps Confirm. Confirmation writes `absent` for the remaining students and an `attendance_day_closures` row. No automatic absents.

**Corrections:** any status change on an existing record requires a reason, writes `attendance_corrections` and an audit log.

### 4.2 Marks and results
- `percentage = obtained / max × 100` (2 decimals, half-up, using decimal arithmetic, never floats).
- Subject grade from the active grading scale by percentage band. Overall term grade uses total percentage.
- Absent marks are excluded from totals per the rule in section 11 (default: counted as 0 for total, shown as "ABS").
- **Term 3 cumulative:** extra columns T1, T2, T3 obtained, cumulative obtained, cumulative max, cumulative %, cumulative grade. Default: simple sum over terms; optional weights via `term_weights`.
- Marks cannot exceed `max_marks` (validated on client and server). Changing max marks after marks exist requires admin confirmation.
- Changing the grading scale does not rewrite sent snapshots.

### 4.3 WhatsApp
- **Business-initiated messages must use approved templates.** Results use a template with variables (student name, term, total, percentage, grade) and optionally the PDF as a document header. Notices use a template with title and body variables. Free-form text works only inside the 24-hour customer-service window, which will rarely apply, so the design is template-first.
- **Send flow:** the API creates a batch and one `message_outbox` row per (student, guardian), with the data scoped to that student only. The worker sends at a configurable rate (default 10 msgs/sec, under Meta's limits) with exponential backoff on transient errors.
- **Status:** webhook updates `sent/delivered/read/failed` by `wa_message_id`. The app polls batch status (or uses SSE) and shows per-student status.
- **Retry:** "Retry failed" re-queues only `failed` rows with retryable errors; invalid-number errors are flagged for the admin to fix the number.
- **No duplicates:** idempotency key, plus a confirmation screen showing "X already sent, Y will be sent". An explicit "resend" creates a new key with a resend counter and is audit logged.
- **Privacy:** each message is built from one student's data in one function that takes `student_id`; there is no code path that merges multiple students into one message. Automated test: bulk send for a class produces N messages, each containing only its own student's name and marks.

---

## 5. API endpoints (REST, JSON, `/api/v1`)

Auth: `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`, `GET /me`, `POST /auth/change-password`

Users/teachers (admin): `GET|POST /users`, `PATCH /users/{id}`, `POST /users/{id}/reset-password`, `GET|PUT /teachers/{id}/assignments`

Academic (admin): `GET|POST /sessions`, `POST /sessions/{id}/set-current`, `GET|POST /classes`, `GET|POST /classes/{id}/sections`, `GET|POST /subjects`, `PUT /classes/{id}/subjects?session=`

Students: `GET /students?q=&class=&section=&admission_no=&page=`, `POST /students`, `GET|PATCH /students/{id}`, `POST /students/{id}/photo`, `POST /students/{id}/enroll`, `GET|POST|PATCH /students/{id}/guardians`, `POST /students/import` (CSV)

QR cards: `POST /students/{id}/card` (issue/reissue), `POST /cards/{id}/revoke`, `GET /students/{id}/card.pdf`, `POST /cards/sheet` (bulk per class/section → PDF)

Attendance: `POST /attendance/scan`, `POST /attendance/scan/batch`, `GET /attendance/today?class=&section=`, `PUT /attendance/manual` (bulk mark), `GET /attendance/unscanned?class=&section=&date=`, `POST /attendance/close-day`, `PATCH /attendance/{id}` (correction), `GET /attendance/reports/daily|monthly|student/{id}`, `GET|PUT /attendance/settings`

Exams: `GET|PUT /exams/config?session=&class=&term=` (max marks per subject), `GET /marks?class=&section=&subject=&term=`, `PUT /marks/bulk`, `GET /results/student/{id}?term=`, `GET /results/class?class=&section=&term=`, `GET /results/student/{id}/pdf`, `GET /results/class/pdf`, `GET|PUT /grading/scales`

Diary: `GET /diary?class=&section=&date=`, `POST /diary`, `PATCH|DELETE /diary/{id}`, `POST /diary/publish`

Communication: `GET /whatsapp/templates`, `POST /whatsapp/templates/sync`, `POST /reports/send/preview` (recipients, counts, already-sent), `POST /reports/send`, `POST /notices`, `GET /notices`, `POST /notices/send/preview`, `POST /notices/send`, `POST /diary/send`, `GET /batches/{id}`, `GET /batches/{id}/messages`, `POST /batches/{id}/retry`, `POST /messages/{id}/retry`, `GET /notices/history`, `GET|POST /webhooks/whatsapp` (Meta verify + status)

Admin/system: `GET|PUT /settings/whatsapp` (write-only secrets), `GET /audit-logs?filters`

Conventions: pagination (`page`, `page_size`), problem-detail error format (`code`, `message`, `fields[]`), `Idempotency-Key` header on all send/scan POSTs, ISO-8601 dates, all times stored UTC and shown in the school timezone (Asia/Karachi).

---

## 6. Key workflows

**Send Reports (Home → Send Reports)**
1. Pick Session → Class → Section → Term (defaults to current session).
2. App calls `/reports/send/preview`: list of students with result status (ready / marks incomplete / no WhatsApp number / already sent).
3. Admin selects all or individual students, taps Send, reviews confirmation counts.
4. Batch created, worker sends, status list updates live (Pending / Sent / Delivered / Failed with reason).
5. "Retry failed" and per-student "Resend" available.

**Send Notice**
1. Create new notice or pick an existing one.
2. Audience: All / Class / Section / Individual student; preview shows the recipient count and names.
3. Confirm and send; history screen shows each notice, audience, time, counts and per-recipient status.

**Scanner Mode**
1. Gate user logs in; app locks to the scanner screen (screen pinning, keep-awake, max brightness optional).
2. Continuous camera scan. Result card for 1.5 s: name, photo, class-section, status (green present, amber late, grey already scanned, red invalid), with a short sound.
3. Offline banner and pending-sync counter if disconnected.

---

## 7. Android screens and navigation

```
Splash → Login
         └─ role router
            ├─ Gate → Scanner Mode (only screen)
            └─ Admin/Teacher → Home Dashboard
                ├─ Students → List(search/filter) → Profile → Edit / Guardians / QR Card
                │             └─ Add student · Import CSV · Bulk card sheet
                ├─ Examinations → Term picker (1/2/3) → Class/Section → Marks entry grid
                │                 → Results (class table, student report) · Config (max marks) · Grading (admin)
                ├─ Attendance → Take attendance (manual) · Review unscanned · Today · Reports (daily/monthly/student)
                ├─ Daily Diary → Class/Section/Date → Entry list → Entry form → Publish / Send
                ├─ Send Reports → Selection wizard → Preview → Sending status
                └─ Send Notice → Compose/Select → Audience → Preview → Status · History
                Settings (admin): Sessions, Classes/Sections/Subjects, Teachers, Late cut-off, WhatsApp, Audit logs
```
Teachers see only tiles and data for assigned classes. Admin-only tiles/screens are hidden and also enforced on the server.

---

## 8. Security

- Passwords hashed with Argon2id; login rate limiting and temporary lockout; rotating refresh tokens stored hashed.
- Authorization on every endpoint via role guard plus assignment check (teacher can only touch assigned class/section/subject).
- Gate role is restricted to the scan endpoints at the guard level.
- WhatsApp access token and webhook secret encrypted at rest (AES-256-GCM), key outside the DB, never returned by any API, masked in the UI, rotatable. Webhook requests verified via Meta's `X-Hub-Signature-256`.
- Android: tokens in EncryptedSharedPreferences / Keystore, certificate pinning optional, no secrets in the APK, `allowBackup=false`.
- QR tokens are random and revocable; scanning never reveals more than name, photo, class.
- Audit log covers: login failures, student create/edit/deactivate, card issue/revoke, attendance corrections, marks changes, grading and config changes, every send batch, settings changes.
- Data protection: guardian phone numbers and photos are personal data of minors; restrict exports, encrypt backups, HTTPS only.

---

## 9. Quality and operations

- **Tests:** unit tests for grade/percentage/cumulative maths with golden fixtures; integration tests for scan idempotency and duplicate-send prevention; contract tests against `openapi.yaml`; Android ViewModel tests; a small set of UI tests per feature.
- **WhatsApp sandbox:** use Meta's test number and a mock server in CI. No tests hit the real API.
- **CI:** lint, unit, integration (Postgres + Redis in containers), build APK.
- **Backups:** nightly Postgres dump, 30-day retention; restore tested.
- **Observability:** structured logs, request IDs, queue depth and failure-rate alerts.

---

## 10. Delivery plan

| Wave | Goal | Can run in parallel |
|---|---|---|
| 0 | Contracts: OpenAPI, Prisma schema, design tokens, repo scaffolds | Backend scaffold ‖ Android scaffold (after contract is frozen) |
| 1 | Foundations: auth, academic structure, student CRUD | Backend modules ‖ Android core and auth |
| 2 | Attendance, exams, diary, cards | Independent backend modules ‖ independent Android features |
| 3 | WhatsApp worker, send flows, history | Needs results, notices, diary APIs |
| 4 | Hardening: audit, security review, offline tests, release build | |

See `tasks.json` and the dashboard for the exact task graph.

---

## 11. Open business rules (defaults used until you edit them)

| # | Question | Default assumed |
|---|---|---|
| 1 | Pass mark per subject/overall | Per-subject `pass_marks`, default 33% |
| 2 | Student absent in an exam | Stored as ABS, counted as 0 in totals, subject shown as Fail |
| 3 | Term 3 cumulative method | Simple sum of obtained / sum of max across Terms 1-3; optional weights |
| 4 | Do class positions/ranks appear? | Class rank shown on class report, not sent to parents |
| 5 | Result message format | Template with summary + PDF report card attached |
| 6 | WhatsApp templates | Admin creates/approves in Meta; app only selects approved ones |
| 7 | Number of guardians messaged | Primary guardian only; setting to include secondary |
| 8 | Language | English UI; templates can be Urdu/English per notice |
| 9 | Who can send reports/notices | Admin always; teachers only with `can_send_*` flag, only for assigned sections |
| 10 | Diary send | Whole section's diary for the day goes as one message per parent |
| 11 | Student leaving/transfer | Deactivate (kept for history), excluded from all sends and attendance lists |
| 12 | Sections per class and academic-year rollover | Admin promotes students via bulk "Promote to next class" at session change |
| 13 | School timezone / working days | Asia/Karachi; configurable weekly holidays and holiday dates excluded from reports |
| 14 | Data volume | Assumed 200-3,000 students, single school (multi-school not in scope) |
