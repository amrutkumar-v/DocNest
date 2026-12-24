# Running DocNest

Deployment, backup, rollback and recovery. Commands assume the
[Supabase CLI](https://supabase.com/docs/guides/local-development/cli/getting-started) and a
project linked with `supabase link --project-ref <ref>`.

## What runs where

| Part | Where | Notes |
| --- | --- | --- |
| Web app | Vercel | Static files; `vercel.json` holds rewrites, caching and security headers |
| Accounts, database, files | Supabase | All access rules live here, not in the web app |
| Reminder generation | `pg_cron`, every 15 minutes | `private.generate_notifications()`; no secrets needed |
| Reminder email | Edge Function `expiry-reminders` + Resend | Optional; needs secrets |
| Shared links | Edge Function `share` | Needed for sharing |
| Assistant API | Edge Function `jarvis-api` | Needed only for assistants |
| Account deletion | Edge Function `delete-account` | Removes files before the account |

## The live installation

As of 23 December 2026:

| | |
| --- | --- |
| Address | <https://docnest-three.vercel.app> |
| Web app | Vercel project `docnest`, built from `upgrade/docnest-v1` |
| Backend | Supabase project `jnfmlnbnwygfsnljvuew`, all migrations and all four functions |
| Sign-in | Email and password, address confirmed by email. Google is switched off. **No own SMTP yet**, so only members of the Supabase organisation receive the emails |
| Reminders | In the app. Email waits for the secrets described below |

The Vercel project is **not connected to the GitHub repository**, so a push builds nothing; that is
why branches had no preview. Connect it under *Vercel → docnest → Settings → Git*, and set the
production branch deliberately: the default branch still holds the old app until the upgrade branch
is merged. Until then, start builds by hand from the *Deployments* page.

## Deploying

Database first, then functions, then the web app. The migrations only add, so the previous web app
keeps working in between.

1. **Migrations:** `supabase db push`, or run the files in `supabase/migrations/` in order.
2. **Functions:** `supabase functions deploy share jarvis-api delete-account expiry-reminders`.
   `supabase/config.toml` turns off the gateway's JWT check for them because each does its own:
   share token, assistant token, user session or cron secret.
3. **Security header:** `connect-src` in `vercel.json` names the Supabase project. Change it when the
   web app points at another project, or the browser blocks every request.
4. **Web app:** environment variables `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` for
   Production and Preview, then deploy.

### Auth settings (dashboard)

- **URL Configuration:** *Site URL* is the production address; add `https://<domain>/**` to
  *Redirect URLs*, or confirmation and password links will not return to the app. Name exact hosts:
  anybody can register a `vercel.app` name that fits a wildcard. To change only this from the command
  line, put just `site_url` and `additional_redirect_urls` in a separate `config.toml`, look at
  `supabase config diff`, then `supabase config push`. Never push `supabase/config.toml` itself: it
  holds the local addresses and relaxed rate limits.
- **Providers → Email:** on, with confirmation. Minimum length 10, letters and digits (set on the live project
  on 23 December 2026).
- **Providers → Google:** optional; needs a Google OAuth client. The sign-in page shows only the
  methods that are switched on.
- **Multi-Factor → TOTP:** enroll and verify enabled.
- **Attack protection → leaked passwords:** turn on where the plan offers it.
- **SMTP:** set your own before inviting anyone. The built-in mail service delivers **only to members
  of the Supabase organisation**, and only a few messages an hour, so nobody else can confirm an
  address or reset a password. Do not switch confirmation off instead: anyone could then register
  with somebody else's address.

### Reminder email (optional)

```bash
supabase secrets set REMINDERS_CRON_SECRET="$(openssl rand -hex 32)" RESEND_API_KEY=… \
  REMINDER_FROM_EMAIL="DocNest <reminders@yourdomain.com>" APP_URL=https://<domain>
```

Then edit the two placeholders in `supabase/setup/schedule_reminder_emails.sql` and run it once.
Until then, reminders appear in the app and queued emails wait.

## Backup

Two kinds exist, and neither replaces the other.

- **Each user**, in the app: *Settings → Storage and data → Download backup*. One ZIP with every
  file, older versions included, and `docnest.json`. It is **not encrypted**.
- **The operator:** the database and the files are separate things.

```bash
supabase db dump --linked --data-only --use-copy -s auth,public,private -f data.sql
supabase storage cp -r --experimental --linked ss:///documents/ files
```

The structure is in `supabase/migrations/`, so only data is dumped. Use relative paths; on Windows
the storage command takes `C:\…` for a remote address.

A database backup, including Supabase's own daily ones on paid plans, does **not** contain the
files. Copy both, close together, to encrypted storage. The free plan has no automatic backups.

## Restore

**One document:** the recycle bin keeps documents until their owner empties it. An overwritten file
is under *Versions*.

**One account:** *Settings → Choose backup* adds documents, folders and active reminders to any
account. Documents already present are left alone. The current version of each document is restored;
older versions stay in the ZIP under `versions/`.

**The whole project:** into a *new, empty* project, never over a running one.

1. Apply `supabase/migrations/`.
2. Load the data with triggers off, so nothing is logged or changed on the way in:

   ```bash
   (echo "set session_replication_role = replica;"; cat data.sql) |
     psql "$DATABASE_URL" --single-transaction --set ON_ERROR_STOP=1
   ```

3. Put the files back under the same paths, one account folder at a time:

   ```bash
   for account in files/*/; do
     supabase storage cp -r --experimental --linked "files/$(basename "$account")" ss:///documents/
   done
   ```
4. Deploy the functions, set secrets, point the web app at the new project.
5. Compare counts of `public.documents` and `storage.objects`, and open a few files.

These steps were rehearsed against the local backend: accounts, passwords, documents and files came
back and worked. Rehearse them with your own project before relying on them.

## Rollback

| Problem | Do |
| --- | --- |
| New web version is faulty | Vercel → Deployments → previous one → *Instant Rollback*. The database stays as it is. Do not go back to a build from before 23 December 2026: it offers only Google sign-in, which is off |
| A function is faulty | Check out the last good commit and deploy that function again |
| Reminders misbehave | `select cron.unschedule('docnest-generate-notifications');` and the same for `docnest-expiry-reminders` |
| Assistant access must stop | `update public.api_tokens set revoked_at = now() where revoked_at is null;` |
| All shared links must stop | `update public.document_shares set revoked_at = now() where revoked_at is null;` |

Undo the last change of the auth addresses only if the site moves: before 23 December 2026 the *Site
URL* was `http://localhost:3000`, and links in emails led nowhere.

Do not undo the phase 7 and 8 migrations by dropping tables: versions, folders and reminders would
be lost. The old web app works with the new schema, so rolling back the web app is enough. It does
not know the recycle bin, though, and would list documents that are in it.

## Something looks wrong

- **Reminders missing:** `select * from cron.job_run_details order by start_time desc limit 10;`
- **Email missing:** `select status, count(*), max(last_error) from private.email_deliveries group by 1;`,
  then `select status_code, content from net._http_response order by created desc limit 10;` and the
  function's logs. Failed messages are retried with growing pauses.
- **Someone may have got in:** *Settings → End all sessions*, change the password, revoke assistant
  tokens and links, then read *Activity*.
- **A lost authenticator:** there are no recovery codes. After checking the person's identity by
  other means, remove the factor in *Supabase → Authentication → Users*. Suggest a second device.
- **A leaked `service_role` key:** rotate it in the Supabase dashboard at once. It is never in the
  web app or this repository.

## Checks before a release

```bash
npm run typecheck && npm run lint && npm test
npm run db:start && npm run db:env      # local Supabase in Docker
npm run test:integration
npm run test:e2e                        # production build in Chrome, live headers
```
