# Student cards

The text in a student's QR code is `SMS2.<payload>.<signature>`. Both parts are base64url without `=`.

| Part | Bytes | Content |
|---|---|---|
| payload | 1 | `0x02`, the format |
| | 16 | school id (UUID bytes) |
| | 16 | student id (UUID bytes) |
| | 4 | card version, unsigned, big-endian |
| signature | 64 | Ed25519 over the ASCII text `SMS2.<payload>` |

- Each school has its own key pair, made on first use (`school_qr_keys`). The private key is encrypted with `FIELD_ENC_KEY` and never leaves the API. Losing that key means printing every card again.
- `GET /qr/public-key` gives the raw 32-byte public key in base64. A phone checks cards with it offline: right prefix, own school id, valid signature.
- A phone cannot know offline that a card was replaced. It should send the card's text as `token` in `/attendance/sync`; the server then answers `old_version`.
- `POST /students/{id}/qr/regenerate` raises `students.qr_version`. Every earlier card of that student stops working at once.
- `POST /students/reserve` signs cards for students who do not exist yet, so that a phone can print them without internet. The private key never leaves the API. `GET /sections/{id}/students` gives an admin each student's card and the next one, for replacing a lost card offline; a card with the next version is refused until the replacement has arrived.
- `POST /students/{id}/qr/regenerate` with a `version` can be repeated safely. 409 when somebody else has replaced the card since.
- The gate account cannot call `/qr/public-key`. Offline it can only read the ids from the card; the server checks every card it sends.
- The card carries no name, phone number or CNIC.
