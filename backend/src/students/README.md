# Students, guardians and admission numbers (task ST1)

Modules: `StudentsModule` (this folder) and `AdmissionsModule` (`../admissions`). Tables (migration `0003_students.sql`): `students`, `enrollments`, `guardians`, `admission_counters`.

## Data rules other tasks must know
- A student has one **enrollment per academic year** (`enrollments.academic_year_id` = the "session"). Section, class and roll number come from the enrollment. Marks, attendance and messages should hang off `enrollments.id`.
- Messages go to the **primary guardian** only (exactly one per student, enforced by a partial unique index and a deferred check). `students.whatsapp_number` / `whatsapp_opt_in` / `opted_*` are a mirror of the primary guardian, kept in step by this module. Do not write those columns directly; use the methods below.
- Consent is never pre-ticked (`whatsapp_opt_in` defaults to false). A number that opted out with a STOP reply (`opt_out_source = 'stop_reply'`) cannot be switched on again by staff (409).
- Soft delete: always filter `students.deleted_at IS NULL` (and `enrollments.deleted_at`, `guardians.deleted_at`). A deleted student keeps its admission number reserved.
- Father's CNIC: `father_cnic_enc` (AES-256-GCM, aad `students.father_cnic`) and `father_cnic_hash` (keyed HMAC). No API returns the CNIC; admin gets `father_cnic_masked`. Family key: `StudentsService.familyId(student)` (opaque, from the hash, else from the number). Siblings share `father_cnic_hash` within one school.
- Phones are E.164 (`normalizePhone`, `maskPhone` exported from `index.ts`). Never log, return or audit a full number or CNIC outside the send pipeline; use `maskPhone`.

## Service methods (inject from `StudentsModule`, which exports them)

All take the caller's transaction `db` (`TenantTx.run((db) => ...)`, or `SystemTx.run` for jobs and the webhook; then pass `schoolId` where shown).

`GuardiansService`
- `listSectionRecipients(db, sectionId, { academicYearId?, schoolId? }): SectionRecipient[]` - one row per active student of the section, ordered by roll number: `studentId, admissionNo, name, rollNo, preferredLanguage, guardianId, whatsappE164, whatsappMasked, optedIn, optedOutByStop, eligible`. `eligible` = has a number, opted in, not STOPped. `whatsappE164` is the full number for sending only. Does not check teacher scope: the route must call `TeacherScopeService.assertSection`. Use `schoolId` under `SystemTx`.
- `listRecipients(db, { sectionId | classId | studentId, academicYearId })` - the same rows for a class, one student or, with only a session, the whole school.
- `getPrimaryContacts(db, studentIds)` - `Map<studentId, { guardianId, whatsappE164, whatsappMasked, optedIn, optedOutByStop }>`.
- `recordOptOutByNumber(db, e164, source = 'stop_reply', { schoolId? })` - for the STOP handler (run in `SystemTx`): opts the number out on every guardian and student row carrying it (all schools unless `schoolId`). Returns the number of guardians changed.
- `mirrorPrimary`, `updatePrimaryContact`, `createPrimary`, `consentForNumber` - internal helpers used by this module (import tasks may call `createPrimary` + `mirrorPrimary` inside their own transaction; use `nextConsent(prev, wantOptIn, 'import')` from `consent.ts` for consent fields).

`StudentsService`
- `familyId(student)` - opaque family key for notice de-duplication (same value for siblings).
- HTTP-facing: `list`, `get`, `create`, `update`, `remove`, `restore`, `family` (use the REST routes rather than these from other modules).

`StudentAccessService`
- `load(db, id)` - the student or 404; 403 for a teacher outside the student's section. `currentYearId(db)`.

`AdmissionNumberService` (`../admissions`, exported by `AdmissionsModule`)
- `generate(db, schoolId, yearStart)` - next free number, atomic (`INSERT ... ON CONFLICT DO UPDATE ... RETURNING` on `admission_counters`). Call inside the transaction that inserts the student.
- `noteManual(db, schoolId, admissionNo)` - call for every typed or imported number; moves the counter forward when the number follows the school format, so a generated number never clashes.
- `preview(db, yearStart)` - read only.
- Format comes from `school_settings` (`admission_prefix`, `admission_include_year`, `admission_digits`): `2027-0106`, `GHS-2027-0106` with a prefix, `GHS-0106` without the year (single counter). Year = start year of the student's academic year. `admission-format.ts` also parses templates like `{YY}-{SEQ:4}`.

## REST routes (admin = A, teacher = T)
`GET /students` (A,T; `q`, `classId`, `sectionId`, `admissionNo`, `sessionId`, `page`, `page_size`; `deleted=true` admin only), `POST /students` (A), `GET|PATCH|DELETE /students/{id}`, `POST /students/{id}/restore` (A, new), `GET /students/{id}/guardians` (A,T), `PUT /students/{id}/guardians` (A), `GET /students/{id}/family` (A), `GET /settings/admission-numbering/preview` (A).
Teachers: read only, only students enrolled in an assigned section (current academic year), no CNIC fields, no `family_id`, `whatsapp_number` null (masked only).
