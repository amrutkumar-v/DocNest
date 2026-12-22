-- Phase 6: Expiry reminders
-- Per-user notification preferences and a send log that keeps reminders
-- idempotent. Emails are sent by the `expiry-reminders` Edge Function.

create table if not exists public.notification_preferences (
  user_id           uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  reminders_enabled boolean not null default true,
  -- Days before expiry at which a reminder is sent (0 = on the day it expires).
  remind_days       integer[] not null default array[30, 7, 1],
  updated_at        timestamptz not null default now(),
  constraint notification_preferences_days_valid check (
    cardinality(remind_days) between 1 and 5
    and 0 <= all (remind_days)
    and 365 >= all (remind_days)
  )
);

drop trigger if exists notification_preferences_set_updated_at on public.notification_preferences;
create trigger notification_preferences_set_updated_at
  before update on public.notification_preferences
  for each row execute function public.set_updated_at();

alter table public.notification_preferences enable row level security;

drop policy if exists "notification_preferences_select_own" on public.notification_preferences;
create policy "notification_preferences_select_own" on public.notification_preferences
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "notification_preferences_insert_own" on public.notification_preferences;
create policy "notification_preferences_insert_own" on public.notification_preferences
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "notification_preferences_update_own" on public.notification_preferences;
create policy "notification_preferences_update_own" on public.notification_preferences
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

revoke all on public.notification_preferences from anon;

-- One row per reminder actually sent. Keyed on the expiry date as well, so
-- changing a document's expiry re-arms its reminders.
create table if not exists public.reminder_log (
  id           bigint generated always as identity primary key,
  document_id  uuid not null references public.documents (id) on delete cascade,
  user_id      uuid not null references auth.users (id) on delete cascade,
  days_before  integer not null,
  expires_at   timestamptz not null,
  sent_at      timestamptz not null default now(),
  unique (document_id, days_before, expires_at)
);

create index if not exists reminder_log_user_id_idx on public.reminder_log (user_id);

-- Written only by the Edge Function (service role). Owners may read their own.
alter table public.reminder_log enable row level security;

drop policy if exists "reminder_log_select_own" on public.reminder_log;
create policy "reminder_log_select_own" on public.reminder_log
  for select to authenticated
  using ((select auth.uid()) = user_id);

revoke insert, update, delete on public.reminder_log from anon, authenticated;
revoke all on public.reminder_log from anon;
