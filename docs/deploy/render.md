# A test server on Render's free plan

For trying the app on real phones: an online server with no commands to type. Written on 23 December 2026; Render and Supabase change their screens, so a button may be named a little differently.

**Not for the real school.** Render's free server sleeps after 15 minutes without use, and the next person waits about a minute ([Render](https://render.com/docs/free)). While it sleeps no WhatsApp messages go out and Meta's reports are lost. A free Supabase project pauses after about a week with almost no use. Use made-up students and parents. For the real school, follow [the main guide](README.md), part 9.

## 1. In Supabase

1. **Authentication**, sign-in settings: switch off that new users can sign up. The admin makes all accounts.
2. **Project Settings, Data API**: switch it off. The app does not use it.
3. Have these ready. They go straight into Render, never into a chat or email:

| What | Where in Supabase | Name in Render |
|---|---|---|
| Project URL, `https://….supabase.co` | Project Settings, Data API, or the **Connect** button at the top | `SUPABASE_URL` |
| Publishable key, `sb_publishable_…` | Project Settings, API Keys | `SUPABASE_ANON_KEY` |
| Secret key, `sb_secret_…` | Same page | `SUPABASE_SERVICE_KEY` |
| Session pooler link (the whole line may be pasted; only its host is used) | **Connect**, Session pooler | `SUPABASE_DB_HOST` |
| Database password, chosen when the project was made | Not shown again. Lost? Database settings, reset password | `SETUP_DB_PASSWORD` |

## 2. In Render

1. **New**, **Blueprint**. Connect GitHub if asked and allow the repository `MYSMS`.
2. Choose the repository and the branch `main`. Render finds `render.yaml`.
3. Fill in the five values above and these four:
   - `SETUP_SCHOOL_NAME`: the school's name, as shown in the app
   - `SETUP_ADMIN_NAME`, `SETUP_ADMIN_EMAIL`: you
   - `SETUP_ADMIN_PASSWORD`: a new password for the app, at least 10 characters
4. **Deploy Blueprint**. The first time takes several minutes. In the service's **Logs**, wait for `[setup] School "…" and its admin made. You can sign in to the app.`
5. The address is at the top of the service's page, like `https://school-sms-test.onrender.com`. With `/health` behind it, it must answer `"status":"ok"`.
6. **Environment**: delete `SETUP_DB_PASSWORD` and `SETUP_ADMIN_PASSWORD` and save. The server does not need them any more, and without them a break-in reaches less.

`APP_DB_PASSWORD`, `FIELD_ENC_KEY` and `FIELD_HASH_KEY` are made by Render. Do not change them, and copy the last two into your password manager: without them the stored CNIC numbers cannot be read again.

**If the log says `[setup] STOPPED`**, the line names the variable to correct under **Environment**. Nothing is made twice when it starts again.

## 3. The app

The address is built into the app: `./gradlew assembleDemo -PschoolApiUrl=https://YOUR-NAME.onrender.com/api/v1/`. The APK can be shared as a file or link; the phone asks to allow installing from there.

## The owner login, and more schools

The owner login is yours alone. It opens the same app, but shows only the list of schools: there you add a school and get the login for its admin. It sees no students, marks or messages.

1. In Render, open the service, **Environment**, and add:
   - `SETUP_OWNER_EMAIL`: an email that no other login uses, so not the one of a school's admin
   - `SETUP_OWNER_PASSWORD`: a new password, at least 12 characters
2. Save and deploy. The log says `Owner login made`.
3. Delete `SETUP_OWNER_PASSWORD` again. The database password is not needed for this.
4. Sign in to the app with it, tap **Add a school**, and send the login that is shown to the school's admin.

An admin who forgot their password gets a new one there too: open the school, **New password**. The app makes one, or you type your own. If you forget your own, delete your user in Supabase (**Authentication**, **Users**) and do the steps above again; the schools are not touched.

### Without the owner login

In Render, open the service, **Environment**, and set these five, as at the first start:

- `SETUP_DB_PASSWORD`: the Supabase database password again
- `SETUP_SCHOOL_NAME`: a name no school has yet
- `SETUP_ADMIN_NAME`, `SETUP_ADMIN_EMAIL`: the school's admin. The email must not be used for any other account
- `SETUP_ADMIN_PASSWORD`: a first password for them, at least 10 characters

Save and deploy. When the log says `School "…" and its admin made`, delete the two passwords again and give the admin the app, the email and the password. Schools that are there already are not changed.

## Later

- **A gate phone account:** add `SETUP_DB_PASSWORD` and `SETUP_ADMIN_PASSWORD` again with `SETUP_GATE_EMAIL` and `SETUP_GATE_PASSWORD` (10 characters or more). `SETUP_SCHOOL_NAME` must still be the school's name. Delete the passwords and `SETUP_GATE_EMAIL` afterwards. The admin's password in the app does not change.
- **A new version** is deployed by itself when it is merged and its checks are green. If it needs a newer database, the log asks for `SETUP_DB_PASSWORD` once more; until then Render keeps the old version running. The `version` that `/health` answers is the start of the commit that is running.
- **Visitor addresses.** `TRUST_PROXY=3` is not in Render's documentation. Checked on the online server on 23 December 2026: every internet connection has its own limit, and a made-up address in the request does not get around it.

## A database that was set up by hand

The setup keeps a list of the migration files that ran in the table `schema_migrations`. A database made with part 2 of the main guide has no such list, so the setup stops rather than guess. Leave `SETUP_DB_PASSWORD` out there and go on by hand.

## How it works, and what was tried

`backend/src/start-hosted.ts` runs before the API. It works out the missing variables, and while the owner's password is there it makes the private storage bucket, runs the new migration files, gives `app_api` its password and makes the first school. The API itself connects as `app_api`, over an encrypted connection whose certificate is checked against Supabase's root certificate (`backend/db/certs`, valid until April 2031, downloaded from Supabase).

Tried on 23 December 2026 with a real PostgreSQL 16 over TLS, an owner with the rights of Supabase's `postgres` and a stand-in for Supabase: an empty database to a sign-in as admin, starting again, adding a gate phone, starting without the setup passwords, and a wrong password. The server used about 180 MB of memory; Render's free plan has 512. The same day it went online on Render with a real Supabase project, and an admin signed in with the app on a phone.
