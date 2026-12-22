-- Phase 8: reminders, in-app notifications, email outbox and the assistant API.
--
-- Additive only. Reminder generation runs entirely inside Postgres (pg_cron), so
-- in-app reminders need no secrets and no external service. Email is a separate
-- outbox drained by the `expiry-reminders` Edge Function when it is configured.

create extension if not exists pg_cron with schema pg_catalog;

-- ---------------------------------------------------------------------------
-- Preferences
-- ---------------------------------------------------------------------------

alter table public.notification_preferences
  add column if not exists timezone        text,
  add column if not exists delivery_hour   integer not null default 9,
  add column if not exists email_enabled   boolean not null default true,
  add column if not exists overdue_enabled boolean not null default true;

alter table public.notification_preferences drop constraint if exists notification_preferences_hour_valid;
alter table public.notification_preferences add constraint notification_preferences_hour_valid
  check (delivery_hour between 0 and 23);

create or replace function private.require_timezone(p_timezone text)
returns void
language plpgsql stable security definer set search_path = ''
as $$
begin
  if p_timezone is null then return; end if;
  -- Region names only: a bare offset would silently ignore daylight saving.
  if p_timezone <> 'UTC' and p_timezone !~ '^[A-Za-z_]+(/[A-Za-z0-9_+-]+)+$' then
    raise exception 'invalid_timezone' using errcode = '22023';
  end if;
  perform now() at time zone p_timezone;
exception when invalid_parameter_value then
  raise exception 'invalid_timezone' using errcode = '22023';
end;
$$;

create or replace function private.notification_preferences_guard()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_timezone(new.timezone);
  new.remind_days := array(select distinct unnest(new.remind_days) order by 1 desc);
  return new;
end;
$$;

drop trigger if exists notification_preferences_guard on public.notification_preferences;
create trigger notification_preferences_guard before insert or update on public.notification_preferences
  for each row execute function private.notification_preferences_guard();

-- ---------------------------------------------------------------------------
-- Reminders
-- ---------------------------------------------------------------------------

create table if not exists public.reminders (
  id                  uuid primary key default gen_random_uuid(),
  user_id             uuid not null default auth.uid() references auth.users (id) on delete cascade,
  document_id         uuid,
  kind                text not null default 'custom' check (kind in ('custom', 'renewal')),
  title               text not null check (char_length(btrim(title)) between 1 and 200),
  notes               text check (notes is null or char_length(notes) <= 2000),
  -- The first date. Every later one is counted from here, so a reminder on the
  -- 31st returns to the 31st after a short month.
  anchor_date         date not null,
  due_time            time not null default '09:00',
  timezone            text not null default 'UTC',
  lead_days           integer[] not null default '{0}',
  recurrence          text not null default 'none' check (recurrence in ('none', 'daily', 'weekly', 'monthly', 'yearly')),
  recurrence_interval integer not null default 1 check (recurrence_interval between 1 and 60),
  status              text not null default 'active' check (status in ('active', 'completed')),
  -- Maintained by the database.
  occurrence          integer not null default 0,
  due_date            date not null,
  next_fire_at        timestamptz,
  completed_at        timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint reminders_document_fkey foreign key (document_id, user_id)
    references public.documents (id, user_id) on delete cascade,
  constraint reminders_leads_valid check (
    cardinality(lead_days) between 1 and 5 and 0 <= all (lead_days) and 365 >= all (lead_days))
);
create index if not exists reminders_user_due_idx on public.reminders (user_id, status, due_date);
create index if not exists reminders_document_idx on public.reminders (document_id, user_id);
create index if not exists reminders_fire_idx on public.reminders (next_fire_at) where status = 'active' and next_fire_at is not null;

create or replace function private.reminder_step(p_recurrence text, p_interval integer, p_n integer)
returns interval
language sql immutable set search_path = ''
as $$
  select case p_recurrence
    when 'daily'   then make_interval(days => p_interval * p_n)
    when 'weekly'  then make_interval(days => 7 * p_interval * p_n)
    when 'monthly' then make_interval(months => p_interval * p_n)
    when 'yearly'  then make_interval(years => p_interval * p_n)
    else interval '0' end;
$$;

-- The next moment to speak up about a date, in the reminder's own wall time.
create or replace function private.reminder_next_fire(p_due date, p_time time, p_timezone text, p_leads integer[], p_after timestamptz)
returns timestamptz
language sql stable set search_path = ''
as $$
  select min(fire) from (
    select ((p_due - lead) + p_time) at time zone p_timezone as fire from unnest(p_leads) lead
  ) s where fire > p_after;
$$;

create or replace function private.reminders_guard()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  new.title := btrim(new.title);
  new.lead_days := array(select distinct unnest(new.lead_days) order by 1 desc);

  if tg_op = 'INSERT' or (new.anchor_date, new.due_time, new.timezone, new.lead_days, new.recurrence, new.recurrence_interval, new.status)
       is distinct from (old.anchor_date, old.due_time, old.timezone, old.lead_days, old.recurrence, old.recurrence_interval, old.status) then
    perform private.require_timezone(new.timezone);
    if tg_op = 'INSERT' or new.anchor_date <> old.anchor_date or new.recurrence <> old.recurrence
       or new.recurrence_interval <> old.recurrence_interval then
      new.occurrence := 0;
    end if;
    new.due_date := (new.anchor_date + private.reminder_step(new.recurrence, new.recurrence_interval, new.occurrence))::date;
    new.next_fire_at := case when new.status = 'active' then
      private.reminder_next_fire(new.due_date, new.due_time, new.timezone, new.lead_days, now()) end;
    new.completed_at := case when new.status = 'completed' then coalesce(new.completed_at, now()) end;
  else
    new.due_date := (new.anchor_date + private.reminder_step(new.recurrence, new.recurrence_interval, new.occurrence))::date;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists reminders_guard on public.reminders;
create trigger reminders_guard before insert or update on public.reminders
  for each row execute function private.reminders_guard();

create or replace function private.reminders_activity()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform private.log_activity(new.user_id, new.document_id, 'reminder.created',
      jsonb_build_object('title', new.title, 'due_date', new.due_date));
  elsif new.status = 'completed' and old.status <> 'completed' then
    perform private.log_activity(new.user_id, new.document_id, 'reminder.completed', jsonb_build_object('title', new.title));
  end if;
  return null;
end;
$$;

drop trigger if exists reminders_activity on public.reminders;
create trigger reminders_activity after insert or update on public.reminders
  for each row execute function private.reminders_activity();

-- Finishes the current date: a repeating reminder moves on, others close.
create or replace function public.complete_reminder(p_reminder_id uuid)
returns public.reminders
language plpgsql security definer set search_path = ''
as $$
declare
  v_user uuid := private.require_user();
  v_row  public.reminders;
  v_n    integer;
  v_due  date;
begin
  select * into v_row from public.reminders r
  where r.id = p_reminder_id and r.user_id = v_user and r.status = 'active' for update;
  if not found then raise exception 'reminder_not_found' using errcode = 'P0002'; end if;

  if v_row.recurrence = 'none' then
    update public.reminders r set status = 'completed' where r.id = v_row.id returning * into v_row;
  else
    v_n := v_row.occurrence + 1;
    v_due := (v_row.anchor_date + private.reminder_step(v_row.recurrence, v_row.recurrence_interval, v_n))::date;
    update public.reminders r
    set occurrence = v_n,
        next_fire_at = private.reminder_next_fire(v_due, v_row.due_time, v_row.timezone, v_row.lead_days, now())
    where r.id = v_row.id returning * into v_row;
  end if;
  return v_row;
end;
$$;

-- ---------------------------------------------------------------------------
-- Notifications and the email outbox
-- ---------------------------------------------------------------------------

create table if not exists public.notifications (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  type        text not null check (type in ('expiry', 'overdue', 'reminder')),
  title       text not null,
  body        text,
  document_id uuid references public.documents (id) on delete cascade,
  reminder_id uuid references public.reminders (id) on delete cascade,
  -- One row per event, however often the scheduler runs or retries.
  dedupe_key  text not null,
  read_at     timestamptz,
  created_at  timestamptz not null default now(),
  unique (user_id, dedupe_key)
);
create index if not exists notifications_user_created_idx on public.notifications (user_id, created_at desc);
create index if not exists notifications_document_idx on public.notifications (document_id);
create index if not exists notifications_reminder_idx on public.notifications (reminder_id);

create table if not exists private.email_deliveries (
  notification_id uuid primary key references public.notifications (id) on delete cascade,
  user_id         uuid not null references auth.users (id) on delete cascade,
  -- Fixed on the first attempt, so a retry is recognisably the same email.
  batch_id        uuid,
  status          text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'failed', 'cancelled')),
  attempts        integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  last_error      text,
  sent_at         timestamptz,
  created_at      timestamptz not null default now()
);
create index if not exists email_deliveries_due_idx on private.email_deliveries (next_attempt_at) where status in ('pending', 'sending');
create index if not exists email_deliveries_user_idx on private.email_deliveries (user_id);
create index if not exists email_deliveries_batch_idx on private.email_deliveries (batch_id);
alter table private.email_deliveries enable row level security;
revoke all on private.email_deliveries from public, anon, authenticated;

-- Creates every notification that is due. Safe to run as often as you like, and
-- after an outage it catches up with one message per item instead of a backlog.
create or replace function private.generate_notifications(p_now timestamptz default now())
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_created integer := 0;
  v_count   integer;
  r         record;
  v_days    integer;
  v_n       integer;
  v_due     date;
  v_next    timestamptz;
begin
  -- Two overlapping runs would only repeat each other's work.
  if not pg_try_advisory_xact_lock(hashtextextended('docnest.generate_notifications', 0)) then
    return 0;
  end if;

  with candidates as (
    select d.id, d.user_id, d.title, d.expires_at,
           (d.expires_at at time zone tz.name)::date as expiry_date,
           (d.expires_at at time zone tz.name)::date - (p_now at time zone tz.name)::date as days_left,
           coalesce(d.remind_days, p.remind_days, array[30, 7, 1]) as thresholds,
           coalesce(p.overdue_enabled, true) as overdue_enabled
    from public.documents d
    left join public.notification_preferences p on p.user_id = d.user_id
    cross join lateral (select coalesce(p.timezone, 'UTC') as name) tz
    where d.deleted_at is null
      and d.expires_at between p_now - interval '31 days' and p_now + interval '367 days'
      and coalesce(p.reminders_enabled, true)
      and extract(hour from p_now at time zone tz.name) >= coalesce(p.delivery_hour, 9)
  ), due as (
    select c.*, case when c.days_left >= 0 then
             (select min(t) from unnest(c.thresholds) t where c.days_left <= t) end as threshold
    from candidates c
  ), inserted as (
    insert into public.notifications (user_id, type, title, body, document_id, dedupe_key, created_at)
    select user_id,
           case when days_left < 0 then 'overdue' else 'expiry' end,
           title || case
             when days_left < 0 then ' has expired'
             when days_left = 0 then ' expires today'
             when days_left = 1 then ' expires tomorrow'
             else ' expires in ' || days_left || ' days' end,
           case when days_left < 0 then 'It expired on ' else 'Expiry date: ' end || to_char(expiry_date, 'FMDD Mon YYYY') || '.',
           id,
           case when days_left < 0 then 'overdue:' || id || ':' || expiry_date
                else 'expiry:' || id || ':' || expiry_date || ':' || threshold end,
           p_now
    from due
    where (days_left < 0 and overdue_enabled and cardinality(thresholds) > 0)
       or (threshold is not null
           -- Already emailed by the previous release.
           and not exists (select 1 from public.reminder_log l
                           where l.document_id = due.id and l.days_before = due.threshold and l.expires_at = due.expires_at))
    on conflict (user_id, dedupe_key) do nothing
    returning id, user_id
  ), queued as (
    insert into private.email_deliveries (notification_id, user_id, next_attempt_at)
    select i.id, i.user_id, p_now from inserted i
    left join public.notification_preferences p on p.user_id = i.user_id
    where coalesce(p.email_enabled, true)
    returning 1
  )
  select count(*) into v_created from inserted;

  for r in
    select rem.*, coalesce(p.email_enabled, true) as email_enabled
    from public.reminders rem
    left join public.notification_preferences p on p.user_id = rem.user_id
    left join public.documents d on d.id = rem.document_id
    where rem.status = 'active' and rem.next_fire_at <= p_now and d.deleted_at is null
    order by rem.next_fire_at
    limit 5000
    for update of rem skip locked
  loop
    v_days := r.due_date - (p_now at time zone r.timezone)::date;
    with inserted as (
      insert into public.notifications (user_id, type, title, body, document_id, reminder_id, dedupe_key, created_at)
      values (r.user_id, 'reminder', r.title,
        case when v_days < 0 then 'This was due on ' || to_char(r.due_date, 'FMDD Mon YYYY') || '.'
             when v_days = 0 then 'Due today.'
             when v_days = 1 then 'Due tomorrow.'
             else 'Due in ' || v_days || ' days, on ' || to_char(r.due_date, 'FMDD Mon YYYY') || '.' end,
        r.document_id, r.id,
        'reminder:' || r.id || ':' || r.due_date || ':' || extract(epoch from r.next_fire_at)::bigint, p_now)
      on conflict (user_id, dedupe_key) do nothing
      returning id, user_id
    ), queued as (
      insert into private.email_deliveries (notification_id, user_id, next_attempt_at)
      select i.id, i.user_id, p_now from inserted i where r.email_enabled returning 1
    )
    select count(*) into v_count from inserted;
    v_created := v_created + v_count;

    v_n := r.occurrence;
    v_due := r.due_date;
    v_next := private.reminder_next_fire(v_due, r.due_time, r.timezone, r.lead_days, p_now);
    while v_next is null and r.recurrence <> 'none' and v_n < r.occurrence + 5000 loop
      v_n := v_n + 1;
      v_due := (r.anchor_date + private.reminder_step(r.recurrence, r.recurrence_interval, v_n))::date;
      v_next := private.reminder_next_fire(v_due, r.due_time, r.timezone, r.lead_days, p_now);
    end loop;
    update public.reminders x set occurrence = v_n, next_fire_at = v_next where x.id = r.id;
  end loop;

  -- Read notifications are kept for half a year.
  delete from public.notifications n where n.read_at < p_now - interval '180 days' and n.type <> 'expiry' and n.type <> 'overdue';
  return v_created;
end;
$$;

-- Hands the mailer one digest per user, leased for ten minutes.
create or replace function public.claim_email_batches(p_limit integer default 50)
returns table (batch_id uuid, email text, items jsonb)
language plpgsql security definer set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('docnest.claim_email', 0));

  -- Nobody wants last week's reminder, e.g. after email was first configured.
  update private.email_deliveries e set status = 'cancelled'
  where e.status = 'pending' and e.attempts = 0 and e.created_at < now() - interval '3 days';
  -- A lease that keeps expiring (mailer crash, unconfirmed address) must end too.
  update private.email_deliveries e set status = 'failed', last_error = coalesce(e.last_error, 'never confirmed')
  where e.status = 'sending' and e.attempts >= 6 and e.next_attempt_at <= now();

  with fresh as (
    select u.user_id, gen_random_uuid() as new_batch
    from (select distinct e.user_id from private.email_deliveries e
          where e.status = 'pending' and e.batch_id is null) u
  )
  update private.email_deliveries e set batch_id = f.new_batch
  from fresh f where e.user_id = f.user_id and e.status = 'pending' and e.batch_id is null;

  return query
  with picked as (
    select e.batch_id from private.email_deliveries e
    where e.status in ('pending', 'sending') and e.next_attempt_at <= now() and e.batch_id is not null
    group by e.batch_id order by min(e.created_at) limit p_limit
  ), leased as (
    update private.email_deliveries e
    set status = 'sending', attempts = e.attempts + 1, next_attempt_at = now() + interval '10 minutes'
    from picked p where e.batch_id = p.batch_id
    returning e.batch_id, e.user_id, e.notification_id
  )
  select l.batch_id, u.email::text,
         jsonb_agg(jsonb_build_object('title', n.title, 'body', n.body, 'type', n.type, 'document_id', n.document_id)
                   order by n.created_at, n.id)
  from leased l
  join public.notifications n on n.id = l.notification_id
  join auth.users u on u.id = l.user_id and u.email is not null and u.email_confirmed_at is not null
  group by l.batch_id, u.email;
end;
$$;

create or replace function public.finish_email_batch(p_batch_id uuid, p_ok boolean, p_error text default null)
returns void
language sql security definer set search_path = ''
as $$
  update private.email_deliveries e
  set status = case when p_ok then 'sent' when e.attempts >= 6 then 'failed' else 'pending' end,
      sent_at = case when p_ok then now() end,
      last_error = case when p_ok then null else left(p_error, 300) end,
      next_attempt_at = now() + interval '5 minutes' * power(2, e.attempts - 1)
  where e.batch_id = p_batch_id and e.status = 'sending';
$$;

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------

alter table public.reminders     enable row level security;
alter table public.notifications enable row level security;
revoke all on public.reminders, public.notifications from anon, authenticated;

grant select, delete on public.reminders to authenticated;
grant insert (document_id, kind, title, notes, anchor_date, due_time, timezone, lead_days, recurrence, recurrence_interval)
  on public.reminders to authenticated;
grant update (document_id, kind, title, notes, anchor_date, due_time, timezone, lead_days, recurrence, recurrence_interval, status)
  on public.reminders to authenticated;
grant select, delete on public.notifications to authenticated;
grant update (read_at) on public.notifications to authenticated;

do $$
declare t text;
begin
  foreach t in array array['reminders', 'notifications'] loop
    execute format('drop policy if exists %I on public.%I', t || '_select_own', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select auth.uid()) = user_id)', t || '_select_own', t);
    execute format('drop policy if exists %I on public.%I', t || '_update_own', t);
    execute format('create policy %I on public.%I for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id)', t || '_update_own', t);
    execute format('drop policy if exists %I on public.%I', t || '_delete_own', t);
    execute format('create policy %I on public.%I for delete to authenticated using ((select auth.uid()) = user_id)', t || '_delete_own', t);
    execute format('drop policy if exists %I on public.%I', t || '_mfa', t);
    execute format('create policy %I on public.%I as restrictive for all to authenticated using ((select private.session_is_allowed())) with check ((select private.session_is_allowed()))', t || '_mfa', t);
  end loop;
end;
$$;
drop policy if exists "reminders_insert_own" on public.reminders;
create policy "reminders_insert_own" on public.reminders
  for insert to authenticated with check ((select auth.uid()) = user_id);

-- ---------------------------------------------------------------------------
-- Assistant API
-- ---------------------------------------------------------------------------

create or replace function private.authenticate_api_token(p_token text, p_scope text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare v_token public.api_tokens;
begin
  select * into v_token from public.api_tokens t
  where t.token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex')
    and t.revoked_at is null and t.expires_at > now();
  if not found then raise exception 'token_invalid' using errcode = '28000'; end if;
  if p_scope is not null and not (p_scope = any (v_token.scopes)) then
    raise exception 'scope_missing' using errcode = '42501', detail = p_scope;
  end if;
  if not public.consume_rate_limit('token:' || v_token.id, 120, 60) then
    raise exception 'rate_limited' using errcode = '54000';
  end if;
  update public.api_tokens t set last_used_at = now() where t.id = v_token.id;
  return v_token.user_id;
end;
$$;

create or replace function private.api_token_has_scope(p_token text, p_scope text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.api_tokens t
    where t.token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex') and p_scope = any (t.scopes));
$$;

-- Every assistant request goes through here. The token is checked first; then
-- the transaction drops from service_role to the token owner's own identity, so
-- each query below is subject to exactly the RLS policies the web app is.
create or replace function public.jarvis_call(p_token text, p_action text, p_args jsonb default '{}')
returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  v_scope  text;
  v_user   uuid;
  v_args   jsonb := coalesce(p_args, '{}');
  v_id     uuid := nullif(v_args ->> 'id', '')::uuid;
  v_out    jsonb;
  -- Search results quote the text, which takes the permission to read it.
  v_quotes boolean;
begin
  v_scope := case p_action
    when 'whoami' then null
    when 'search' then 'documents:read'
    when 'document' then 'documents:read'
    when 'folders' then 'documents:read'
    when 'expiring' then 'documents:read'
    when 'content' then 'documents:content'
    when 'authorize_upload' then 'documents:write'
    when 'create_document' then 'documents:write'
    when 'organize' then 'documents:organize'
    when 'create_folder' then 'documents:organize'
    when 'reminders' then 'reminders:read'
    when 'create_reminder' then 'reminders:write'
    else 'unknown' end;
  if v_scope = 'unknown' then raise exception 'unknown_action' using errcode = '22023'; end if;

  v_user := private.authenticate_api_token(p_token, v_scope);
  v_quotes := private.api_token_has_scope(p_token, 'documents:content');

  perform set_config('request.jwt.claims',
    json_build_object('sub', v_user, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  perform set_config('docnest.actor', 'jarvis', true);
  perform set_config('role', 'authenticated', true);
  if current_user <> 'authenticated' or auth.uid() is distinct from v_user then
    raise exception 'identity_switch_failed' using errcode = '42501';
  end if;

  if p_action = 'whoami' then
    v_out := jsonb_build_object('user_id', v_user, 'usage', public.storage_usage());

  elsif p_action = 'search' then
    select jsonb_build_object(
      'total', coalesce(max(s.total_count), 0),
      'documents', coalesce(jsonb_agg(to_jsonb(s) - '{storage_path,user_id,total_count,content_hash,deleted_at,remind_days}'::text[]
                                      - case when v_quotes then '{}'::text[] else '{snippet,snippet_page}'::text[] end), '[]'))
    into v_out
    from public.search_documents(
      p_query => v_args ->> 'query',
      p_folder => nullif(v_args ->> 'folder_id', '')::uuid,
      p_category => v_args ->> 'category',
      p_tags => case when jsonb_typeof(v_args -> 'tags') = 'array' then array(select jsonb_array_elements_text(v_args -> 'tags')) end,
      p_favorite => (v_args ->> 'favorite')::boolean,
      p_file_type => v_args ->> 'file_type',
      p_expiry => v_args ->> 'expiry',
      p_expires_from => (v_args ->> 'expires_from')::timestamptz,
      p_expires_to => (v_args ->> 'expires_to')::timestamptz,
      p_added_from => (v_args ->> 'added_from')::timestamptz,
      p_added_to => (v_args ->> 'added_to')::timestamptz,
      p_sort => coalesce(v_args ->> 'sort', case when coalesce(v_args ->> 'query', '') <> '' then 'relevance' else 'newest' end),
      p_limit => least(coalesce((v_args ->> 'limit')::integer, 20), 50),
      p_offset => coalesce((v_args ->> 'offset')::integer, 0)) s;

  elsif p_action = 'document' then
    select to_jsonb(d) - '{storage_path,user_id,content_hash,search}'::text[]
           || jsonb_build_object(
                'folder', (select f.name from public.folders f where f.id = d.folder_id),
                'has_text', exists (select 1 from public.document_contents c where c.document_id = d.id and c.source <> 'none'))
    into v_out from public.documents d where d.id = v_id and d.deleted_at is null;

  elsif p_action = 'content' then
    select jsonb_build_object('id', d.id, 'title', d.title, 'source', c.source, 'ocr_confidence', c.ocr_confidence,
                              'pages', coalesce(c.pages, '[]'))
    into v_out from public.documents d left join public.document_contents c on c.document_id = d.id
    where d.id = v_id and d.deleted_at is null;

  elsif p_action = 'folders' then
    select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name, 'parent_id', f.parent_id) order by f.name), '[]')
    into v_out from public.folders f;

  elsif p_action = 'expiring' then
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', d.id, 'title', d.title, 'category', d.category, 'expires_at', d.expires_at,
             'overdue', d.expires_at < now()) order by d.expires_at), '[]')
    into v_out from public.documents d
    where d.deleted_at is null
      and d.expires_at < now() + make_interval(days => least(greatest(coalesce((v_args ->> 'days')::integer, 30), 1), 1825))
      and (coalesce((v_args ->> 'include_overdue')::boolean, true) or d.expires_at >= now());

  elsif p_action = 'authorize_upload' then
    v_out := public.storage_usage() || jsonb_build_object('user_id', v_user);

  elsif p_action = 'create_document' then
    insert into public.documents (id, user_id, title, file_name, storage_path, mime_type, file_size, category,
                                  tags, folder_id, expires_at, content_hash)
    values (v_id, v_user, v_args ->> 'title', v_args ->> 'file_name', v_args ->> 'storage_path', v_args ->> 'mime_type',
            (v_args ->> 'file_size')::bigint, coalesce(v_args ->> 'category', 'Other'),
            array(select jsonb_array_elements_text(coalesce(v_args -> 'tags', '[]'))),
            nullif(v_args ->> 'folder_id', '')::uuid, (v_args ->> 'expires_at')::timestamptz, v_args ->> 'content_hash')
    returning jsonb_build_object('id', id, 'title', title, 'category', category, 'file_size', file_size, 'created_at', created_at)
    into v_out;

  elsif p_action = 'organize' then
    update public.documents d set
      title       = case when v_args ? 'title' then v_args ->> 'title' else d.title end,
      category    = case when v_args ? 'category' then v_args ->> 'category' else d.category end,
      folder_id   = case when v_args ? 'folder_id' then nullif(v_args ->> 'folder_id', '')::uuid else d.folder_id end,
      tags        = case when v_args ? 'tags' then array(select jsonb_array_elements_text(v_args -> 'tags')) else d.tags end,
      is_favorite = case when v_args ? 'is_favorite' then (v_args ->> 'is_favorite')::boolean else d.is_favorite end,
      expires_at  = case when v_args ? 'expires_at' then (v_args ->> 'expires_at')::timestamptz else d.expires_at end
    where d.id = v_id and d.deleted_at is null
    returning jsonb_build_object('id', d.id, 'title', d.title, 'category', d.category, 'folder_id', d.folder_id,
                                 'tags', d.tags, 'is_favorite', d.is_favorite, 'expires_at', d.expires_at) into v_out;

  elsif p_action = 'create_folder' then
    insert into public.folders (user_id, name, parent_id)
    values (v_user, v_args ->> 'name', nullif(v_args ->> 'parent_id', '')::uuid)
    returning jsonb_build_object('id', id, 'name', name, 'parent_id', parent_id) into v_out;

  elsif p_action = 'reminders' then
    select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'title', r.title, 'due_date', r.due_date, 'due_time', r.due_time,
             'timezone', r.timezone, 'recurrence', r.recurrence, 'document_id', r.document_id) order by r.due_date), '[]')
    into v_out from (select * from public.reminders x where x.status = 'active' order by x.due_date limit 100) r;

  elsif p_action = 'create_reminder' then
    insert into public.reminders (document_id, kind, title, notes, anchor_date, due_time, timezone, lead_days, recurrence, recurrence_interval)
    values (nullif(v_args ->> 'document_id', '')::uuid, coalesce(v_args ->> 'kind', 'custom'), v_args ->> 'title', v_args ->> 'notes',
            (v_args ->> 'date')::date, coalesce((v_args ->> 'time')::time, '09:00'),
            coalesce(v_args ->> 'timezone', (select p.timezone from public.notification_preferences p), 'UTC'),
            case when jsonb_typeof(v_args -> 'lead_days') = 'array'
                 then array(select (jsonb_array_elements_text(v_args -> 'lead_days'))::integer) else '{0}' end,
            coalesce(v_args ->> 'recurrence', 'none'), coalesce((v_args ->> 'recurrence_interval')::integer, 1))
    returning jsonb_build_object('id', id, 'title', title, 'due_date', due_date, 'due_time', due_time, 'timezone', timezone,
                                 'recurrence', recurrence, 'document_id', document_id) into v_out;
  end if;

  if v_out is null then raise exception 'not_found' using errcode = 'P0002'; end if;
  return v_out;
end;
$$;

-- ---------------------------------------------------------------------------
-- Function privileges
-- ---------------------------------------------------------------------------

revoke execute on function
  private.require_timezone(text), private.notification_preferences_guard(), private.reminder_step(text, integer, integer),
  private.reminder_next_fire(date, time, text, integer[], timestamptz), private.reminders_guard(), private.reminders_activity(),
  private.generate_notifications(timestamptz), private.authenticate_api_token(text, text),
  private.api_token_has_scope(text, text)
from public, anon, authenticated;
grant execute on function private.authenticate_api_token(text, text), private.api_token_has_scope(text, text) to service_role;

revoke execute on function public.complete_reminder(uuid) from public, anon;
grant execute on function public.complete_reminder(uuid) to authenticated;

revoke execute on function public.jarvis_call(text, text, jsonb), public.claim_email_batches(integer),
  public.finish_email_batch(uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.jarvis_call(text, text, jsonb), public.claim_email_batches(integer),
  public.finish_email_batch(uuid, boolean, text) to service_role;

-- ---------------------------------------------------------------------------
-- Schedule
-- ---------------------------------------------------------------------------

select cron.schedule('docnest-generate-notifications', '*/15 * * * *', 'select private.generate_notifications()');
