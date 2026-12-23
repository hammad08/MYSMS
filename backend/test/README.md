# Tests outside `src`

- `db/`: migrations, constraints and row-level security on a real Postgres (PGlite). `npm run test:db`.
- `e2e/`: one school from its first day to the results reaching parents, only through the HTTP API, with a stand-in for Meta. Part of `npm test`.
- `security/isolation.spec.ts`: every route, called by the wrong person (another school's admin, another section's teacher, the gate phone, the platform owner, nobody). A new route fails until it is added to `CASES` there. It also compares every answer with `openapi/openapi.yaml`, because the Android client is generated from that file.
- `fake-meta/`: the stand-in for Meta's API.
