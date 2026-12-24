# Production readiness, 23 December 2026

**Verdict: not ready. Version 1.0.0 is not tagged and features are not frozen.**

## Passed

| Gate | Evidence |
| --- | --- |
| Static checks | `tsc` for app and tests, `oxlint`: clean |
| Unit tests | 189 passed |
| Database and access tests (local Supabase) | 76 passed |
| Browser tests, including phone and tablet (local) | 24 passed: register, upload, preview, edit, search, remind, share, revoke, delete, restore, assistant token, account deletion |
| Dependencies | `npm audit`: 0 |
| Live smoke test, signed out | Phone and desktop, light and dark: 0 accessibility violations, no sideways scroll, no page errors, only the site and Supabase contacted |
| Live access rules | Row level security on every table, no public bucket, anonymous call to a user function returns 401 |
| Password rule | Server requires 10 characters with a letter and a digit (checked with `supabase config diff`) |
| Reminder timer | No failed runs |
| Merged into `master` | 24 December, rollback tag `rollback/master-before-v1` |
| Assistant function | Current reading rules deployed 24 December |
| Secure password change | On |
| Web app deployed | `dpl_G9fXXpP4GoWsFwKvsBoCAyvmJ8kA` (commit `7ba5103`, 24 December) |

## Not passed

| Gate | State | What it needs |
| --- | --- | --- |
| Signed-in workflows on live | Not tested. No test account exists | The owner creates one and signs in |
| Assistant key on live | Not tested (passes locally) | The same sign-in |
| Public registration and password recovery | Fails: only Supabase organisation members receive mail | A mail sender, see below |
| Reminder email | Not set up, not tested | See below |
| Vercel builds from GitHub | Project not connected | *Vercel → docnest → Settings → Git* |

The security advisor's remaining notes: signed-in users can run the `SECURITY DEFINER` functions (they
are the intended API and check the caller), three private tables have no policy (no user can reach
them), and leaked-password protection is off (a paid Supabase feature).

## Document reading

| Set | Papers | Category right | Expiry right | Dates made up |
| --- | --- | --- | --- | --- |
| Fresh, written after the category rules were fixed | 35 | 21 | 30 | 0 |
| The same, previous rules | 35 | 20 | 30 | 0 |

The new category words barely helped on papers they had not seen; almost every miss is "Other". The
five missed dates used plain wordings that were added afterwards, so there is no fresh figure for
them. The earlier holdout (42 of 45) is not evidence: its wordings leaked into the rules. All sets
were written by the author of the rules.

## Free mail sender

- **Sign-up and password mail:** a Gmail account with two-step verification and an app password,
  entered under *Supabase → Authentication → SMTP* (`smtp.gmail.com`, port 465). No domain or cost;
  daily sending limits are low. The owner enters the password; it never belongs in this repository.
- **Reminder email:** the function sends through Resend. Without a verified domain Resend delivers
  only to the account owner's address, which is enough to test but not to serve others. A domain is a
  paid purchase.

## Rollback

| What | To |
| --- | --- |
| Web app | `dpl_BZpXPYTNwyLWkukhtRLHXuRqbZP6` (commit `cd90ae5`) |
| `master` | `71ee938`, the old app |
| Database | Migrations only add; do not drop tables |
