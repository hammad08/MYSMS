# Notices

Routes: `/notices`, see `openapi/ENDPOINTS.md`.

- **Who may do what.** Any teacher may write a draft. Sending needs an admin, or a teacher with `can_send_notices`, who can send only their own notices, to their own sections, to a class when they have all its sections, or to one of their students. The history of all sends is for admins.
- **Audience:** all parents, a class, a section or one student, always in the current session.
- **Two languages.** `translation` holds the same notice in the other language. Each parent gets the one they prefer; without a translation everyone gets the original.
- **Text or PDF.** Text goes on one line (WhatsApp allows no line breaks in a value). Above 650 characters in either language the notice is sent as a PDF; `as_pdf` asks for that on a short one.
- **Once per phone number.** The first child by name whose parent agreed carries the message; the others show as `same_family`. The key holds a keyed hash of the number, so the same notice never reaches a number twice, not even through another section or audience. Retrying a failed message after its number was corrected moves it to the new number's key, and is refused when that number already has the notice. A failed one shows as `send_failed`.
- **Preview, then send.** `confirm_recipient_count` must equal the preview's `will_send`, otherwise 409. A second tap is refused the same way.
- **After sending** a notice cannot be edited. It may be sent to another audience.
- **NA1 (after the pilot)** adds submit, approve and reject, and families by father's CNIC. The columns and statuses are ready.
