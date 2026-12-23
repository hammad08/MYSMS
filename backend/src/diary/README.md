# Daily diary

One diary per section and day, with a line per subject. Routes: `/diary`, see `openapi/ENDPOINTS.md`.

- **Versions.** Every edit that changes something adds a `diary_versions` row; old ones are never changed. `last_sent_version` tells the app whether parents have the latest text.
- **Subject teachers** replace only their own lines. Other subjects stay, whether the request repeats them or leaves them out. Whole-section teachers and admins replace everything.
- **Two people editing:** send `base_version`; the later save gets 409 instead of overwriting.
- **Deleting** works until parents have been sent the diary.
- **Sending** needs an admin, or a teacher with `can_send_diary` and an assignment in the section. One message per child, siblings too. The PDF names no child, so one file per language is shared by the section.
- **What was read is what goes out:** send `version`; when the diary has changed since, the answer is 409 and nothing is sent.
- **No repeats.** The key is diary, version and child. Edited and then edited back sends nothing to a parent whose last diary said the same. An edited diary can go out again; an older version still waiting is cancelled (`REPLACED`), and a failed one can no longer be retried.
- Nothing is ever sent by itself: saving a diary does not send it.
