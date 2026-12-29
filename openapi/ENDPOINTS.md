# Endpoint index (API v2)

Base path `/api/v1`. Roles: SA = super admin, A = admin, T = teacher (scoped to assigned sections/subjects). Generated from `openapi.yaml`; the spec is authoritative.

| Method | Path | Roles | Summary |
|---|---|---|---|
| POST | `/auth/login` | public | Sign in (proxies the identity provider) |
| POST | `/auth/refresh` | public | Exchange a refresh token for a new token pair |
| POST | `/auth/logout` | SA, A, T | Sign out and revoke the refresh token |
| GET | `/me` | SA, A, T | Current user, role, permissions and teacher assignments |
| POST | `/schools` | SA | Create a school and its first admin |
| GET | `/schools` | SA | List schools |
| GET | `/schools/{id}` | SA | Get a school |
| PATCH | `/schools/{id}` | SA | Update or deactivate a school |
| POST | `/schools/{id}/admins` | SA | Add an admin to a school |
| GET | `/schools/{id}/admins` | SA | List the admins of a school |
| PATCH | `/schools/{id}/admins/{admin_id}` | SA | Give a school's admin a new password |
| GET | `/settings/school` | A, T | Own school profile and defaults |
| PATCH | `/settings/school` | A | Update school name or default language |
| GET | `/settings/admission-numbering` | A, T | Get admission number format |
| PUT | `/settings/admission-numbering` | A | Set admission number format (prefix, year, digits) |
| GET | `/settings/admission-numbering/preview` | A | Preview the next generated admission number |
| GET | `/settings/attendance` | A, T | Get late cut-off and weekly off |
| PUT | `/settings/attendance` | A | Set late cut-off (default 08:30) and weekly off |
| GET | `/grading` | A | Active grading scheme with bands |
| PUT | `/grading` | A | Replace pass mark and edit grade bands |
| POST | `/grading/apply-preset` | A | Apply the 33, 40 or 50 percent preset |
| GET | `/grading/presets` | A | List the three built-in presets |
| GET | `/sessions` | A, T | List sessions |
| POST | `/sessions` | A | Create Session |
| GET | `/sessions/{id}` | A, T | Get Session |
| PATCH | `/sessions/{id}` | A | Update Session |
| DELETE | `/sessions/{id}` | A | Delete Session (soft delete) |
| GET | `/classes` | A, T | List classes |
| POST | `/classes` | A | Create SchoolClass |
| GET | `/classes/{id}` | A, T | Get SchoolClass |
| PATCH | `/classes/{id}` | A | Update SchoolClass |
| DELETE | `/classes/{id}` | A | Delete SchoolClass (soft delete) |
| GET | `/sections` | A, T | List sections |
| POST | `/sections` | A | Create Section |
| GET | `/sections/{id}` | A, T | Get Section |
| PATCH | `/sections/{id}` | A | Update Section |
| DELETE | `/sections/{id}` | A | Delete Section (soft delete) |
| GET | `/subjects` | A, T | List subjects |
| POST | `/subjects` | A | Create Subject |
| GET | `/subjects/{id}` | A, T | Get Subject |
| PATCH | `/subjects/{id}` | A | Update Subject |
| DELETE | `/subjects/{id}` | A | Delete Subject (soft delete) |
| GET | `/class-subjects` | A, T | List classsubjects |
| POST | `/class-subjects` | A | Create ClassSubject |
| GET | `/class-subjects/{id}` | A, T | Get ClassSubject |
| PATCH | `/class-subjects/{id}` | A | Update ClassSubject |
| DELETE | `/class-subjects/{id}` | A | Delete ClassSubject (soft delete) |
| GET | `/teachers` | A | List teachers |
| POST | `/teachers` | A | Create a teacher account |
| GET | `/teachers/{id}` | A | Get a teacher |
| PATCH | `/teachers/{id}` | A | Update or deactivate a teacher |
| DELETE | `/teachers/{id}` | A | Remove a teacher (soft delete, access revoked) |
| GET | `/teacher-assignments` | A | List teacher assignments |
| POST | `/teacher-assignments` | A | Assign a teacher to a section (and optionally a subject) |
| PATCH | `/teacher-assignments/{id}` | A | Change an assignment |
| DELETE | `/teacher-assignments/{id}` | A | Remove an assignment |
| GET | `/students` | A, T | Search and filter students |
| POST | `/students` | A | Add a student (admission number generated if blank) |
| GET | `/students/{id}` | A, T | View a student |
| PATCH | `/students/{id}` | A | Edit a student (CNIC and consent included) |
| DELETE | `/students/{id}` | A | Soft-delete a student |
| POST | `/students/{id}/restore` | A | Undo the deletion of a student |
| GET | `/students/{id}/guardians` | A, T | List guardian contacts |
| PUT | `/students/{id}/guardians` | A | Replace guardian contacts and consent |
| GET | `/students/{id}/family` | A | Siblings linked by father's CNIC hash |
| GET | `/students/import-template` | A | Download the Excel import template |
| POST | `/students/import/preview` | A | Validate an Excel file (dry run) |
| POST | `/students/import/commit` | A | Import the previewed rows |
| GET | `/students/import/jobs/{id}` | A | Import job status and counts |
| GET | `/students/import/jobs/{id}/errors.csv` | A | Download the row error report |
| GET | `/students/{id}/qr` | A | Student card data for a student |
| POST | `/students/{id}/qr/regenerate` | A | Reissue a lost card (old one stops working) |
| GET | `/sections/{id}/qr-cards.pdf` | A | Printable student cards for a section |
| POST | `/qr/verify` | A, T | Verify a QR token on the server |
| GET | `/qr/public-key` | A, T | School public key for offline QR verification |
| GET | `/exams/terms` | A, T | Entry progress and publication state per term |
| GET | `/exams/max-marks` | A, T | Max marks per subject and term for a class |
| PUT | `/exams/max-marks` | A | Set max marks per subject and term |
| GET | `/exams/marks` | A, T | Marks grid for a section, term and optional subject |
| PUT | `/exams/marks` | A, T | Bulk save marks |
| PATCH | `/exams/marks` | A, T | Autosave one mark cell |
| POST | `/exams/publish` | A | Lock marks and freeze the grading scheme |
| POST | `/exams/unpublish` | A | Unlock a published term (audited, reason required) |
| GET | `/results/student/{id}` | A, T | Individual result (term 3 includes cumulative columns) |
| GET | `/results/section/{id}` | A, T | Class-wise results |
| GET | `/results/student/{id}/pdf` | A | Student report card PDF |
| GET | `/results/section/{id}/pdf` | A | Class sheet PDF |
| POST | `/attendance/scan` | A, T, gate | Mark one student from a QR token (entry scan) |
| POST | `/attendance/manual` | A, T | Save attendance for a section and date |
| POST | `/attendance/sync` | A, T, gate | Upload offline entries |
| GET | `/home` | A, T | What is left to do today, for the Home screen (T: own classes) |
| GET | `/attendance/status` | A, T | Which sections have saved attendance on a day (T: own sections) |
| GET | `/attendance/review` | A, T | Unscanned students awaiting teacher review |
| POST | `/attendance/review/confirm` | A, T | Confirm reviewed absent/late/leave for unscanned students |
| GET | `/attendance/conflicts` | A, T | Conflicts from sync |
| PATCH | `/attendance/{id}` | A, T | Correct an entry (reason required, audited; T: own sections, not after an admin's correction) |
| GET | `/attendance/daily` | A, T | Daily report |
| GET | `/attendance/monthly` | A, T | Monthly report |
| GET | `/attendance/student/{id}` | A, T | Student-wise report |
| GET | `/attendance/daily.csv` | A, T | Daily report as CSV |
| GET | `/attendance/monthly.csv` | A, T | Monthly report as CSV |
| GET | `/attendance/student/{id}.csv` | A, T | Student-wise report as CSV |
| GET | `/diary` | A, T | List diary entries |
| POST | `/diary` | A, T | Create a diary for a section and date |
| GET | `/diary/{id}` | A, T | Get a diary entry |
| PATCH | `/diary/{id}` | A, T | Edit a diary (new version) |
| DELETE | `/diary/{id}` | A, T | Delete a diary entry |
| GET | `/diary/{id}/versions` | A, T | Version history |
| POST | `/diary/{id}/send` | A, T (can_send_diary) | Send the diary PDF to parents of the section |
| POST | `/messages/results/preview` | A, T (can_send_results) | Recipients and status for a session, section and term |
| POST | `/messages/results/send` | A, T (can_send_results) | Send results (all selectable, or selected students) |
| GET | `/messages` | A, T (can_send_results) | Message status list |
| GET | `/messages/batches` | A | Send history |
| GET | `/messages/batches/{id}` | A, T (can_send_results) | Live status per student |
| POST | `/messages/{id}/retry` | A, T (can_send_results) | Retry one failed message |
| POST | `/messages/{id}/cancel` | A | Cancel a pending message |
| POST | `/messages/batches/{id}/retry-failed` | A, T (can_send_results) | Retry every failed message in a batch |
| POST | `/messages/batches/{id}/cancel` | A | Cancel every message of a batch that has not left yet |
| GET | `/notices` | A, T | List notices |
| POST | `/notices` | A, T | Create a draft notice |
| GET | `/notices/{id}` | A, T | Get a notice |
| PATCH | `/notices/{id}` | A, T | Edit a draft or rejected notice |
| POST | `/notices/{id}/submit` | A, T | Submit for approval |
| POST | `/notices/{id}/approve` | A | Approve a pending notice (or approve own draft) |
| POST | `/notices/{id}/reject` | A | Reject with a reason |
| POST | `/notices/{id}/preview` | A, T (can_send_notices) | Audience preview with family de-duplication |
| POST | `/notices/{id}/send` | A, T (can_send_notices) | Send a notice |
| GET | `/notices/history` | A | Sent notices with their batches |
| GET | `/platform/whatsapp/config` | SA | Platform WhatsApp configuration (no secrets) |
| PUT | `/platform/whatsapp/config` | SA | Set platform WhatsApp configuration and secrets |
| GET | `/platform/whatsapp/templates` | SA | List message templates |
| POST | `/platform/whatsapp/templates` | SA | Create a template draft |
| PATCH | `/platform/whatsapp/templates/{id}` | SA | Edit a template draft or record its state |
| POST | `/platform/whatsapp/templates/{id}/submit` | SA | Submit a template to Meta |
| POST | `/platform/whatsapp/templates/sync` | SA | Pull approval status from Meta |
| GET | `/webhooks/whatsapp` | public (verify token) | Meta webhook verification handshake |
| POST | `/webhooks/whatsapp` | public (HMAC) | Delivery statuses and STOP replies |
| GET | `/audit-logs` | A, SA | Review important actions |
| GET | `/usage` | SA, A | Messages sent per school and month |
| GET | `/health` | public | Liveness |
