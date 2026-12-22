-- 0012_outbox_unanswered_index: the worker looks for unanswered sends on every pass, including messages cancelled while their
-- send was in progress. Sent rows keep their marker, so without this index the search would slow down as messages pile up.
CREATE INDEX messages_unanswered ON messages (next_attempt_at) WHERE send_started_at IS NOT NULL AND status IN ('pending', 'cancelled');
