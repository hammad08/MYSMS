# Project status (23 Dec 2026)

Source of truth for task state: `tasks_v2.json` (status field). Plan: `ARCHITECTURE-v2.md`. Rules for new agents: `docs/agent-brief.md`.

## Done and checked (backend: 705 tests pass, 37 database tests pass, typecheck clean)

| Task | What |
|---|---|
| FD1 | OpenAPI v2 contract, 134 operations (`openapi/`) |
| FD2 | Database foundation: migrations 0000-0002, row-level security per school, test harness on PGlite |
| FD3 | API core: Supabase token check, per-request school isolation, errors, rate limits, health |
| ST1 | Students, guardians, CNIC encryption, admission numbers (migration 0003) |
| BD1 | Schools, academic structure, staff and what each teacher may send (migration 0016), gate role, settings, audit log, create-school script (migration 0010) |
| BD2 | Grading, exams, marks, publish/unpublish locking, results engine (migrations 0005, 0006) |
| BD3 | WhatsApp: platform config, templates, Postgres queue, worker, webhook with STOP (migrations 0009, 0011) |
| PD1 | Printed pages (`backend/src/pdf/`): report card, class sheet, diary and notice PDFs in English and Urdu, private storage, clean-up after 7 days. Not run against a real Supabase bucket; the Urdu wording needs a reader's review |
| BD4 | Attendance and QR (migrations 0007, 0008): scanning, manual save, review, offline sync, corrections, daily, monthly and student reports with CSV, signed QR cards and printable card sheets. Rules in `backend/src/attendance/README.md` and `backend/src/qr/README.md`. Not tested with a real phone camera or with truly parallel database connections. |
| ST2 | Import students from Excel, server side (`backend/src/imports/`, migration 0015): template, preview with errors by row, all-or-nothing import. Rules in its README. Android screen: Students, "From Excel" (admins). Not tried with Microsoft Excel itself |
| QA5 | Meta template pack and pilot checklist (`docs/meta/`) |
| SN1 | Send results (`backend/src/messages/results/`), by admins and by teachers with `can_send_results` for their own sections: preview, one message and PDF per child, status, and after a correction only the changed children are sent again. Tested with 30 children against a fake Meta server, not the real one. |
| SN3 | Diary and notices (`backend/src/diary/`, `backend/src/notices/`, migration 0013): versions, subject teachers' own lines, sending by admins and teachers with `can_send_diary` or `can_send_notices`, notices in two languages, once per phone number, history. Tested against a fake Meta server. |
| QA1 | Access tests (`backend/test/security/`): every route called by the wrong school, teacher, gate phone and platform owner |
| QA2 | Security review of the server (`docs/security/second-review.md`): findings, fixes and what stays open. No high finding is open. |
| QA3 | End-to-end test (`backend/test/e2e/`): one school from setup to 30 results, STOP reply and retry, against a fake Meta server |
| AN1 | Android API client (`android/core/network/`), generated from the contract, and `npm run demo`: the real API with a made-up school, used in place of a mock server |
| AN2 | Android foundation: sign-in, encrypted storage, roles, Urdu, theme, and the attendance queue that uploads when the internet returns. Checked on an emulator (Android 17). From AN3 also the home screen |
| AN3 | School setup on Android: school years, classes, sections, subjects, teachers with their classes and a new password, attendance times, admission numbers and the activity log. Checked on an emulator (Android 17). |
| AN4 | Students on Android: list, search, add, edit, the parent's number and permission, remove, the QR card on screen and printing cards. Checked on an emulator, printing only up to the saved PDF, not on a real printer. A half-filled form is lost if Android closes the app; keeping it would mean storing the CNIC on the phone. |
| AN5 | Attendance on Android: marking by hand, scanning cards in class and at the gate (also offline), waiting entries, children marked twice, and the day, month and student reports, which can be saved as an Excel table (CSV). Changing an entry the school already has needs a reason. Checked on an emulator with pictures of cards; not with a phone's own camera and printed cards, nor on older Android. |
| AN6 | Exams on Android: terms and how far each subject is, maximum marks, pass mark and grade limits, entering marks with the app's own number keys (saved one by one, needs internet), class results with lock and unlock, one student's result for each term and the PDFs. Checked with pictures, against the demo server and partly on an emulator. The Urdu wording is new and needs the owner's check. |
| AN7 | Sending on Android: reports (also from the class results) and notices, with a check before sending, the reasons for leaving someone out, and a status for each student with what to do about it. Checked with pictures and against the demo server; not yet on an emulator. The Urdu wording is new and needs the owner's check. Teachers see only what an admin lets them send. |
| QA4 | Server setup guide (`docs/deploy/README.md`), followed step by step on a real PostgreSQL with a stand-in for Supabase, and the script for the platform owner and the WhatsApp details. What was not tried is listed at its end. |
| AN8 | Daily diary on Android: writing, editing and sending the diary of a class. Checked with pictures and against the demo server; not yet on an emulator. |
| AN9 | An easier app: tabs, a Home that shows today and what needs attention, one scanner for all classes, "Who is absent?", a Messages tab, students by class, setup steps for a new school, and plainer words. Checked with pictures and against the demo server; not yet on a phone. |
| AN11 | Teachers' work without internet: attendance and its corrections, marks, the diary, results and reports. Entries wait on the phone in an encrypted database and upload by themselves; when two people changed the same mark or homework, both are shown and one of them chooses. The app locks after 30 days without internet. Checked with two simulated phones and against the demo server with the connection cut; still to do: two real phones in aeroplane mode. Sending and printing results still need internet. The server has to be updated before the app. |
| AN12 | Students without internet, for admins: adding, changing and removing, fees, QR cards made and printed on the phone, and the Excel import. Two admins who changed the same field see both values and choose. Checked with two simulated phones and against the demo server with the connection cut; still to do: real phones and a real printer. No database change. |
| AN13 | School setup without internet, for admins: school years, classes, sections, subjects, teachers and their classes, settings, maximum marks and grades. A new teacher can sign in once the setup is uploaded. Two admins who changed the same field see both values and choose. Checked with two simulated phones and against the demo server with the connection cut; still to do: real phones. No database change. The server has to be updated before the app. |
| AN14 | Without internet: locking results, sending results, notices and the diary (they wait on the phone and go once when it is online), and printing report cards and class sheets. The phone checks again before a send goes, and asks a person when something changed. Tested against the demo server with the connection cut; still to do: real phones, a real printer and real WhatsApp. No database change. The server has to be updated before the app. |
| AN15 | Version 8: what the trials of versions 6 and 7 on two emulators found. Pages for classes never opened work offline, clashes show both values, removing asks first, a repeated notice counts as sent, and the open app tries uploads again itself. Still to do: real phones, a real printer and real WhatsApp. No database change. |
| AN16 | Owner screens: the platform owner signs in to the same app, adds schools, gets the login for each school's admin and makes new passwords for admins. Needs internet. On Render the owner login is made from two variables (`docs/deploy/render.md`). Tested against the demo server; still to do: the online server and a real phone. The Urdu wording is new and needs the owner's check. No database change. The server has to be updated before the app. |
| AN17 | Sending to parents is off until WhatsApp is connected: the server refuses it, and the app shows it grey as "Coming soon". It turns on by itself. The server has to be updated before the app; with an older server the app keeps sending off. |
| AN18 | Version 10: for a school's admin the platform owner can type the new password, or let the app make it as before. No change on the server. |

## In review
- Test server on Render's free plan (`render.yaml`, `backend/src/start-hosted.ts`, `docs/deploy/render.md`): sets up database, storage, first school and admin by itself. Tried on a real PostgreSQL with a stand-in for Supabase, not yet on Render.
- AN10 release build for Android 16, release guide and Play Store checklist (`docs/deploy/android-release.md`). Open: running the shrunk build and the pilot flows on an emulator.

## Ready to start (all dependencies done)
- **EX1** owner action: Supabase project, Meta verification, WhatsApp number, submit templates
- After the pilot: UC1 usage counters and platform APIs, YR1 year rollover

## Waiting on something
- NA1 notice approval (after the pilot)
- The Urdu wording added after AN5 needs the owner's check.

## Known gaps and open decisions
1. Phone mask format: code uses `********4567`; contract example is `+92300*****67`.
2. Urdu messages: the term and PASS/FAIL words are sent in Urdu by default (ٹرم 1, and پاس, فیل as on the result card); owner has not confirmed.
3. CNIC: admins see it masked only; no reveal-once endpoint. Teacher account creation allows temporary password or invite, but the invite email is not actually sent yet (needs a real call in `src/auth`).
4. Settled: every answer of the server is compared with `openapi.yaml` in `npm test` (`backend/test/security/`), and the differences found were fixed in the contract.
5. Settled for the pilot: a phone without internet reads the card but does not check its signature. The server checks every card when the scan arrives; a false or replaced card is then refused and the child shows as not scanned. In class only children on the list are taken. The gate account is still refused `/me`, `/auth/logout` and `/qr/public-key`.
6. Publishing or sending Term 3 also locks Terms 1 and 2, and Term 3 must be unpublished before them.
7. A WhatsApp send whose answer is lost is no longer repeated (migration 0011). It shows as failed with `DELIVERY_UNKNOWN` until Meta's webhook corrects it or an admin retries that one message. The app screens must explain this code.
8. Bad-signature webhook with invalid JSON returns 400 instead of 401 (body parser runs first).
9. `create-school` does not seed the grading scheme; it is created on first use.
10. Migration number 0004 is not used; the test harness allows gaps.
11. Not verified anywhere: real Supabase, real Meta, Docker, Caddy, the Android app on a real phone, true multi-connection concurrency.
12. The notices-to-siblings rule: until NA1, siblings sharing a phone number get one notice; different numbers get one each.
13. Of `GET /messages/...` a teacher gets only the results of their own sections, so a teacher who sends a diary or notice sees the counts of the send but not the progress of each message.
14. Settled with 4: `/messages` and `/messages/batches` are described as the server answers them (`Message`, `MessageBatchSummary`).

## Pilot scope
Pilot needs: students, marks and results, attendance and QR, diary, notices, send results. Excel import was moved ahead of the pilot. Deferred: notice approval and CNIC family dedupe, usage counters, Super Admin screens, year rollover.
