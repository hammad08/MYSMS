# Deploying the School Management API (owner guide)

Written for a school owner who is not a developer. Follow the parts in order. Anything marked **UNVERIFIED** was written from general knowledge or from code that is not finished yet, and must be checked before you rely on it. Supabase and Meta change their screens often: where this guide names a screen, **check the current Supabase dashboard** for the exact wording.

Only want to try the app on a few phones first? See [a test server on Render's free plan](render.md), which needs no commands.

You will need a computer with a terminal, `psql` and `pg_dump` (PostgreSQL client tools, version 15 or newer), Docker, and a small server (see part 9).

## 1. Create the Supabase project

1. Sign up at supabase.com and create a new project. Choose the region nearest the school. Write the **database password** down in a password manager. You cannot read it again later.
2. The project gives you three things you use: a **Postgres database**, **Auth** (staff logins) and **Storage** (files).
3. Storage: create a **private** bucket for generated PDFs (result cards, diary pages). Never make it public. Name it `school-pdfs`, or set `SUPABASE_PDF_BUCKET` to the name you chose. The API deletes files after 7 days by itself. **UNVERIFIED:** the storage code has only been tested against a stand-in, not a real Supabase project.
4. Find the keys in the dashboard (look under the project's API / Settings area; **check the current Supabase dashboard**). Copy these:

| Value | Goes into | Secret? |
|---|---|---|
| Project URL | `SUPABASE_URL` | No |
| Publishable key (`sb_publishable_...`; older projects: anon key) | `SUPABASE_ANON_KEY` | Not secret, but do not publish it |
| Secret key (`sb_secret_...`; older projects: service_role key) | `SUPABASE_SERVICE_KEY` | **YES, very secret.** It can create and disable any staff account. Server only. Never put it in the Android app, chat, email or git. |
| JWT secret (older projects) and/or JWKS URL (projects with asymmetric signing keys) | `SUPABASE_JWT_SECRET` / `SUPABASE_JWKS_URL` | The JWT secret is **secret**. The JWKS URL is public. |
| Database password | inside `DATABASE_URL` | **YES** |

The API needs at least one of `SUPABASE_JWT_SECRET` or `SUPABASE_JWKS_URL` (see `backend/src/common/config/config.ts`). Which one your project uses depends on its signing-key setting in the dashboard. Leave the other one empty.

Supabase is replacing the anon and service_role keys: it says the old ones stop working in early 2027 ([Supabase's notice](https://supabase.com/docs/guides/getting-started/migrating-to-new-api-keys)). **Use the new publishable and secret keys from the start.** The API accepts both kinds.

## 2. Run the SQL migrations

The database layout lives in `backend/db/migrations/` as numbered files (`0000_init.sql`, `0001_platform_tenancy.sql`, `0002_academic_structure.sql`, and more as tasks land). There is no Prisma Migrate and **no table that remembers which files ran**, so you must keep your own note and **never run a file twice** (`0000` has plain `CREATE FUNCTION` and will fail on a second run). Never edit a file that has already been applied.

Get the **direct** (or session-mode) connection string for the `postgres` user from the dashboard. It is the owner's link, used only for setup and backups. Then:

```bash
export ADMIN_DB_URL='postgresql://postgres:YOUR_DB_PASSWORD@db.YOUR-REF.supabase.co:5432/postgres'   # check the exact host in the dashboard
cd backend/db/migrations
for f in $(ls *.sql | sort); do
  echo "applying $f"
  psql "$ADMIN_DB_URL" -v ON_ERROR_STOP=1 -f "$f" || { echo "FAILED at $f"; break; }
done
```

`-v ON_ERROR_STOP=1` makes psql stop at the first error. If a file fails halfway, send the error to the developer; do not re-run it blindly. Later, to add only new files, loop over just those names. Always run them as `postgres`: some files change existing rows, and another user would silently change none of them (`0016`, for example, carries over which teachers may send). The same logic is used for the local dev database by `infra/postgres-init/00-migrate.sh`.

## 3. The app_api database role (important)

`0000_init.sql` creates a role named `app_api` (`LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE`), grants it `USAGE` on schema `public`, and `EXECUTE` on `app_school_id()` and `app_role()`. Each later migration grants `app_api` only the table rights it needs (for example `0001` gives `SELECT, INSERT, UPDATE` on `schools`; `0002` gives `audit_logs` only `SELECT, INSERT`). The migrations deliberately **do not set a password**: secrets never go in SQL files.

Set the password once, after the migrations:

```bash
openssl rand -base64 24            # generate a password, copy it
psql "$ADMIN_DB_URL" -v ON_ERROR_STOP=1 -v pw='PASTE_PASSWORD_HERE' <<'SQL'
ALTER ROLE app_api WITH LOGIN PASSWORD :'pw';
SQL
```

(Avoid `/ @ : ? #` in the password or URL-encode them, because it goes inside `DATABASE_URL`.) The migrations were run in full as a user with the same rights as Supabase's `postgres`, which is not a true superuser. Still confirm it on your project: `SELECT rolname, rolsuper, rolbypassrls FROM pg_roles WHERE rolname='app_api';` (both must be `f`).

**Why the API must connect as `app_api` and never as `postgres`:** every school's data sits in the same tables, separated only by row level security (RLS). `postgres` (and the Supabase service role) bypass RLS, so one bug would expose every school's students to every other school. As `app_api`, the database itself refuses cross-school reads and writes, and with no school set it returns no rows. For the same reason the check in `config.ts` refuses to start if the test-only `DB_SET_ROLE` is set in production.

## 4. How school_id and role reach the token

Staff log in through Supabase Auth. The API reads two values from the signed token, under `app_metadata`: `role` (`super_admin`, `admin`, `teacher` or `gate`) and `school_id` (a UUID, required for every role except `super_admin`). See `backend/src/auth/jwt-verifier.service.ts`. `app_metadata` can only be changed with the **service key**, never by the user, so staff cannot give themselves another school. The API sets these values when it creates a staff account (it calls the Supabase admin API using `SUPABASE_SERVICE_KEY`). A token without them is rejected. If you add a user by hand in the dashboard, you must set `app_metadata` yourself, which is easy to get wrong; prefer the script in part 8. Per request, the API then runs `set_config('app.school_id', ...)` and `set_config('app.role', ...)` inside a transaction (`backend/src/tenancy/tx-runner.ts`) and the RLS policies use them.

**Three settings in the Supabase dashboard** (check the current names there):

1. **Sign-ups off.** Only the API creates accounts. A stranger who signs up gets a token without a role, which the API refuses, but there is no reason to allow it.
2. **Data API off** (or at least the `public` schema not exposed). The app never talks to the database directly. Row level security already refuses such requests; this closes the door in front of it.
3. **Raise the sign-in limit.** Supabase counts sign-ins and token refreshes per internet address: by default 150 in 5 minutes, at most 30 at once, wrong passwords included. It sees only the API's address, so **all schools share this one limit**, and every phone refreshes about once an hour. Raise "token refreshes" under Auth, Rate Limits before several schools use the system. The API has its own limits per visitor in front of it (`THROTTLE_LOGIN_*`, `THROTTLE_REFRESH_*`).

**Shutting someone out.** An admin switches a teacher off in the app: the server refuses them at once, also on a phone where they are still signed in. There is no screen yet for an admin who leaves or a gate phone that is lost: ban that user in the Supabase dashboard (Authentication, Users). A sign-in that is already open can then still be used until its token runs out, normally within an hour. To stop it at once, also set `is_active = false` on that person's row in `staff_profiles`. The platform owner has no such row: after a ban, their open sign-in works until the token runs out. A gate phone can only record scans of valid cards; it cannot read marks, phone numbers or lists.

## 5. Environment variables

Copy `backend/.env.example` to `infra/.env` and fill it in. **Never commit the real file.** The API refuses to start if a variable is missing or malformed and names the variable (never the value).

| Variable | Meaning | Secret? |
|---|---|---|
| `NODE_ENV` | `production` on the server | No |
| `PORT` | Port inside the container, 3000 | No |
| `APP_VERSION`, `LOG_LEVEL` | Label shown by health; log detail (`error` ... `verbose`) | No |
| `DATABASE_URL` | Postgres link **as `app_api`**, never `postgres` (part 3, part 10) | **Yes** |
| `DATABASE_POOL_MAX` | Max connections the API opens (default 10). Keep below your Supabase plan's limit | No |
| `DB_TX_TIMEOUT_MS` | Per-request transaction time limit, default 15000 | No |
| `APP_API_PASSWORD`, `POSTGRES_PASSWORD` | Local development database only (`docker compose --profile dev`). Not used in production | Yes |
| `SUPABASE_URL` | Project URL | No |
| `SUPABASE_ANON_KEY` | Public key, used for login and refresh | Low |
| `SUPABASE_SERVICE_KEY` | Admin key | **Yes** |
| `SUPABASE_JWT_SECRET` / `SUPABASE_JWKS_URL` | How tokens are verified; at least one | Secret / No |
| `SUPABASE_JWT_AUD` | Default `authenticated` | No |
| `SUPABASE_JWT_ISSUER` | Leave empty unless you use a custom auth domain | No |
| `JWT_CLOCK_TOLERANCE_S` | Allowed clock drift, default 5 | No |
| `FIELD_ENC_KEY` | Key that encrypts CNIC numbers and WhatsApp secrets stored in the database. Format `id:base64` of 32 random bytes | **Yes** |
| `FIELD_ENC_KEY_PREVIOUS` | Old key(s) kept during rotation (part 12) | **Yes** |
| `FIELD_HASH_KEY` | Keyed hash used to link siblings by CNIC. 32+ random bytes base64. **Changing it breaks existing sibling links** | **Yes** |
| `CORS_ORIGINS` | Browser origins allowed, comma separated, no `*`. The Android app needs none: leave empty | No |
| `TRUST_PROXY` | Set `1` behind Caddy so rate limits see the real visitor address. Keep `false` if the API is exposed directly | No |
| `SHUTDOWN_GRACE_MS` | Time allowed to finish requests on stop, default 10000 | No |
| `THROTTLE_*` (`DEFAULT_LIMIT` per person, `ADDRESS_LIMIT` for everyone behind one internet connection, `DEFAULT_TTL_S`, `LOGIN_IP_LIMIT`, `LOGIN_ACCOUNT_LIMIT`, `REFRESH_IP_LIMIT`, `REFRESH_ACCOUNT_LIMIT`, `WEBHOOK_LIMIT`) | Rate limits, defaults are sensible | No |

Generate the encryption keys (run once, store the output in a password manager as well as in `infra/.env`; losing `FIELD_ENC_KEY` means encrypted values cannot be read again):

```bash
echo "k1:$(openssl rand -base64 32)"     # FIELD_ENC_KEY
openssl rand -base64 32                  # FIELD_HASH_KEY
```

WhatsApp credentials (Meta access token, phone number ID, app secret, webhook verify token) are **not** environment variables. The platform owner enters them with a script (part 8), and they are stored encrypted with `FIELD_ENC_KEY`. For the Meta-side steps see `docs/meta/pilot-checklist.md`.

## 6. Build and run with Docker

From the repository root:

```bash
cd infra
cp ../backend/.env.example .env     # then edit .env
docker compose up -d --build api
docker compose ps                   # api should become "healthy"
docker compose logs api             # read errors here
curl http://127.0.0.1:3000/health
```

`backend/Dockerfile` builds in two stages (Node 22 alpine), runs as the non-root `node` user and starts `node dist/main.js`. In `infra/docker-compose.yml` the API publishes port 3000 on **127.0.0.1 only**, so it is not reachable from the internet until you add the TLS proxy. The `postgres` service is `--profile dev` only; do not start it in production. To update: pull the new code, then apply any new migration files (part 2), then `docker compose up -d --build api`. Do this outside school hours.

## 7. HTTPS with Caddy

WhatsApp webhooks and the Android app need a public HTTPS address.

1. Point a domain name (for example `api.yourschool.org`) at the server's public IP using your domain registrar's DNS settings.
2. Open ports 80 and 443 on the server firewall. Do not open 3000.
3. Install Caddy on the server (see caddyserver.com for your operating system), then copy `infra/Caddyfile.example` to `/etc/caddy/Caddyfile` and replace `api.example-school.org` with your domain.
4. `sudo systemctl reload caddy` (or restart it). Caddy gets and renews the Let's Encrypt certificate itself.
5. Set `TRUST_PROXY=1` in `infra/.env` and restart the API.
6. Test: `curl https://api.yourschool.org/health`. The webhook address you give Meta is `https://api.yourschool.org/api/v1/webhooks/whatsapp`.

## 8. Create the first school

Run the script on a computer that has the repository and Node 22 (the server's Docker image does not contain it). It needs the same variables as the API (part 5), in the terminal's environment. It creates the school, its settings, its first admin with the right `app_metadata` (part 4) and, if you ask for it, the account of the gate phone. Passwords are read only from the environment, so they stay out of the command history; use at least 10 characters.

```bash
cd backend
npm ci && npm run prisma:generate:v2
set -a; . ../infra/.env; set +a
read -rs FIRST_ADMIN_PASSWORD && export FIRST_ADMIN_PASSWORD      # type it, then press Enter
read -rs GATE_PASSWORD && export GATE_PASSWORD                    # only with --gate-email
npm run create-school -- --name "My School" --language en --admin-name "Full Name" --admin-email admin@yourschool.org --gate-email gate@yourschool.org
```

`npm run create-school -- --help` lists all options. **UNVERIFIED:** tested against a stand-in for Supabase, not a real project.

### The platform owner and the WhatsApp details

One account stands above all schools: the platform owner. It signs in to the app to add schools and make logins for their admins, and it holds the WhatsApp connection. It sees no students. Create it once, in the same terminal, with a password of at least 12 characters:

```bash
read -rs OWNER_PASSWORD && export OWNER_PASSWORD
npm run platform-owner -- create --email you@example.org --name "Your Name"
```

When Meta has given you the details (`docs/meta/pilot-checklist.md`), and the API runs at its https address, enter them. Leave out what you do not have yet and run it again later; what is stored stays.

```bash
read -r  WA_PHONE_NUMBER_ID && export WA_PHONE_NUMBER_ID
read -r  WA_BUSINESS_ACCOUNT_ID && export WA_BUSINESS_ACCOUNT_ID
read -rs WA_ACCESS_TOKEN && export WA_ACCESS_TOKEN
read -rs WA_APP_SECRET && export WA_APP_SECRET
read -rs WA_VERIFY_TOKEN && export WA_VERIFY_TOKEN                # a word you make up; type the same one at Meta
npm run platform-owner -- whatsapp --email you@example.org --api https://api.yourschool.org
```

It says which details are stored and which are missing, then asks Meta which message templates are approved and lists them. Run it again without the `WA_` variables whenever you want to refresh that list. Close the terminal afterwards, so the passwords are gone from it.

## 9. Where to host

| Option | Cost | Honest caveats |
|---|---|---|
| Supabase free tier | Free | Projects **pause after a period of inactivity** (check current limit); a paused database means a dead school system until someone un-pauses it. Storage cap is about **1 GB**. Limited backups. Fine for a trial only. |
| Free app hosts (Render/Fly/Railway style free tiers; check current terms) | Free | They **sleep when idle**. A sleeping API wakes slowly, so **WhatsApp webhooks (delivery statuses and STOP replies) can time out or be lost**, and scheduled retries may not run. Not suitable for real use. |
| Small VPS (about 1 to 2 GB RAM, any reputable provider) running Docker + Caddy | Low monthly | Always on. You are responsible for updates and the firewall. |
| Supabase Pro plan (check current price) | Low monthly | No pausing, daily backups, more storage. |

**Recommended minimum for a real school:** Supabase **Pro** (or equivalent paid, non-pausing database with backups) **plus** one always-on small VPS running the API and Caddy. Prices and limits change: check each provider's pricing page.

**Keep the server and the Supabase project in the same region.** Every request makes several trips to the database, some of them only to check the person's account. Far apart, this is felt most while a teacher enters marks, which are saved one by one.

## 10. Connection pooling

Supabase offers direct connections and a pooler (Supavisor). In `.env.example` the Supabase pooler user is written `app_api.<project-ref>`. Use the pooler address from the dashboard for `DATABASE_URL`, with that user name and the `app_api` password.

Code check (`backend/src/tenancy/tx-runner.ts`): each request runs in one interactive transaction, and the school and role are applied with `set_config(..., true)` (the `true` means "this transaction only"). Because the setting dies at commit, it **works with transaction-mode pooling** and cannot leak to the next user of a pooled connection. The code uses `pg` through `@prisma/adapter-pg` with an in-process pool of `DATABASE_POOL_MAX`. **UNVERIFIED:** not tested against the real Supabase pooler (no network calls were allowed). Test login and a student list on staging first. If you see odd "prepared statement" errors, use session mode or the direct connection instead. Keep `DATABASE_POOL_MAX` small (5 to 10) on small plans.

## 11. Backups and restore test

Supabase backups depend on your plan (free: limited or none; paid: daily, and point-in-time as an option; **check the current Supabase dashboard**). Do not rely on them alone. Make your own copy at least daily:

```bash
pg_dump "$ADMIN_DB_URL" --schema=public --format=custom --no-owner --file="sms-$(date +%F).dump"
```

Use `pg_dump` of the same main version as the database, or newer. Store the dump somewhere other than the server (encrypted cloud drive, another machine). It holds students' names, marks and parents' numbers in plain text, so treat it as confidential; only the CNIC values and the WhatsApp secrets in it are encrypted. Keep `FIELD_ENC_KEY` backed up separately, because those fields are useless without it. The command covers the school data only, **not** the Auth users and Storage files (the dashboard handles those; **UNVERIFIED** how to export Auth users). PDFs can be made again; lost Auth users mean new accounts for all staff.

**Restore test (do this before go-live and every quarter)** on a PostgreSQL of your own, never on production. The first command makes the user names the dump refers to; without them the data comes back but the API is refused access to it. Skip it the next time on the same machine, and in a Supabase project skip all but `app_api`, because it has the others already.

```bash
psql -d postgres -c "CREATE ROLE anon" -c "CREATE ROLE authenticated" -c "CREATE ROLE service_role" -c "CREATE ROLE app_api LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE"
createdb restore_test
pg_restore --no-owner --clean --if-exists -d restore_test sms-YYYY-MM-DD.dump      # must end without an error
psql restore_test -c "select count(*) from schools" -c "select count(*) from students"
psql restore_test -c "select count(*) from information_schema.role_table_grants where grantee='app_api'"   # must not be 0
```
Confirm the counts look right, then delete the test database (`dropdb restore_test`). A backup you have never restored is not a backup. After restoring into a fresh Supabase project, do the part 3 password step again and check that the API can log in.

## 12. Rotating the field encryption key

1. Generate a new key with a new id: `echo "k2:$(openssl rand -base64 32)"`.
2. Put the new key in `FIELD_ENC_KEY` and move the old line (`k1:...`) into `FIELD_ENC_KEY_PREVIOUS` (comma separated if several). Restart the API. New writes use `k2`; old values still decrypt with `k1`.
3. **UNVERIFIED:** `.env.example` says to keep the old key until every value is re-encrypted, but no re-encryption command or script exists in the repo yet. Ask the developer for it before removing the old key. Removing it early makes old values unreadable.
4. Do **not** rotate `FIELD_HASH_KEY` casually: it breaks sibling links.
5. If the service key or database password leaks, rotate it in Supabase and update `infra/.env`, then restart.

## 13. Go-live checklist

- [ ] Paid, non-pausing database plan; backups on; one restore test done (part 11)
- [ ] All migrations applied in order; `app_api` has a password; `rolsuper` and `rolbypassrls` are false
- [ ] `DATABASE_URL` uses `app_api`, not `postgres`
- [ ] `infra/.env` complete, not in git; secrets also stored in a password manager
- [ ] `FIELD_ENC_KEY` and `FIELD_HASH_KEY` backed up separately
- [ ] Domain, HTTPS via Caddy, `TRUST_PROXY=1`; port 3000 closed to the internet
- [ ] `curl https://YOUR-DOMAIN/health` answers
- [ ] First school and admin created (part 8); admin can log in from the app
- [ ] Supabase: sign-ups off, Data API off, sign-in limit raised (part 4)
- [ ] PDF storage bucket private and named as in `SUPABASE_PDF_BUCKET`
- [ ] Platform owner created and WhatsApp details stored (part 8)
- [ ] WhatsApp: Meta business verified, templates approved, webhook verified, a test message received (`docs/meta/pilot-checklist.md`)
- [ ] Test with a second dummy school: its admin sees none of the first school's students
- [ ] Daily `pg_dump` scheduled and copied off the server
- [ ] Someone other than the developer knows where the keys and passwords are

## 14. Troubleshooting

| Symptom | Likely cause | What to do |
|---|---|---|
| API exits at start, log names a variable | Missing or malformed variable | Fix that variable in `infra/.env`; the log never prints values |
| API says it needs a JWT secret or JWKS | Neither `SUPABASE_JWT_SECRET` nor `SUPABASE_JWKS_URL` set | Set one (part 1) |
| Login works but every call returns 401 | Token has no `app_metadata.role` or `school_id` | Create staff through the API/script, not by hand; check part 4 |
| Lists are empty for a school that has data | Wrong `school_id` in the token, or connected as a role without the tenant settings | Check the token's `app_metadata`; confirm `DATABASE_URL` user is `app_api` |
| Student list shows other schools' data | Connected as `postgres` (bypasses RLS) | Stop. Switch `DATABASE_URL` to `app_api` immediately and tell the developer |
| `permission denied for table ...` | A migration's grants were not applied | Re-check which migration files ran (part 2) |
| Every call to Supabase is refused after it worked before | An old anon or service_role key that Supabase has switched off | Use the publishable and secret keys (part 1) |
| `password authentication failed` | Wrong `app_api` password, or pooler user not `app_api.<ref>` | Redo part 3; check pooler user name |
| Prepared-statement errors, or timeouts | Pooler mode mismatch or too many connections | Try session mode/direct; lower `DATABASE_POOL_MAX` (part 10) |
| Too many requests (429) | Rate limit, or `TRUST_PROXY` not set so everyone looks like one visitor | Set `TRUST_PROXY=1` behind Caddy |
| Meta cannot verify the webhook | HTTPS not working, wrong verify token, or host asleep | Test `/health` over HTTPS; enter the token again (part 8), host (part 9) |
| Messages show sent but no delivery updates | Webhook not reaching the API or host asleep | Check Caddy, firewall, host plan |
| App cannot connect | Wrong domain, certificate not issued, port 443 closed | Check DNS and firewall; `sudo journalctl -u caddy` |
| Whole system stopped on free Supabase | Project paused | Un-pause in dashboard; move to a paid plan |
| Migration fails with "already exists" | File was run twice | Do not re-run; ask the developer which files ran |

## What was tried, and what was not

Followed step by step on 23 December 2026, on a real PostgreSQL 16 with a user that has the rights of Supabase's `postgres`, and a stand-in for Supabase sign-in: all migrations (part 2), the `app_api` password and rights (part 3), a filled-in `.env` in production mode (part 5), the same build steps as the Dockerfile without Docker (part 6), the first school, the platform owner and storing WhatsApp details (part 8), sign-in as that admin, a class, two students and their printed cards, Meta's webhook check with the stored verify token, and a backup restored into another database (part 11).

**Not tried:** a real Supabase project (keys, screens, pooler, storage, sign-in limits), `docker compose` itself, Caddy on a real server, and Meta. There is no tool yet to re-encrypt old values after a key change (part 12).
