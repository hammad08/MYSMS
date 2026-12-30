# WhatsApp core (task BD3)

Tables (migrations `0009_outbox.sql`, `0011_outbox_send_marker.sql`, `0012_outbox_unanswered_index.sql`): `whatsapp_platform_config` (one row, encrypted secrets, `send_rate_per_sec`), `whatsapp_templates` (4 names x en/ur, seeded as drafts), `message_batches`, `messages` (the queue).

## Sending (other tasks)
`EnqueueService.enqueue({ kind: 'result'|'notice'|'diary', label?, ref?, items }, { db?, schoolId? })` inside the caller's transaction. Item: `{ studentId, idempotencyKey, templateName, language, variables[], media?: { ref, filename } }`.
Returns `{ batch_id, queued, skipped, duplicates, items[{ student_id, status: queued|skipped|duplicate, message_id, reason? }] }` (the 202 body of the send endpoints).
- Consent comes from the student's primary guardian (`GuardiansService.getPrimaryContacts`): NO_NUMBER, INVALID_NUMBER, OPTED_OUT (STOP), NO_CONSENT are stored as `skipped`. The worker checks consent again just before sending.
- Same `idempotencyKey` = same message (`duplicate`). A `skipped` or `cancelled` message with that key is revived when the parent can be messaged; a `failed` one needs the manual retry endpoint.
- Variables: build them with `variables.ts` (`resultVariables`, `noticeVariables`, `noticePdfVariables`, `diaryVariables`; Urdu term and pass/fail words live in that one file). Wrong count or a line break gives 422 and nothing is written.
- Templates with a document header need `media.ref`, a private storage path. The storage task must call `MediaLoaderRegistry.register({ load(ref, { schoolId }) => { data, mimeType } })`; the worker uploads it to Meta once per `ref` and reuses the media id for the other rows.

## Before WhatsApp is connected
Sending is off until the platform config has a token and a phone number id and Meta has approved at least one template (`SendingReadyService`, `backend/src/staff/`). Until then every route that queues a message (`@SendsNow()`: the three sends and both retries) answers 409, and `GET /me` says `sending_on: false`, so the app shows sending as coming soon. Put `@SendsNow()` on a new route that sends. It turns on by itself. Messages that were queued before this rule existed still wait, and go out once WhatsApp is connected unless an admin cancels them (`POST /messages/batches/{id}/cancel`).

## Worker
`OutboxWorker.tick()` claims due rows (`FOR UPDATE SKIP LOCKED`, lease 5 min), sends, writes the outcome. Timer starts with the API unless `NODE_ENV=test` or `WHATSAPP_WORKER=off`. Retries: 3 after the first attempt (1, 5, 15 minutes), only when Meta clearly did not take the message; permanent errors fail at once and wait for `POST /messages/{id}/retry`. `WHATSAPP_GRAPH_BASE_URL` overrides the Graph host (tests point it at `test/fake-meta`).

**No double sends.** The worker marks a row (`send_started_at`) just before calling Meta and never claims a marked row again. If the answer is lost (timeout, dropped connection, gateway error, vague server error, crash), even if the message was cancelled meanwhile, the row becomes `failed` with `DELIVERY_UNKNOWN`. Bulk `retry-failed` leaves it out; an admin can still retry that one message. Meta echoes `send_token` in its status webhooks (`biz_opaque_callback_data`), which corrects the row if the message did go out.

## Routes
`/platform/whatsapp/config|templates...` (super admin), `/messages`, `/messages/batches`, `/messages/batches/{id}`, `/messages/{id}/retry|cancel`, `/messages/batches/{id}/retry-failed`, plus added `POST /messages/batches/{id}/cancel` (admin), `GET|POST /webhooks/whatsapp` (public, signature / verify token).
