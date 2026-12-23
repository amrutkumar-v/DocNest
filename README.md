# DocNest

**Your documents, organized.** A private vault for important documents: store them, find them by
what they say, share them safely, and hear about it before they expire.

## What it does

- **Documents:** drag and drop, bulk and resumable uploads, nested folders, tags, favourites,
  versions, duplicates detected, recycle bin, previews for PDF, images, Word and text
- **Search:** titles, notes and contents, with plain-language filters
- **Reading:** text recognition, suggested titles, tags, categories and expiry dates, key sentences,
  and answers quoted with page numbers, all computed on the user's device
- **Reminders:** expiry and custom, several lead times, recurring, time-zone aware, in the app and by
  email
- **Sharing:** links that expire, with passcode, view limit and immediate revocation
- **Account:** email or Google sign-in, two-step verification, session list, activity log, backup and
  restore, account deletion
- **Assistants:** a documented API with limited, revocable tokens
- Light and dark, phone to desktop, keyboard shortcuts, installable

Guides: [using DocNest](docs/USER_GUIDE.md) · [running it](docs/OPERATIONS.md) ·
[assistant API](docs/JARVIS_API.md)

## Stack

React 19 · TypeScript · Vite 8 · Tailwind CSS 4 · TanStack Query · Supabase (Auth, Postgres 17,
Storage, Edge Functions, pg_cron) · pdf.js · tesseract.js · Vercel. No paid AI service.

## Development

Needs Node 22.22.2 or newer (24.15+ on Node 24), and Docker for the local backend.

```bash
npm install
npm run db:start        # local Supabase, with all migrations
npm run db:env          # writes .env.test.local from it
npm run dev -- --mode test
```

To work against a hosted project instead, copy `.env.example` to `.env.local` and use
`npm run dev`.

| Script | Purpose |
| --- | --- |
| `npm run dev` / `build` / `preview` | Vite |
| `npm run typecheck` / `lint` | TypeScript, oxlint |
| `npm test` | Unit tests |
| `npm run test:integration` | Database, storage, access rules and functions, on the local backend |
| `npm run test:e2e` | The production build in Chrome, with the live security headers |
| `npm run db:start` / `db:stop` / `db:reset` / `db:env` | Local backend |

The integration tests refuse to run against anything but a local address.

## How it is built

```text
src/
├── pages/        one file per screen
├── components/   by area: vault, document, uploads, settings, layout, auth, ui
├── context/      account, data, uploads, theme, messages
├── hooks/        useVault.ts holds every query and action
└── lib/          vault.ts (all reads and writes), uploads.ts (the queue), reading/ (on-device text)
supabase/
├── migrations/   schema, access rules, search, reminders, assistant access
├── functions/    share, jarvis-api, delete-account, expiry-reminders, _shared
└── setup/        email schedule, which needs project secrets
tests/            fixtures, integration, e2e
```

`supabase/functions/_shared` is used by both the browser and the functions, so file checks and text
analysis cannot drift apart.

## Security model

- **Row Level Security** on every table and on storage: an account reaches only its own rows and its
  own folder. Column grants limit what can be changed even there. With two-step verification on, a
  session that has not passed it sees nothing.
- **The browser holds only the public key.** `service_role` exists only inside Edge Functions.
- **File types** are read from content, not names; macro documents, SVG and HTML are refused. The
  bucket is private, and files are read only with the owner's session.
- **Share links** carry a 256-bit token in the address fragment, which never reaches server logs. The
  database stores only its hash. Files are streamed through a function that checks the link every
  time, so revoking works at once.
- **Assistant tokens** act as their owner under the same policies. See the
  [API guide](docs/JARVIS_API.md#how-ownership-is-enforced).
- **Document text** stays in the owner's vault. The content security policy lets the app talk only to
  its own origin, Supabase and, optionally, Ollama on the same computer.
- **The offline cache** holds the app itself, never documents or account data.

## Known limits

- Text recognition is English only and runs on the user's device, so long scans take a while. At most
  40 pages per document are recognised.
- Suggestions come from rules, not a language model. On 35 invented papers written after the category
  rules were fixed, the category was right for 21 and the expiry date for 30, with no date made up.
  Nearly every category miss was "Other": expect to file many documents by hand. The date wordings
  missed there were added afterwards, so no fresh figure exists for them. The same author wrote rules
  and papers, so real documents and scans will probably do worse. See `tests/fixtures/`.
- No recovery codes for two-step verification.
- Files are encrypted by the hosting provider at rest, not end to end.
- Preview needs a connection.
