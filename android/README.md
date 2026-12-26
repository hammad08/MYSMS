# Android app

Build: `gradle assembleDebug testDebugUnitTest` (JDK 17 or newer, Gradle 8.9 or newer, Android SDK 36).

## Try it against the real API, without Supabase or Meta

1. In `backend/`: `npm ci`, then `npm run demo`. It runs the real API on an in-memory database with a made-up school, and
   prints the accounts. No WhatsApp message leaves the computer. A message to 0300 9999999 fails, as for a parent who is not on WhatsApp.
2. Run the debug build on an emulator. It looks for the server at `http://10.0.2.2:3000/api/v1/`, which is the computer
   itself. For a phone, build with `-PschoolApiUrl=http://<computer address>:3000/api/v1/`.

`gradle assembleDemo` makes the release build, shrunk in the same way, for the demo server. Try it before each release: shrinking can break
what works in a debug build. Making the release itself: `docs/deploy/android-release.md`.

A release build refuses to start without `-PschoolApiUrl=https://.../api/v1/`.

## The API client

`core/network/.../api/` is generated from `openapi/openapi.yaml`; do not edit it. After changing the contract run
`npm run android:client` in `backend/`. CI fails when the two differ.

- Call through `apiCall { ... }`: it returns the answer or an `ApiFailure` a screen can show.
- `ApiFailure.Offline` means that it is unknown whether a change was saved.
- In a request, an optional field left at null is not sent. `Clearable(null)` empties it.
- `:app` provides the `TokenStore`. Tokens are refreshed once for all waiting calls; requests are never logged.
- `DEMO_API_URL=http://localhost:3000/api/v1/ gradle :core:network:testDebugUnitTest` also runs the client against the demo server.

## Tests that draw or run the app without a phone

- `SCREENS=1 gradle :app:testDebugUnitTest` writes a picture of each screen, in English and Urdu, to `app/build/screens/`.
- With a freshly started demo server, `DEMO_API_URL=http://localhost:3000/api/v1/ gradle :app:testDebugUnitTest -PschoolApiUrl=http://localhost:3001/api/v1/`
  signs in to the real app as a teacher, an admin and the gate phone, and marks attendance while the connection is cut (port 3001 is
  a cable in the test).
- The camera, the Android Keystore and real network changes still need an emulator or a phone.
- Tests run on desktop Java. Android's regex engine is stricter, for example about an unescaped `}`.

## Without internet

- Reading: `SavedAnswers` in `core/network` keeps the server's answers to the questions on its list, and gives them back when the
  server cannot be reached. The bar above the tabs then says how old they are. Inject the `@Fresh` API where an old answer would be wrong.
- Screens show what is on the phone first and then ask the server: wrap the first load in `fromPhone { }` (`PageViewModel` does it by itself).
  It never asks the server and gives null when something is missing. Not for forms: a later answer would replace what was typed. Create APIs
  with `retrofit.api()`, because `retrofit.create()` does not know about `fromPhone`.
- Writing: `SetupStore`, `StudentsStore`, `AttendanceStore`, `MarksStore` and `DiaryStore` keep what was entered and `Uploads` sends it. A change goes with what the
  person saw before (`base`). When the school has something else by then, both are shown and a person chooses. No clock decides.
- `WorkManager` uploads in the background, but only on a network that Android has found to reach the internet. While the app is open and something
  waits, `SessionViewModel.keepUploading` tries too: after 30 seconds, then less often, at most every five minutes.
- What the server refuses stays in the list "Saved on this phone" with the reason until a person removes it.
- New students (`StudentsStore`): the server hands out admission numbers, ids and signed cards in advance (`POST /students/reserve`), so a
  student has all three at once. They are uploaded first, because marks and attendance may be about them. The father's CNIC stays in the
  encrypted database only until the student is uploaded.
- The setup of the school (`SetupStore`: school years, classes, sections, subjects, teachers, settings, maximum marks and grades): each change is
  one row that is sent in order, before the students. `SetupOverlay` puts what still waits into the server's answers, so every screen shows it.
  The app chooses the id of a new thing, and the server returns the first one when it is sent twice. When a class is refused, only what
  belongs to it waits. A new teacher's password stays in the encrypted database only until the teacher is uploaded, and only then can the
  teacher sign in. With internet a refusal is shown at once and nothing is kept.
- Student cards are drawn and printed on the phone (`CardSheet.kt`). When the phone does not have every card of a class, the server makes the PDF.
- An Excel file is checked by the server, or on the phone when there is no answer or when students still wait here (`ImportFile.kt`,
  `ImportRows.kt`, `ImportTemplate.kt`). Both are tested with `openapi/import-cases.json`. The phone does not know the numbers of removed
  students or whole CNICs, so the server can still refuse a student later; that student then waits for an admin.
- What goes to parents, and locking results (`SendsStore`): one row for each send. It is uploaded last, after the marks, homework or notice that
  it is about, and only when the school still has what the person saw: the same results, the same text, nobody new among the parents. If not, a
  person looks again. The server knows what a parent already has, so sending a row twice does no harm. `PhonePreviews` works out who gets what
  while the server cannot be reached. Unlocking results and trying a failed message again need internet.
- Report cards and class sheets are drawn on the phone (`ResultPages.kt`) without internet, or while marks wait. They say "Provisional" until the
  results are locked and the school has every mark. Otherwise the server's PDF is printed. Both should look the same: `backend/src/pdf/layouts`.
- `Keeper` reads ahead, slowly, what the screens of a teacher's classes need.
- `ResultsCalc.kt` repeats the server's calculation of results. Both are tested with `openapi/results-cases.json`.
- After 30 days without an answer of the server the app is locked until there is one. What waits is kept.
- The database is encrypted with a key from the Android Keystore. `gradle :core:database:connectedDebugAndroidTest` tests that on an
  emulator; CI does it too. The other tests use a plain file.

## Attendance on the phone

- `AttendanceStore` keeps what was marked or scanned until the server has answered. The server's rules decide (`backend/src/attendance/README.md`).
- A scan is sent at once when there is internet. After four seconds without an answer it is kept under the same id and sent later.
- Without internet the signature of a card is not checked on the phone; the server does it when the scan arrives.
- Scans alone never save a day. "Save attendance" does, also when every child was scanned (`days_to_save`).
- After changing a table, raise the version of `SchoolDatabase` and add a migration: phones may hold attendance that is not uploaded.

## The daily diary

- One screen: a class and a day, a line per subject. Saving never sends; sending takes two taps and only sends the version on the screen.
- Teachers share one diary. A save that meets a newer version goes on from there; only when the same subject was changed, the person looks first.
- `/me` is asked each time the screen opens, so a changed permission to send or a changed class shows without signing in again.
