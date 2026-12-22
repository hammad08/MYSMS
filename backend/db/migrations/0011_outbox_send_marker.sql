-- 0011_outbox_send_marker: stop one message from reaching a parent twice.
-- A send whose answer never arrives (timeout, dropped connection, crash) may or may not have been accepted by Meta, so it must
-- not be repeated automatically. The worker marks a row just before the HTTP call; a marked row is never claimed again.
-- No new tables, so the existing tenant_isolation policy still covers these columns.

ALTER TABLE messages ADD COLUMN send_started_at timestamptz;   -- set just before the call to Meta, cleared when Meta clearly refused it
ALTER TABLE messages ADD COLUMN send_token uuid;               -- identifies one send attempt; Meta echoes it in status webhooks

CREATE UNIQUE INDEX messages_send_token ON messages (send_token) WHERE send_token IS NOT NULL;
