# Security audit and acceptance, 23 December 2026

**Verdict: not ready for public use. Not certified, and `v1.0.0` is not tagged.** No critical or high
severity flaw was found. What blocks release is missing validation and missing operations.

Audited: branch `upgrade/docnest-v1` (`b86ea8e`), the live site and Supabase project
`jnfmlnbnwygfsnljvuew`. Read-only on live. Attack and failure tests ran on the local stack with
invented users and documents, using temporary test files that were removed afterwards.

## Why local results apply to live

Policies (43), functions (44), triggers (23), table grants (21), function grants (21) and column
grants (215) have identical fingerprints on live and on the tested local database.

## Access control

| Check | Result |
| --- | --- |
| Anonymous reads of every table on live | Refused (401) |
| Anonymous bucket listing and object fetch on live | Empty, or not found; bucket is private |
| Second user: read, rename, delete, insert as owner, forged or `..` paths | Refused; owner's data unchanged |
| Second user: download, signed link, list, upload, overwrite, copy, move, remove | Refused; file intact |
| Second user: share, revoke, version, reminder and key functions on the owner's ids | No effect |
| Second user: the assistant database function | Permission denied |
| Edited, unsigned or re-dated access token; re-pointed signed link | Refused |
| Account deletion with an edited token | Refused |

## Findings

| # | Severity | Finding | Proposed fix (needs approval) |
| --- | --- | --- | --- |
| F1 | Medium | An access token still reads data after *sign out everywhere*, until it expires (one hour by default) | Shorten the token lifetime, or add a restrictive policy that checks the session still exists |
| F2 | Low | Upload trusts the declared file type; a mislabelled file is stored in the uploader's own account. Sharing refuses it | Check the first bytes in a server function |
| F3 | Low | A signed file link works for anyone holding it until it expires, even after sign-out. The app's own code creates none | Document it; nothing to change in the app |
| F4 | Low | The content security policy allows `http://localhost:11434` (optional local model) and any `*.supabase.co` | Name the project host; drop the local address if unused |
| F5 | Low | Leaked-password check off (paid plan); password change does not require a recent sign-in at the server | Turn on *secure password change* |
| F6 | Low | Two test accounts with unknown passwords remain on live, one with a session | Delete them |
| F7 | Info | Functions allow any web origin; they use bearer tokens, not cookies. No CAPTCHA on sign-up | Add CAPTCHA before opening registration |

## Fixes made after the audit

Both are on the live site since 24 December 2026 (web app `dpl_G9fXXpP4GoWsFwKvsBoCAyvmJ8kA`). On
live, read-only checks show a real session passes, an unknown one is refused and an assistant call
passes; the header names the project and the app's requests are not blocked. Ending a real live
session has not been tried end to end. The table above records the findings as audited.

- **F1:** migration `20261223100000_end_sessions_at_once.sql` requires the token's session to still
  exist, for tables, files and functions. A new test failed before it and passes after.
- **After both fixes:** unit 189, database 77 and browser 24 passed.
- **F4:** `connect-src` names the Supabase project. The local model address stays: the optional
  on-device model uses it.

## Workflows

| Workflow | Local | Live |
| --- | --- | --- |
| Sign-up, sign-in, recovery, two-step, sessions | Pass | Signed-out pages only |
| Upload, download, view, versions | Pass | Not tested |
| Folders, tags, bulk actions, search | Pass | Not tested |
| Share, passcode, expiry, revoke | Pass | Bad link refused only |
| Reminders and in-app notices | Pass | Timer runs, no failures |
| Reminder email | Pass against a stand-in mail service | Not configured (no secrets set) |
| Recycle bin, restore, account deletion | Pass | Not tested |
| Assistant key | Pass | Refuses calls without a key |
| Backup download and import | Pass | Not tested |

## Failure cases (local)

| Case | Result |
| --- | --- |
| Connection lost during a 24 MB upload | Resumes; file intact |
| Same content or name twice | Warned; nothing overwritten |
| Program, web page, SVG, empty or over 50 MB file | Refused |
| Dead session | Sent to sign-in; no documents shown |
| Server unreachable | Error with *Try again*; no false "no documents" |

## Test runs

Unit 189 passed, database 76 passed, types and lint clean, `npm audit` 0. Browser tests: 22 of 24
passed in the full run; two accessibility tests timed out on a busy computer and passed when rerun
alone. Phone and tablet layout tests are among them.

## Production configuration

HTTPS with HSTS, content security policy, frame, type, referrer and permission headers present. No
source map is served. Email confirmation and authenticator codes are on; anonymous sign-in and
Google are off; the server requires 10 characters with a letter and a digit.

## Blockers

1. **Mail:** without own SMTP, only Supabase organisation members receive sign-up and recovery mail.
2. **No signed-in test on live:** it needs an account created by the owner.
3. **No backups:** the free plan makes none and no routine exists. Restore steps in
   [OPERATIONS.md](./OPERATIONS.md) were rehearsed locally earlier, not repeated in this audit.
4. **Release is split:** `master` holds the old app, the live assistant function runs older reading
   rules (a reading difference only), and Vercel is not connected to GitHub.

## Release steps

1. Deploy the function: `npx supabase functions deploy jarvis-api --project-ref jnfmlnbnwygfsnljvuew`
2. Set the rollback point: `git tag -a rollback/master-before-v1 origin/master -m "before v1"`
3. Merge: `git checkout master`, then `git merge --ff-only upgrade/docnest-v1`, then
   `git push origin master rollback/master-before-v1`
4. Connect the repository under *Vercel → docnest → Settings → Git*.
5. Set SMTP, take a first backup, then run the signed-in workflows on live.
6. Tag `v1.0.0` only when every blocker is closed.

Rollback targets are in [PRODUCTION_READINESS.md](./PRODUCTION_READINESS.md).
