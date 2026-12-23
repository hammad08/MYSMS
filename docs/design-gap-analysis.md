# Built backend vs the approved design

Compared on 22 Dec 2026. "Design" is the project's Design Document and `ui-design-spec.md` (approved by Hammad, 22 Dec 2026). "Built" is the backend in `/home/claude/backend` (24 test suites, 467 tests passing, never run against a real database, Redis or WhatsApp).

## Differences that change the architecture

| Area | Approved design | What I built | Effort to align |
|---|---|---|---|
| Schools | Many independent schools. `school_id` on every table, Postgres row level security, Super Admin creates schools (`/schools`) | One school. No `school_id` anywhere | Large. Touches every table, query, test and endpoint |
| Sign-in | Supabase Auth, token carries `school_id` and role | My own login (Argon2, JWT, refresh rotation, lockout) | Medium. Replace, keep role and teacher-scope guards |
| Hosting and queue | Supabase free tier plus a small Node API. Queue is a table in Postgres | NestJS, Prisma, Redis and BullMQ | Medium. Replace BullMQ with a Postgres queue. Redis is not on the free tier |
| WhatsApp number | One shared platform number for all schools. Every message names the school | One configuration for one school | Medium |
| WhatsApp content | Result, diary and long notices go as a PDF document header, uploaded to Meta's media endpoint. Four templates in English and Urdu, set variables (result: school, term, student, class, section, outcome, percentage) | Text only, six variables, no PDF, no media upload | Large. Needs PDF build in the send job, media upload, new templates |
| Consent and STOP | `whatsapp_opt_in` per student. No consent means skipped. A parent replying STOP is opted out | No consent field. Webhook deliberately ignores incoming messages | Medium. Webhook must read STOP replies |
| Who can send | Results and notices: Admin only. Teachers send diary for their own sections and draft notices (since 23 December 2026 the admin allows results, diary and notices one by one) | Teachers can send notices and reports with a permission flag | Small to medium |
| Notice approval | draft, pending_approval, approved, sent. Submit, approve, reject (with reason) | Not built | Medium |
| Locking marks | Publish locks marks and freezes the grading scheme. Unpublish by admin is logged. A corrected result is a new version | Not built. Marks stay editable after sending | Medium |
| QR cards | Signed token (student, school, version). Phone verifies offline with the school's public key. Regenerate raises `qr_version` | Random token, hashed, looked up on the server. Offline scans verified only at sync | Medium to large. Changes cards, scan, sync |
| Offline attendance | `POST /attendance/sync` returns accepted, duplicate and conflict lists. First entry stays, admin edits win | Batch scan endpoint without a conflict list | Small to medium |
| Admission numbers | Generated per school and year in a configurable format, counter never reused | Typed by hand only | Medium |
| Father's CNIC | Encrypted, one-way hash links siblings, admin only, never in a message | Not stored | Medium |
| Excel import | `.xlsx` with preview, commit, import jobs, error report | CSV import | Medium |
| Usage | `usage_counters` per school and month, `/usage` | Not built | Small |

## Rules where I made a different choice

- **Siblings.** Design: siblings sharing a number each get their own message and PDF. I made notices and diary send once per phone number. Results already send one per child.
- **Term 3.** Design: cumulative columns per subject, and each subject passes on its own cumulative percentage. I built cumulative totals; per-subject needs a check.
- **Report shows grade only for a pass** (FAIL otherwise). Mine prints the grade either way.
- **Retries.** Design: up to 3. Mine: up to 5.
- **Pass mark** is a school setting of 33, 40 or 50 with preset grade bands. Mine uses per-subject pass marks and a single seeded scale.
- **Diary.** Design: one diary PDF for the section sent per student, new version on edit. Mine: one text message per parent per day.
- **API paths** differ (for example `/messages/results/send`, `/exams/publish`, `/students/import/preview`). My OpenAPI file would need regenerating.
- **Urdu font.** UI spec says Noto Nastaliq Urdu. I used Noto Naskh. The design document says Nastaliq is harder in PDFs and suggests testing both.
- **Attendance UI rule (22 Dec).** Staff tap "Save attendance"; scanned list sets unscanned students to Absent for checking. My backend never marks absent without teacher confirmation, which fits, but the sync and save flow needs the offline changes above.

## What carries over

- Percentage, grade, rank and cumulative calculation (checked against 3,000 independent cases).
- Marks validation with exact decimals.
- Message idempotency, retry classification, webhook signature check and forward-only status.
- Phone validation, masking, CSV safety, audit with secret stripping.
- Urdu PDF rendering and right-to-left text handling (font to be revisited).
- Most of the 467 tests, with changes for `school_id`.
- Android scaffold, design system and route guard (not compiled).
