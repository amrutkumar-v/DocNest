# DocNest

**Your documents, organized.** A private document vault that stores your important
documents, keeps them sorted and searchable, and emails you before they expire.

## Features

- Google sign-in (Supabase Auth)
- Upload PDFs and images (PNG, JPG, WEBP, up to 10 MB) into a private bucket
- Preview, open, download and delete; edit expiry dates
- Search by title, file name or category; filter by category, file type and expiry status;
  sort by newest, oldest, expiring soonest or name
- Dashboard with "needs attention" list (expiring within 30 days or expired)
- Email expiry reminders (default 30, 7 and 1 day before), configurable in Settings
- Light / dark / system theme; responsive from phone to desktop
- "Sign out all devices"

## Stack

React 19 · TypeScript · Vite 8 · Tailwind CSS v4 · React Router 7 · Supabase (Auth, Postgres,
Storage, Edge Functions, pg_cron) · Resend (email) · Vitest · oxlint

## Security model

- Every table has Row Level Security limited to `auth.uid() = user_id`; clients may only
  update `title`, `category` and `expires_at`.
- Storage bucket `documents` is private, limited to 10 MB and the allowed MIME types, and
  objects are only reachable under the owner's `<user_id>/…` folder.
- Files are only served through signed URLs that expire after 10 minutes.
- Database check constraints mirror client validation (title length, size, type, category,
  storage path ownership).
- `vercel.json` sets a strict CSP (no inline scripts), HSTS, `X-Frame-Options: DENY` and
  related headers.
- Only the public anon / publishable key is used in the browser.

## Local development

```bash
cp .env.example .env.local   # fill in your Supabase URL and anon key
npm install
npm run dev
```

| Script | Purpose |
| --- | --- |
| `npm run dev` | Vite dev server |
| `npm run build` | Type-check and production build |
| `npm run preview` | Serve the production build |
| `npm run typecheck` | `tsc` without emitting |
| `npm run lint` | oxlint |
| `npm test` | Vitest unit and integration tests |

## Deployment

### 1. Supabase

1. Apply the migrations in `supabase/migrations/` (in order) with `supabase db push` or the
   SQL editor.
2. **Auth → Providers → Google**: enable it with your Google OAuth client ID and secret.
3. **Auth → URL Configuration**: set *Site URL* to your production URL and add
   `https://<your-domain>/**` (and `http://localhost:5173/**` for dev) to *Redirect URLs*.

### 2. Expiry reminder emails

1. Create a [Resend](https://resend.com) account and verify a sending domain.
2. Set the function secrets and deploy:

   ```bash
   supabase secrets set REMINDERS_CRON_SECRET=<long-random-string> \
     RESEND_API_KEY=<resend-key> \
     REMINDER_FROM_EMAIL="DocNest <reminders@yourdomain.com>" \
     APP_URL=https://<your-domain>
   supabase functions deploy expiry-reminders --no-verify-jwt
   ```

3. Edit the placeholders in `supabase/setup/schedule_expiry_reminders.sql` and run it in the
   SQL editor. It schedules the function daily at 03:00 UTC.

Each reminder is recorded in `reminder_log`, so a document is never reminded twice for the
same threshold; changing its expiry date re-arms its reminders.

### 3. Vercel

1. Import the repository in Vercel (framework preset: Vite).
2. Add environment variables `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` for
   Production and Preview.
3. Deploy. `vercel.json` handles SPA rewrites, caching and security headers. If you use a
   Supabase custom domain, add it to the CSP in `vercel.json`.

## Project structure

```text
src/
├── components/   layout, auth, documents (dialogs, cards), ui primitives
├── context/      Auth, Theme and Toast providers
├── hooks/        useAuth, useDocuments, useTheme, useToast, usePageTitle
├── lib/          documents, notifications, supabase client, OAuth callback, utils
├── pages/        Dashboard, Documents, Categories, Settings, Login, NotFound
└── test/         test setup and Supabase mock
supabase/
├── migrations/   schema, RLS, storage policies, reminders
├── functions/    expiry-reminders Edge Function
└── setup/        cron schedule (needs project secrets)
```
