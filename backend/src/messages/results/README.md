# Sending results

`POST /messages/results/preview` shows every child of a section with what stops a send. `POST /messages/results/send` queues one message and one PDF per child, for siblings too. For admins, and for teachers with `can_send_results` in their own sections; such a teacher also reads the status of these messages and retries them. Unlocking (`/exams/unpublish`) is for admins only.

- **All or nothing.** The PDFs are drawn and stored first, outside a transaction. Then one transaction reads the results again, publishes (locks) the term and queues the messages. If a mark, name or language changed in between, the answer is 409 and nothing is sent.
- **Not published yet:** `confirm_lock: true` is required, and every child in the section needs a mark or ABS in every subject.
- **No repeats.** Each message key holds a hash of what the parent is told: names, marks, totals and outcome, not the class, position, language or subject names. One that failed shows as `send_failed`: retry that message. A child whose last message said the same is counted in `duplicates`, whichever version or section it came from, and shows as `already_sent` in the preview. So after correcting one child, only that child is sent again. Marks corrected and then corrected back do go out again.
- **Unpublishing** cancels messages that have not reached the parent, failed ones too (`RESULT_WITHDRAWN`). One that is on its way at that moment ends as sent, or cancelled if WhatsApp refuses it. A failed message is retried only while its result is still the published one and no newer one was sent.
- **Term 3 adds up all three terms**, so publishing or sending it needs every mark of Terms 1 and 2 and locks them too. Terms 1 and 2 can be unpublished only after Term 3.
- **One at a time.** Sending, publishing, unpublishing and saving marks of one section wait for each other.
- **Without a list of children**, parents without consent or a valid number appear in the batch as `skipped` with the reason. Sending again after they agree sends to them only.
- **Term 3** messages carry the three-term outcome and percentage, the same as the last line of the report card.
- **Language:** the family's preferred language, else the school's.
- **PDF gone** (deleted after 7 days, `MEDIA_ERROR`): send again to that child; a new PDF is made.
