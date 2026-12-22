# Sending results

`POST /messages/results/preview` shows every child of a section with what stops a send. `POST /messages/results/send` queues one message and one PDF per child, for siblings too. Admins only.

- **All or nothing.** The PDFs are drawn and stored first, outside a transaction. Then one transaction reads the results again, publishes (locks) the term and queues the messages. If a mark, name or language changed in between, the answer is 409 and nothing is sent.
- **Not published yet:** `confirm_lock: true` is required, and every child in the section needs a mark or ABS in every subject.
- **No repeats.** The key is session, term, published version and child. A second tap answers `duplicates`. After unpublish and a correction the version is higher, so the corrected result is a new message.
- **Unpublishing** cancels messages that have not left yet (`RESULT_WITHDRAWN`), and a failed message of the old version cannot be retried.
- **Without a list of children**, parents without consent or a valid number appear in the batch as `skipped` with the reason. Sending again after they agree sends to them only.
- **Term 3** messages carry the three-term outcome and percentage, the same as the last line of the report card.
- **Language:** the family's preferred language, else the school's.
- **PDF gone** (deleted after 7 days, `MEDIA_ERROR`): send again to that child; a new PDF is made.
