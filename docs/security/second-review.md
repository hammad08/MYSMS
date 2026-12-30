# Security review of the second build (task QA2)

Date: 2026-12-23. Scope: the server in `backend/src`, its database rules, its libraries, the setup guide and GitHub's checks, as in main after pull request 12. `backend-security-review.md` is about the first build (`src-v1-reference`), which does not run any more; its three high findings do not apply to this one.

**Result: no high finding is open.** Nothing here was tried on a real Supabase project, a real server or Meta.

## Found and fixed

| # | Weight | Finding | Fix |
|---|---|---|---|
| 1 | High | The setup guide and the pilot checklist gave Meta the wrong webhook address (without `/api/v1`). Delivery statuses would not arrive, and **a parent's STOP would never be recorded**. | Both corrected. |
| 2 | High | `body-parser` could be made to hang by a stranger with a crafted compressed request, because it reads the request before the sign-in check. | Pinned to 1.20.9 or later in `package.json`, `overrides`. |
| 3 | Medium | A teacher who was switched off could still write and edit their own notices, and an admin or gate phone could go on, until the token ran out (up to an hour). | `ActiveStaffGuard` asks the database on every request of a school's staff, for the account and for the school. This is a transaction of its own, about four trips to the database. `test/security` tries every route. |
| 4 | Medium | `multer` had several ways to exhaust the server. Only an admin can upload (Excel import). | Pinned to 2.5.0 or later. |
| 5 | Medium | All schools share Supabase's limit on sign-ins, since Supabase sees only the server's address. Many wrong passwords from different places could keep everybody out. | Setup guide, part 4: raise the limit. Not something the code can solve with the present keys. |
| 6 | Low | `zod`, `qs`: known problems, not reachable here. `@nestjs/config` (with `lodash`), `@nestjs/jwt` and `argon2` were installed and never used. | Updated; the unused ones removed. |
| 7 | Low | The guide did not say to switch off sign-ups and the Data API in Supabase, and said the script for the first school did not exist. | Guide, parts 4, 8 and 13. |
| 8 | Low | GitHub's checks ran with more rights than they need. | Read only. |

## Library warnings that stay

`npm audit --omit=dev` still lists these. None can be reached in this app:

- `@nestjs/core` (injection into server-sent events) and `file-type` through `@nestjs/common` (endless loop, zip bomb): the app has no server-sent events and does not use Nest's file type check. Goes away with NestJS 11 or later, a larger update.
- `prisma`, `@prisma/config`, `effect`, `deepmerge-ts`: the command line tool, which reads only our own schema. The running server does not load it.

## Open, not high

- **No screen to switch off an admin or a gate phone.** Until there is one, see "Shutting someone out" in the setup guide.
- **The platform owner's account is not checked on each request**, because it belongs to no school. If it is banned in Supabase, a sign-in that is already open works until its token runs out, normally within an hour, also for creating schools, giving admins new passwords and changing the WhatsApp keys. The app keeps this sign-in on the owner's phone like any other, so a lost phone means banning the account or changing its password.
- **No tool to re-encrypt stored values with a new `FIELD_ENC_KEY`.** Old and new key work side by side, so a new key can be used at once, but the old one cannot be retired.
- **Request limits are counted in the server's memory.** They start again after a restart and are not shared if there is ever more than one server.

## Checked and found sound

- **Access:** a route without a role is closed. Every route was called with the ids of one school by the admin of another school, a teacher of another section, the gate phone, the platform owner and nobody; nothing was shown or changed. Each table has row level security, also for its owner, as a second lock.
- **Sign-in:** the kind of signature is fixed per key; role and school come only from the part of the token that users cannot edit; wrong passwords are limited per address and account without locking the real person out.
- **Secrets:** CNICs, WhatsApp keys and card keys are encrypted, each bound to its own column, and never returned. Logs and the activity log are scrubbed. No secret is in the repository's history as far as a search for the usual patterns shows.
- **Input:** unknown fields are refused; the hand-written SQL passes values as parameters; formulas are made harmless in the attendance tables for Excel.
- **WhatsApp:** Meta's signature is checked over the raw request in constant time before anything is read. The number is taken from the student's record at sending, never from the request.
- **QR cards:** signed per school, refused after a new card is made.
- **App:** no backup of names off the phone; unencrypted connections only in the test build.

The Excel import (pull request 13) was reviewed in its own pull request, not here. The diary screens (14) and the sending screens (15) were not in main yet and are not covered.
