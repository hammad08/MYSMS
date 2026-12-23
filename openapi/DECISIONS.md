# API v2 contract: decisions where the Design Document was silent

Design paths are used verbatim. Everything below is my choice; the owner can overrule.

## Conventions
- Base `/api/v1` (servers entry). Query params keep the design's camelCase (`classId`, `sectionId`, `admissionNo`); JSON bodies and fields are snake_case (as in the design's entity fields).
- Pagination: `page` (1-based) and `page_size` (default 50, max 200); response `{data, pagination:{page,page_size,total,total_pages}}`. Small bounded lists (grading presets, templates, guardians, term status) return `{data}` or a plain object without paging.
- Error envelope `{error:{code,message,details,request_id}}`; `details` is a list of `{field,code,message}` for validation (422) errors. Codes are the `ErrorCode` enum.
- Marks and percentages are decimal strings (`Decimal`), never JSON numbers. Phones are E.164 (`+923...`).
- Every op has `x-roles` (super_admin/admin/teacher; `public`/`meta` for unauthenticated) and, where teachers are allowed, `x-teacher-scope`.
- Unpublish and attendance corrections require a `reason`; notice rejection requires a `reason`.

## Privacy
- `father_cnic` exists only in request bodies (writeOnly). No response ever contains a full CNIC. Admin responses carry `father_cnic_masked`; teacher responses omit CNIC fields and `family_id`.
- `whatsapp_number` (full) is returned only to admin; `whatsapp_number_masked` is always present. Message status lists and notice previews always use `recipient_masked`, for every role.
- WhatsApp platform config returns only `has_access_token`, `has_app_secret`, `has_verify_token`; secrets are write-only.

## Added paths (not in the design table)
- `GET /settings/school`, `PATCH /settings/school`; `GET/PUT /settings/attendance` (late cut-off 08:30, weekly off).
- `GET /settings/admission-numbering/preview` (admission number preview, read-only, does not consume the counter).
- `GET /grading/presets`.
- `GET /exams/terms?sectionId=` (progress and publication state), `GET /exams/max-marks`, `PATCH /exams/marks` (single-cell autosave; `PUT` is bulk).
- `/students/{id}/guardians` (GET, PUT replace), `/students/{id}/family`, `/students/import/jobs/{id}` and `/errors.csv`.
- `POST /qr/verify`, `GET /qr/public-key` (design gave only the cards/QR endpoints).
- `GET /attendance/review` and `POST /attendance/review/confirm` (teacher reviews unscanned students; default proposal absent), `GET /attendance/conflicts`, CSV variants `/attendance/daily.csv`, `/monthly.csv`, `/student/{id}.csv`.
- `GET /diary/{id}`, `GET /diary/{id}/versions`.
- `GET /messages` (filterable status list), `GET /messages/batches` (history), `POST /messages/{id}/cancel`.
- `GET /notices/{id}`, `POST /notices/{id}/preview` (family de-dupe preview).
- `/platform/whatsapp/config` and `/platform/whatsapp/templates` (+ `/{id}/submit`, `/sync`), super admin only.
- `GET /health` is public. `GET /schools/{id}` added.

## Behaviour choices
- "years" in the brief = academic sessions (`/sessions`); `PATCH is_current` switches the current one.
- Diary: one entry per section and date with `lines[]` (one per subject); PATCH replaces the lines and raises `version`. Send is 202 with a `SendAccepted` batch; a version already sent to a student is not created again.
- `POST .../send` endpoints return 202 `{batch_id, queued, skipped, duplicates}`. Results send needs `confirm_lock: true` when the term is not yet published (sending publishes).
- `POST /notices/{id}/send` takes `confirm_recipient_count` from the preview and returns 409 if the count changed. Audience is stored on the notice and may be overridden at preview/send time.
- An admin chooses for each teacher, separately, what they may send to the parents of their own sections: `can_send_results`, `can_send_diary`, `can_send_notices` (all off for a new teacher; replaces `can_send`). Sending results locks the term for a teacher as it does for an admin; `/exams/publish` and `/exams/unpublish` stay with the admin. With `can_send_results` a teacher also reads and retries the result messages of their own sections.
- SN3: a teacher with `can_send_notices` may preview and send their own notices to their own sections. Until the approval workflow (NA1) a draft is sent directly and the sender is recorded as `approved_by`; submit, approve and reject are not served yet.
- SN3: a notice may carry `translation` (the same text in the other language); each parent gets the language they prefer. A sent notice may go to another audience; numbers that have it show as `already_sent`.
- SN3: a diary that parents have been sent cannot be deleted, only edited and sent again. `base_version` on PATCH guards against overwriting a colleague's edit.
- Admins may approve their own draft (design: admin-created notices can go straight to approved). A notice moved to `rejected` can be edited and resubmitted (`rejected` added to notice states, as requested).
- Attendance sync: `accepted`, `duplicate`, `conflict` lists keyed by `client_uuid`; entries for sections outside a teacher's scope are returned as conflicts.
- Attendance manual save does not overwrite existing entries (duplicates are returned); changes go through `PATCH /attendance/{id}` (admin, or a teacher for their own sections until an admin has corrected the entry; reason, audited).
- `GET /usage`: admin sees own school; super admin sees all, optionally `schoolId`. `GET /audit-logs`: admin own school, super admin may filter `schoolId`.
- Webhook GET is secured by the verify token query; POST by the `X-Hub-Signature-256` HMAC scheme (no bearer).
- Lint: `no-ambiguous-paths` is switched off in `redocly.yaml` because design paths `/messages/batches/{id}` and `/messages/{id}/retry` match textually; ids are UUIDs so there is no runtime clash (routers must register the literal `batches` routes first).

## For the owner to resolve
1. CNIC for admin: the brief says admin-only and never full in a response, so even admin only sees a masked value. Is a "reveal full CNIC once" endpoint wanted for admin editing? Not added.
2. `/schools/{id}/admins` and teacher accounts: temporary password versus emailed invite (I allow both).
3. Is `/sessions` mutation also allowed to teachers? Assumed read-only.
4. Notices to "one student" with siblings: preview marks siblings `same_family`, so selecting one student always sends to that student's number.
