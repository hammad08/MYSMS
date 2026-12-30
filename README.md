# School Rabta

A school management system for schools in Pakistan: an Android app for admins and teachers, and the server behind it. Parents need no app or login; the system is built to send them results, notices and homework on WhatsApp.

The app is in English and Urdu, and most daily work can be done without internet.

> **This repository is public so that you can read it.** It is not open source. See [License](#license).

![Admin's home screen, the student list, messages to parents, and teachers](docs/images/admin.png)

![Teacher's home screen, scanning student cards, checking who is absent, and attendance by class](docs/images/teacher.png)

![Choosing whose results to send, checking the message first, the status of each parent, and the same screen in Urdu](docs/images/send-results.png)

*All schools, people and numbers in the pictures and tests are made up.*

## What it does

- **Students:** records, guardians, classes and sections, fees, and importing a whole school from Excel
- **Attendance:** scanning student cards with the phone's camera, in class or at the gate, or marking by hand; daily, monthly and student reports
- **Exams:** three terms, marks for each subject, grades that each school sets, and a Term 3 result over all three terms
- **Daily diary:** homework for each class and subject
- **Messages to parents:** results as a PDF, notices and homework through the WhatsApp Business Cloud API, with the status of each message
- **Roles:** admin, teacher (only their own classes, and only the sending an admin allows), a gate phone that can only scan, and the platform owner, who adds schools and makes logins for their admins

## How it is built

```mermaid
flowchart LR
  A["Android app<br/>Kotlin, Compose"] -->|HTTPS| B["API<br/>NestJS, TypeScript"]
  A --- L[("Encrypted database<br/>on the phone")]
  B --> D[("PostgreSQL<br/>row-level security")]
  B --> S["Supabase<br/>sign-in, PDF storage"]
  B --> Q["Message queue<br/>in PostgreSQL"] --> W["WhatsApp<br/>Cloud API"]
  W -->|"delivery status, STOP"| B
```

| Part | Made with |
|---|---|
| Android | Kotlin, Jetpack Compose, Room with SQLCipher, Hilt, WorkManager, CameraX, ML Kit, Retrofit |
| Server | Node.js, TypeScript, NestJS, Prisma, PostgreSQL, Supabase Auth and Storage |
| Between them | An [OpenAPI contract](openapi/openapi.yaml); the app's client is generated from it |
| Checks | Jest, PGlite, JUnit, Robolectric, GitHub Actions |

## Parts worth reading

- **Work without internet.** Changes wait in an encrypted database on the phone and upload by themselves. If two people changed the same thing, both values are shown and a person chooses. [How it works](android/README.md#without-internet)
- **Schools kept apart by the database.** PostgreSQL's row-level security limits each request to one school, and [tests](backend/test/security) call every route as the wrong school, teacher or role. [Design](ARCHITECTURE-v2.md#multi-school-isolation)
- **No message sent twice.** A queue in PostgreSQL gives each message a key of its own. If WhatsApp's answer is lost, the message is not repeated by itself. [Code](backend/src/whatsapp)
- **Student cards that cannot be made up.** Each QR code is signed with the school's own Ed25519 key, and a replaced card stops working. [Rules](backend/src/qr/README.md)
- **One calculation, two languages.** The phone and the server both work out results, and both are tested with the [same cases](openapi/results-cases.json).
- **Security review.** [What was found, fixed and left open](docs/security/second-review.md)

## Where it stands

The app and server work together on a test server. The project is not in use at a school yet, and sending has been tested against a stand-in for WhatsApp, not the real service. [Detailed status](docs/STATUS.md)

The code was written with [Claude Code](https://claude.com/claude-code), as the commit history shows.

## Find your way around

| Folder | What is in it |
|---|---|
| [`android/`](android) | The app, one module for each feature |
| [`backend/src/`](backend/src) | The server |
| [`backend/db/migrations/`](backend/db/migrations) | The database, as SQL |
| [`openapi/`](openapi) | The contract between the app and the server |
| [`docs/`](docs) | Guides: [setting up a school](docs/set-up-your-school.md), [server](docs/deploy/README.md), [test server](docs/deploy/render.md), [the owner login, which adds schools](docs/deploy/render.md#the-owner-login-and-more-schools), [Android release](docs/deploy/android-release.md), [WhatsApp](docs/meta/pilot-checklist.md) |

`backend/src-v1-reference/` is the first version, kept for reference. It does not run.

## License

Copyright © 2026 [hammad08](https://github.com/hammad08). All rights reserved.

You may read the code here on GitHub to assess the author's work. You may not use, copy, change, share or sell it, in whole or in part, without written permission. Details are in [LICENSE](LICENSE).
