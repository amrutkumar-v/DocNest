-- Phase 7: document workspace.
--
-- Folders, tags, favourites, recycle bin, version history, extracted text and
-- search, activity log, secure sharing, access tokens and storage quotas.
--
-- Additive only: no column, table or row is removed, and the previous release
-- of the web app keeps working against this schema.

create schema if not exists private;
revoke all on schema private from public, anon;
-- Policies below call helpers in this schema; it is not exposed over the API.
grant usage on schema private to authenticated, service_role;

create extension if not exists pg_trgm with schema extensions;

-- TRUNCATE ignores RLS, and none of these are needed by the app.
revoke truncate, references, trigger on all tables in schema public from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Access helpers
-- ---------------------------------------------------------------------------

-- True unless the user has a verified second factor and this session has not
-- passed it. Used by restrictive policies, so a stolen password alone is not
-- enough to read an MFA-protected vault, even straight through the API.
create or replace function private.session_is_allowed()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce((select auth.jwt()) ->> 'aal', 'aal1') = 'aal2'
      or not exists (
        select 1 from auth.mfa_factors f
        where f.user_id = (select auth.uid()) and f.status = 'verified'
      );
$$;

create table if not exists private.user_limits (
  user_id     uuid primary key references auth.users (id) on delete cascade,
  quota_bytes bigint not null check (quota_bytes >= 0)
);

create or replace function private.quota_bytes(p_user uuid)
returns bigint
language sql stable security definer set search_path = ''
as $$
  select coalesce(
    (select l.quota_bytes from private.user_limits l where l.user_id = p_user),
    524288000 -- 500 MB
  );
$$;

-- Bytes actually held in storage for a user, including versions, the recycle
-- bin and any upload whose record was never written.
create or replace function private.storage_used(p_user uuid)
returns bigint
language sql stable security definer set search_path = ''
as $$
  select coalesce(sum((o.metadata ->> 'size')::bigint), 0)::bigint
  from storage.objects o
  where o.bucket_id = 'documents'
    and o.name collate "C" >= p_user::text || '/'
    and o.name collate "C" <  p_user::text || '0';
$$;

create or replace function private.within_quota()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select private.storage_used((select auth.uid())) < private.quota_bytes((select auth.uid()));
$$;

create or replace function private.require_user()
returns uuid
language plpgsql stable security definer set search_path = ''
as $$
declare v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if not private.session_is_allowed() then
    raise exception 'mfa_required' using errcode = '42501';
  end if;
  return v_user;
end;
$$;

-- ---------------------------------------------------------------------------
-- Folders
-- ---------------------------------------------------------------------------

create table if not exists public.folders (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name       text not null,
  parent_id  uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint folders_name_length check (char_length(btrim(name)) between 1 and 100),
  constraint folders_not_own_parent check (parent_id is distinct from id),
  constraint folders_id_user_key unique (id, user_id),
  -- Composite, so a folder can never be nested under someone else's.
  constraint folders_parent_fkey foreign key (parent_id, user_id)
    references public.folders (id, user_id) on delete cascade
);

create unique index if not exists folders_sibling_name_key on public.folders
  (user_id, coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(btrim(name)));
create index if not exists folders_parent_idx on public.folders (parent_id, user_id);

create or replace function private.folders_guard()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_cursor uuid := new.parent_id;
  v_depth  integer := 1;
begin
  new.name := btrim(new.name);
  if new.parent_id is null then return new; end if;

  -- Serialises moves per user, so two concurrent moves cannot form a loop.
  perform pg_advisory_xact_lock(hashtextextended('docnest.folders:' || new.user_id::text, 0));

  while v_cursor is not null loop
    if v_cursor = new.id then
      raise exception 'folder_cycle' using errcode = '23514';
    end if;
    v_depth := v_depth + 1;
    if v_depth > 10 then
      raise exception 'folder_too_deep' using errcode = '23514';
    end if;
    select f.parent_id into v_cursor from public.folders f where f.id = v_cursor;
  end loop;
  return new;
end;
$$;

drop trigger if exists folders_guard on public.folders;
create trigger folders_guard before insert or update of name, parent_id on public.folders
  for each row execute function private.folders_guard();
drop trigger if exists folders_set_updated_at on public.folders;
create trigger folders_set_updated_at before update on public.folders
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Documents
-- ---------------------------------------------------------------------------

alter table public.documents
  add column if not exists folder_id       uuid,
  add column if not exists is_favorite     boolean not null default false,
  add column if not exists tags            text[] not null default '{}',
  add column if not exists notes           text,
  add column if not exists deleted_at      timestamptz,
  add column if not exists content_hash    text,
  add column if not exists current_version integer not null default 1,
  add column if not exists last_opened_at  timestamptz,
  add column if not exists remind_days     integer[],
  add column if not exists search          tsvector;

alter table public.documents drop constraint if exists documents_id_user_key;
alter table public.documents add constraint documents_id_user_key unique (id, user_id);

alter table public.documents drop constraint if exists documents_folder_fkey;
alter table public.documents add constraint documents_folder_fkey
  foreign key (folder_id, user_id) references public.folders (id, user_id)
  on delete set null (folder_id);

alter table public.documents drop constraint if exists documents_notes_length;
alter table public.documents add constraint documents_notes_length
  check (notes is null or char_length(notes) <= 5000);
alter table public.documents drop constraint if exists documents_content_hash_format;
alter table public.documents add constraint documents_content_hash_format
  check (content_hash is null or content_hash ~ '^[0-9a-f]{64}$');
alter table public.documents drop constraint if exists documents_remind_days_valid;
alter table public.documents add constraint documents_remind_days_valid
  check (remind_days is null or (cardinality(remind_days) <= 5 and 0 <= all (remind_days) and 365 >= all (remind_days)));

-- Wider limits than before; every existing row still satisfies them.
alter table public.documents drop constraint if exists documents_file_size_range;
alter table public.documents add constraint documents_file_size_range
  check (file_size > 0 and file_size <= 52428800);
alter table public.documents drop constraint if exists documents_mime_type_allowed;
alter table public.documents add constraint documents_mime_type_allowed check (mime_type in (
  'application/pdf', 'image/png', 'image/jpeg', 'image/jpg', 'image/webp',
  'text/plain', 'text/csv', 'text/markdown',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
));

update storage.buckets
set public = false,
    file_size_limit = 52428800,
    allowed_mime_types = array[
      'application/pdf', 'image/png', 'image/jpeg', 'image/jpg', 'image/webp',
      'text/plain', 'text/csv', 'text/markdown',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    ]
where id = 'documents';

create index if not exists documents_folder_idx on public.documents (folder_id, user_id);
create index if not exists documents_user_deleted_created_idx on public.documents (user_id, deleted_at, created_at desc);
create index if not exists documents_user_hash_idx on public.documents (user_id, content_hash) where content_hash is not null;
create index if not exists documents_tags_idx on public.documents using gin (tags);
create index if not exists documents_search_idx on public.documents using gin (search);
create index if not exists documents_title_trgm_idx on public.documents using gin (title extensions.gin_trgm_ops);

-- Normalises tags and maintains the metadata search vector.
create or replace function private.documents_normalize()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  new.title := btrim(new.title);
  new.notes := nullif(btrim(new.notes), '');
  new.tags := coalesce((
    select array_agg(t order by first_seen)
    from (
      select lower(btrim(raw)) as t, min(ord) as first_seen
      from unnest(new.tags) with ordinality as u (raw, ord)
      where btrim(raw) <> ''
      group by 1
    ) s
  ), '{}');
  if cardinality(new.tags) > 20 then
    raise exception 'too_many_tags' using errcode = '23514';
  end if;
  if exists (select 1 from unnest(new.tags) t where char_length(t) > 40) then
    raise exception 'tag_too_long' using errcode = '23514';
  end if;

  new.search :=
    setweight(to_tsvector('english', new.title), 'A')
    || setweight(to_tsvector('english', array_to_string(new.tags, ' ')), 'A')
    || setweight(to_tsvector('english', new.category || ' ' || regexp_replace(new.file_name, '[._-]+', ' ', 'g')), 'B')
    || setweight(to_tsvector('english', coalesce(new.notes, '')), 'C');
  return new;
end;
$$;

drop trigger if exists documents_normalize on public.documents;
create trigger documents_normalize
  before insert or update of title, tags, category, file_name, notes on public.documents
  for each row execute function private.documents_normalize();

-- The record must describe a file that was really uploaded, and its size and
-- type are taken from storage rather than from the client.
create or replace function private.documents_verify_file()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare v_meta jsonb;
begin
  select o.metadata into v_meta
  from storage.objects o
  where o.bucket_id = 'documents' and o.name = new.storage_path;
  if not found then
    raise exception 'file_missing' using errcode = '23503';
  end if;
  new.file_size := coalesce((v_meta ->> 'size')::bigint, new.file_size);
  new.mime_type := coalesce(nullif(v_meta ->> 'mimetype', ''), new.mime_type);
  return new;
end;
$$;

drop trigger if exists documents_verify_file on public.documents;
create trigger documents_verify_file before insert on public.documents
  for each row execute function private.documents_verify_file();

-- Opening or starring a document is not an edit.
drop trigger if exists documents_set_updated_at on public.documents;
create trigger documents_set_updated_at
  before update of title, category, expires_at, folder_id, tags, notes, deleted_at, storage_path, remind_days
  on public.documents
  for each row execute function public.set_updated_at();

grant update (folder_id, is_favorite, tags, notes, deleted_at, last_opened_at, remind_days)
  on public.documents to authenticated;

-- ---------------------------------------------------------------------------
-- Version history
-- ---------------------------------------------------------------------------

create table if not exists public.document_versions (
  id             uuid primary key default gen_random_uuid(),
  document_id    uuid not null,
  user_id        uuid not null,
  version_number integer not null check (version_number > 0),
  storage_path   text not null unique,
  file_name      text not null,
  mime_type      text not null,
  file_size      bigint not null,
  content_hash   text,
  note           text check (note is null or char_length(note) <= 500),
  created_at     timestamptz not null default now(),
  unique (document_id, version_number),
  constraint document_versions_document_fkey foreign key (document_id, user_id)
    references public.documents (id, user_id) on delete cascade,
  constraint document_versions_path_owner check (split_part(storage_path, '/', 1) = user_id::text)
);
create index if not exists document_versions_user_idx on public.document_versions (user_id);
create index if not exists document_versions_document_idx on public.document_versions (document_id, user_id);

create or replace function private.documents_first_version()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.document_versions
    (document_id, user_id, version_number, storage_path, file_name, mime_type, file_size, content_hash, created_at)
  values
    (new.id, new.user_id, new.current_version, new.storage_path, new.file_name, new.mime_type,
     new.file_size, new.content_hash, new.created_at);
  return null;
end;
$$;

drop trigger if exists documents_first_version on public.documents;
create trigger documents_first_version after insert on public.documents
  for each row execute function private.documents_first_version();

-- Documents that predate version history become version 1 of themselves.
insert into public.document_versions
  (document_id, user_id, version_number, storage_path, file_name, mime_type, file_size, content_hash, created_at)
select d.id, d.user_id, 1, d.storage_path, d.file_name, d.mime_type, d.file_size, d.content_hash, d.created_at
from public.documents d
on conflict do nothing;

create or replace function public.add_document_version(
  p_document_id uuid, p_storage_path text, p_file_name text,
  p_content_hash text default null, p_note text default null
)
returns public.documents
language plpgsql security definer set search_path = ''
as $$
declare
  v_user uuid := private.require_user();
  v_doc  public.documents;
  v_meta jsonb;
  v_next integer;
begin
  select * into v_doc from public.documents d
  where d.id = p_document_id and d.user_id = v_user for update;
  if not found then raise exception 'document_not_found' using errcode = 'P0002'; end if;
  if v_doc.deleted_at is not null then raise exception 'document_in_trash' using errcode = '23514'; end if;

  if p_storage_path not like v_user::text || '/' || p_document_id::text || '/%' then
    raise exception 'invalid_path' using errcode = '23514';
  end if;

  -- A retried request must not create a second version for the same upload.
  if exists (select 1 from public.document_versions v
             where v.document_id = p_document_id and v.storage_path = p_storage_path) then
    return v_doc;
  end if;

  select o.metadata into v_meta from storage.objects o
  where o.bucket_id = 'documents' and o.name = p_storage_path;
  if not found then raise exception 'file_missing' using errcode = '23503'; end if;

  select coalesce(max(v.version_number), 0) + 1 into v_next
  from public.document_versions v where v.document_id = p_document_id;

  insert into public.document_versions
    (document_id, user_id, version_number, storage_path, file_name, mime_type, file_size, content_hash, note)
  values
    (p_document_id, v_user, v_next, p_storage_path, p_file_name,
     coalesce(v_meta ->> 'mimetype', v_doc.mime_type), (v_meta ->> 'size')::bigint,
     p_content_hash, nullif(btrim(p_note), ''));

  return private.point_document_at_version(p_document_id, v_next);
end;
$$;

create or replace function private.point_document_at_version(p_document_id uuid, p_version integer)
returns public.documents
language plpgsql security definer set search_path = ''
as $$
declare v_doc public.documents;
begin
  update public.documents d
  set storage_path = v.storage_path, file_name = v.file_name, mime_type = v.mime_type,
      file_size = v.file_size, content_hash = v.content_hash, current_version = v.version_number
  from public.document_versions v
  where v.document_id = p_document_id and v.version_number = p_version and d.id = p_document_id
  returning d.* into v_doc;
  if not found then raise exception 'version_not_found' using errcode = 'P0002'; end if;
  -- The extracted text belonged to the other file.
  delete from public.document_contents c
  where c.document_id = p_document_id and c.version_number <> p_version;
  return v_doc;
end;
$$;

create or replace function public.restore_document_version(p_document_id uuid, p_version integer)
returns public.documents
language plpgsql security definer set search_path = ''
as $$
declare v_user uuid := private.require_user();
begin
  perform 1 from public.documents d
  where d.id = p_document_id and d.user_id = v_user and d.deleted_at is null for update;
  if not found then raise exception 'document_not_found' using errcode = 'P0002'; end if;
  return private.point_document_at_version(p_document_id, p_version);
end;
$$;

-- Removes one old version and returns its file path for the client to delete.
create or replace function public.delete_document_version(p_document_id uuid, p_version integer)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_user uuid := private.require_user();
  v_path text;
begin
  perform 1 from public.documents d
  where d.id = p_document_id and d.user_id = v_user and d.current_version <> p_version for update;
  if not found then raise exception 'version_in_use' using errcode = '23514'; end if;
  delete from public.document_versions v
  where v.document_id = p_document_id and v.user_id = v_user and v.version_number = p_version
  returning v.storage_path into v_path;
  if v_path is null then raise exception 'version_not_found' using errcode = 'P0002'; end if;
  return v_path;
end;
$$;

-- ---------------------------------------------------------------------------
-- Extracted text
-- ---------------------------------------------------------------------------

create table if not exists public.document_contents (
  document_id    uuid primary key,
  user_id        uuid not null default auth.uid(),
  version_number integer not null default 1,
  source         text not null check (source in ('embedded', 'ocr', 'mixed', 'none')),
  ocr_confidence real check (ocr_confidence is null or ocr_confidence between 0 and 100),
  page_count     integer not null default 0 check (page_count >= 0),
  -- [{ "n": 1, "text": "…", "ocr": false }]
  pages          jsonb not null default '[]',
  signature      integer[],
  extracted_at   timestamptz not null default now(),
  search         tsvector,
  constraint document_contents_document_fkey foreign key (document_id, user_id)
    references public.documents (id, user_id) on delete cascade,
  constraint document_contents_pages_shape check (jsonb_typeof(pages) = 'array' and octet_length(pages::text) <= 4000000),
  constraint document_contents_signature_size check (signature is null or cardinality(signature) = 64)
);
create index if not exists document_contents_user_idx on public.document_contents (user_id);
create index if not exists document_contents_search_idx on public.document_contents using gin (search);

create or replace function private.document_contents_index()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare v_text text;
begin
  select string_agg(p ->> 'text', E'\n' order by ord) into v_text
  from jsonb_array_elements(new.pages) with ordinality as x (p, ord);
  -- A tsvector is capped at 1 MB; this stays well inside it.
  new.search := setweight(to_tsvector('english', left(coalesce(v_text, ''), 400000)), 'D');
  new.extracted_at := now();
  return new;
end;
$$;

drop trigger if exists document_contents_index on public.document_contents;
create trigger document_contents_index before insert or update of pages on public.document_contents
  for each row execute function private.document_contents_index();

-- ---------------------------------------------------------------------------
-- Activity log
-- ---------------------------------------------------------------------------

create table if not exists public.activity_log (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references auth.users (id) on delete cascade,
  document_id uuid references public.documents (id) on delete set null,
  action      text not null,
  actor       text not null default 'user' check (actor in ('user', 'jarvis', 'visitor', 'system')),
  detail      jsonb not null default '{}',
  created_at  timestamptz not null default now()
);
create index if not exists activity_log_user_created_idx on public.activity_log (user_id, created_at desc, id desc);
create index if not exists activity_log_document_idx on public.activity_log (document_id, created_at desc);

create or replace function private.log_activity(
  p_user uuid, p_document uuid, p_action text, p_detail jsonb default '{}', p_actor text default null
)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  -- While an account is being deleted its rows cascade away; there is nobody
  -- left to log for.
  if not exists (select 1 from auth.users u where u.id = p_user) then return; end if;
  insert into public.activity_log (user_id, document_id, action, actor, detail)
  values (p_user, p_document, p_action,
          coalesce(p_actor, nullif(current_setting('docnest.actor', true), ''), 'user'),
          coalesce(p_detail, '{}'));
end;
$$;

create or replace function private.documents_activity()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare v_title jsonb;
begin
  if tg_op = 'DELETE' then
    perform private.log_activity(old.user_id, null, 'document.deleted', jsonb_build_object('title', old.title));
    return null;
  end if;

  v_title := jsonb_build_object('title', new.title);
  if tg_op = 'INSERT' then
    perform private.log_activity(new.user_id, new.id, 'document.added', v_title);
    return null;
  end if;

  if old.deleted_at is null and new.deleted_at is not null then
    -- A binned document must not stay reachable, and restoring it must not
    -- silently bring old links back.
    update public.document_shares s set revoked_at = now()
    where s.document_id = new.id and s.revoked_at is null;
    perform private.log_activity(new.user_id, new.id, 'document.trashed', v_title);
  elsif old.deleted_at is not null and new.deleted_at is null then
    perform private.log_activity(new.user_id, new.id, 'document.restored', v_title);
  end if;
  if old.title is distinct from new.title then
    perform private.log_activity(new.user_id, new.id, 'document.renamed',
      v_title || jsonb_build_object('from', old.title));
  end if;
  if old.current_version is distinct from new.current_version then
    perform private.log_activity(new.user_id, new.id,
      case when new.current_version > old.current_version then 'document.version_added' else 'document.version_restored' end,
      v_title || jsonb_build_object('version', new.current_version));
  end if;
  if old.folder_id is distinct from new.folder_id then
    perform private.log_activity(new.user_id, new.id, 'document.moved',
      v_title || jsonb_build_object('folder', (select f.name from public.folders f where f.id = new.folder_id)));
  end if;
  if old.expires_at is distinct from new.expires_at then
    perform private.log_activity(new.user_id, new.id, 'document.expiry_changed',
      v_title || jsonb_build_object('expires_at', new.expires_at));
  end if;
  if old.category is distinct from new.category or old.tags is distinct from new.tags then
    perform private.log_activity(new.user_id, new.id, 'document.organized',
      v_title || jsonb_build_object('category', new.category, 'tags', to_jsonb(new.tags)));
  end if;
  return null;
end;
$$;

drop trigger if exists documents_activity on public.documents;
create trigger documents_activity after insert or update or delete on public.documents
  for each row execute function private.documents_activity();

-- Account events the browser is the only one to see. The list is closed, so
-- the log cannot be filled with arbitrary text.
create or replace function public.log_account_event(p_action text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare v_user uuid := private.require_user();
begin
  if p_action not in ('account.signed_in', 'account.password_changed', 'account.mfa_enabled',
                      'account.mfa_disabled', 'account.exported', 'account.sessions_ended') then
    raise exception 'unknown_action' using errcode = '22023';
  end if;
  if exists (select 1 from public.activity_log a where a.user_id = v_user and a.action = p_action
             and a.created_at > now() - interval '5 seconds') then
    return;
  end if;
  perform private.log_activity(v_user, null, p_action);
end;
$$;

-- ---------------------------------------------------------------------------
-- Rate limiting (server side only)
-- ---------------------------------------------------------------------------

create table if not exists private.rate_limits (
  key          text primary key,
  window_start timestamptz not null,
  hits         integer not null
);

create or replace function public.consume_rate_limit(p_key text, p_limit integer, p_window_seconds integer)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare v_hits integer;
begin
  insert into private.rate_limits as r (key, window_start, hits)
  values (left(p_key, 200), now(), 1)
  on conflict (key) do update set
    hits = case when r.window_start < now() - make_interval(secs => p_window_seconds) then 1 else r.hits + 1 end,
    window_start = case when r.window_start < now() - make_interval(secs => p_window_seconds) then now() else r.window_start end
  returning hits into v_hits;

  if random() < 0.01 then
    delete from private.rate_limits r where r.window_start < now() - interval '1 day';
  end if;
  return v_hits <= p_limit;
end;
$$;

-- ---------------------------------------------------------------------------
-- Secure sharing
-- ---------------------------------------------------------------------------

create table if not exists public.document_shares (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null,
  document_id     uuid not null,
  -- Only a hash is stored: a database leak does not leak working links.
  token_hash      text not null unique,
  passcode_hash   text,
  label           text check (label is null or char_length(label) <= 100),
  allow_download  boolean not null default true,
  max_views       integer check (max_views is null or max_views between 1 and 1000),
  view_count      integer not null default 0,
  failed_attempts integer not null default 0,
  expires_at      timestamptz not null,
  revoked_at      timestamptz,
  last_viewed_at  timestamptz,
  created_at      timestamptz not null default now(),
  constraint document_shares_document_fkey foreign key (document_id, user_id)
    references public.documents (id, user_id) on delete cascade
);
create index if not exists document_shares_user_idx on public.document_shares (user_id, created_at desc);
create index if not exists document_shares_document_idx on public.document_shares (document_id, user_id);

create or replace function public.create_share(
  p_document_id uuid, p_expires_at timestamptz, p_allow_download boolean default true,
  p_max_views integer default null, p_passcode text default null, p_label text default null
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_user  uuid := private.require_user();
  v_token text := encode(extensions.gen_random_bytes(32), 'hex');
  v_id    uuid;
  v_title text;
begin
  select d.title into v_title from public.documents d
  where d.id = p_document_id and d.user_id = v_user and d.deleted_at is null;
  if not found then raise exception 'document_not_found' using errcode = 'P0002'; end if;
  if p_expires_at is null or p_expires_at <= now() or p_expires_at > now() + interval '366 days' then
    raise exception 'invalid_expiry' using errcode = '22023';
  end if;
  if p_passcode is not null and char_length(p_passcode) not between 4 and 72 then
    raise exception 'invalid_passcode' using errcode = '22023';
  end if;
  if (select count(*) from public.document_shares s
      where s.user_id = v_user and s.revoked_at is null and s.expires_at > now()) >= 200 then
    raise exception 'too_many_shares' using errcode = '54000';
  end if;

  insert into public.document_shares
    (user_id, document_id, token_hash, passcode_hash, label, allow_download, max_views, expires_at)
  values
    (v_user, p_document_id, encode(sha256(convert_to(v_token, 'UTF8')), 'hex'),
     case when p_passcode is not null then extensions.crypt(p_passcode, extensions.gen_salt('bf', 10)) end,
     nullif(btrim(p_label), ''), coalesce(p_allow_download, true), p_max_views, p_expires_at)
  returning id into v_id;

  perform private.log_activity(v_user, p_document_id, 'share.created',
    jsonb_build_object('title', v_title, 'expires_at', p_expires_at, 'passcode', p_passcode is not null));
  return jsonb_build_object('id', v_id, 'token', v_token, 'expires_at', p_expires_at);
end;
$$;

create or replace function public.revoke_share(p_share_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_user uuid := private.require_user();
  v_doc  uuid;
begin
  update public.document_shares s set revoked_at = now()
  where s.id = p_share_id and s.user_id = v_user and s.revoked_at is null
  returning s.document_id into v_doc;
  if v_doc is not null then
    perform private.log_activity(v_user, v_doc, 'share.revoked',
      jsonb_build_object('title', (select d.title from public.documents d where d.id = v_doc)));
  end if;
end;
$$;

-- Called only by the `share` Edge Function. Every refusal except a passcode
-- prompt looks the same to the visitor.
create or replace function public.resolve_share(p_token text, p_passcode text default null, p_open boolean default false)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_share public.document_shares;
  v_doc   public.documents;
begin
  select * into v_share from public.document_shares s
  where s.token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex')
  for update;

  if not found or v_share.revoked_at is not null or v_share.expires_at <= now()
     or (v_share.max_views is not null and v_share.view_count >= v_share.max_views) then
    return jsonb_build_object('status', 'unavailable');
  end if;

  select * into v_doc from public.documents d where d.id = v_share.document_id;
  if not found or v_doc.deleted_at is not null then
    return jsonb_build_object('status', 'unavailable');
  end if;

  if v_share.passcode_hash is not null then
    if p_passcode is null or p_passcode = '' then
      return jsonb_build_object('status', 'passcode_required');
    end if;
    if extensions.crypt(p_passcode, v_share.passcode_hash) <> v_share.passcode_hash then
      update public.document_shares s
      set failed_attempts = s.failed_attempts + 1,
          revoked_at = case when s.failed_attempts + 1 >= 10 then now() else s.revoked_at end
      where s.id = v_share.id;
      if v_share.failed_attempts + 1 >= 10 then
        perform private.log_activity(v_share.user_id, v_doc.id, 'share.locked',
          jsonb_build_object('title', v_doc.title), 'system');
      end if;
      return jsonb_build_object('status', 'passcode_wrong');
    end if;
  end if;

  if p_open then
    update public.document_shares s
    set view_count = s.view_count + 1, last_viewed_at = now(), failed_attempts = 0
    where s.id = v_share.id;
    perform private.log_activity(v_share.user_id, v_doc.id, 'share.viewed',
      jsonb_build_object('title', v_doc.title, 'label', v_share.label), 'visitor');
  end if;

  return jsonb_build_object(
    'status', 'ok', 'title', v_doc.title, 'file_name', v_doc.file_name, 'mime_type', v_doc.mime_type,
    'file_size', v_doc.file_size, 'allow_download', v_share.allow_download, 'expires_at', v_share.expires_at,
    'storage_path', case when p_open then v_doc.storage_path end
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Search, statistics and housekeeping
-- ---------------------------------------------------------------------------

-- One entry point for every document list. Runs as the caller, so RLS applies.
-- Right after a bulk import the planner still thinks the account is nearly empty
-- and picks a quadratic nested loop, so that plan is ruled out here and below.
create or replace function public.search_documents(
  p_query        text default null,
  p_folder       uuid default null,
  p_unfiled      boolean default false,
  p_category     text default null,
  p_tags         text[] default null,
  p_favorite     boolean default null,
  p_file_type    text default null,
  p_expiry       text default null,
  p_expires_from timestamptz default null,
  p_expires_to   timestamptz default null,
  p_added_from   timestamptz default null,
  p_added_to     timestamptz default null,
  p_trashed      boolean default false,
  p_sort         text default 'newest',
  p_limit        integer default 24,
  p_offset       integer default 0
)
returns table (
  id uuid, title text, file_name text, storage_path text, mime_type text, file_size bigint, category text,
  tags text[], folder_id uuid, is_favorite boolean, notes text, expires_at timestamptz, remind_days integer[],
  content_hash text, current_version integer, deleted_at timestamptz, last_opened_at timestamptz,
  created_at timestamptz, updated_at timestamptz, user_id uuid,
  has_text boolean, snippet text, snippet_page integer, total_count bigint
)
language plpgsql stable security invoker set search_path = '' set enable_nestloop = off
as $$
declare
  v_clean text := btrim(regexp_replace(lower(coalesce(p_query, '')), '[^[:alnum:]]+', ' ', 'g'));
  v_like  text;
  v_tsq   tsquery;
begin
  if v_clean <> '' then
    -- Prefix terms, so results appear while the word is still being typed.
    select to_tsquery('english', string_agg(t || ':*', ' & ')) into v_tsq
    from unnest(string_to_array(v_clean, ' ')) t;
    v_like := '%' || replace(replace(replace(btrim(p_query), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;

  return query
  with matched as (
    select d.*, c.document_id is not null and c.source <> 'none' as has_text_,
           case when v_clean = '' then 0
                else ts_rank(coalesce(d.search, ''::tsvector) || coalesce(c.search, ''::tsvector), v_tsq)
                     + case when d.title ilike v_like then 1 else 0 end
           end as rank_
    from public.documents d
    left join public.document_contents c on c.document_id = d.id
    where (d.deleted_at is not null) = p_trashed
      and (p_folder is null or d.folder_id = p_folder)
      and (not p_unfiled or d.folder_id is null)
      and (p_category is null or d.category = p_category)
      and (p_tags is null or d.tags @> p_tags)
      and (p_favorite is null or d.is_favorite = p_favorite)
      and (p_file_type is null
           or (p_file_type = 'pdf' and d.mime_type = 'application/pdf')
           or (p_file_type = 'image' and d.mime_type like 'image/%')
           or (p_file_type = 'text' and (d.mime_type like 'text/%' or d.mime_type like '%wordprocessingml%')))
      and (p_expiry is null
           or (p_expiry = 'none' and d.expires_at is null)
           or (p_expiry = 'expired' and d.expires_at < now())
           or (p_expiry = 'soon' and d.expires_at >= now() and d.expires_at < now() + interval '30 days')
           or (p_expiry = 'valid' and d.expires_at >= now() + interval '30 days'))
      and (p_expires_from is null or d.expires_at >= p_expires_from)
      and (p_expires_to is null or d.expires_at <= p_expires_to)
      and (p_added_from is null or d.created_at >= p_added_from)
      and (p_added_to is null or d.created_at <= p_added_to)
      and (v_clean = '' or d.search @@ v_tsq or c.search @@ v_tsq
           or (coalesce(d.search, ''::tsvector) || coalesce(c.search, ''::tsvector)) @@ v_tsq
           or d.title ilike v_like or d.file_name ilike v_like)
  ), page as (
    select m.*, count(*) over () as total_
    from matched m
    order by
      case when p_sort = 'relevance' then m.rank_ end desc nulls last,
      case when p_sort = 'oldest' then m.created_at end asc nulls last,
      case when p_sort = 'name-asc' then lower(m.title) end asc nulls last,
      case when p_sort = 'name-desc' then lower(m.title) end desc nulls last,
      case when p_sort = 'expiry' then m.expires_at end asc nulls last,
      case when p_sort = 'largest' then m.file_size end desc nulls last,
      case when p_sort = 'opened' then m.last_opened_at end desc nulls last,
      m.created_at desc, m.id
    limit least(greatest(p_limit, 1), 100) offset greatest(p_offset, 0)
  )
  select p.id, p.title, p.file_name, p.storage_path, p.mime_type, p.file_size, p.category, p.tags, p.folder_id,
         p.is_favorite, p.notes, p.expires_at, p.remind_days, p.content_hash, p.current_version, p.deleted_at,
         p.last_opened_at, p.created_at, p.updated_at, p.user_id, p.has_text_,
         hit.snippet_, hit.page_, p.total_
  from page p
  -- Snippets are only computed for the rows being returned.
  left join lateral (
    select ts_headline('english', x.p ->> 'text', v_tsq,
             'StartSel=⟦, StopSel=⟧, MaxWords=28, MinWords=12, MaxFragments=1') as snippet_,
           (x.p ->> 'n')::integer as page_
    from public.document_contents c, jsonb_array_elements(c.pages) x (p)
    where v_clean <> '' and c.document_id = p.id and to_tsvector('english', x.p ->> 'text') @@ v_tsq
    order by ts_rank(to_tsvector('english', x.p ->> 'text'), v_tsq) desc
    limit 1
  ) hit on true
  order by
    case when p_sort = 'relevance' then p.rank_ end desc nulls last,
    case when p_sort = 'oldest' then p.created_at end asc nulls last,
    case when p_sort = 'name-asc' then lower(p.title) end asc nulls last,
    case when p_sort = 'name-desc' then lower(p.title) end desc nulls last,
    case when p_sort = 'expiry' then p.expires_at end asc nulls last,
    case when p_sort = 'largest' then p.file_size end desc nulls last,
    case when p_sort = 'opened' then p.last_opened_at end desc nulls last,
    p.created_at desc, p.id;
end;
$$;

create or replace function public.vault_stats()
returns jsonb
language sql stable security invoker set search_path = '' set enable_nestloop = off
as $$
  with live as (select * from public.documents d where d.deleted_at is null)
  select jsonb_build_object(
    'documents',   (select count(*) from live),
    'favorites',   (select count(*) from live where is_favorite),
    'expiring',    (select count(*) from live where expires_at >= now() and expires_at < now() + interval '30 days'),
    'overdue',     (select count(*) from live where expires_at < now()),
    'added_30d',   (select count(*) from live where created_at > now() - interval '30 days'),
    'unread_text', (select count(*) from live l where not exists
                      (select 1 from public.document_contents c where c.document_id = l.id)),
    'trashed',     (select count(*) from public.documents d where d.deleted_at is not null),
    'by_category', (select coalesce(jsonb_object_agg(category, n), '{}') from (select category, count(*) n from live group by 1) s),
    'by_folder',   (select coalesce(jsonb_object_agg(folder_id, n), '{}') from (select folder_id, count(*) n from live where folder_id is not null group by 1) s),
    'tags',        (select coalesce(jsonb_agg(jsonb_build_object('tag', tag, 'count', n) order by n desc, tag), '[]')
                      from (select unnest(tags) tag, count(*) n from live group by 1 order by 2 desc, 1 limit 50) s),
    'bytes_current',  (select coalesce(sum(file_size), 0) from live),
    'bytes_trash',    (select coalesce(sum(v.file_size), 0) from public.document_versions v
                         join public.documents d on d.id = v.document_id where d.deleted_at is not null),
    'bytes_versions', (select coalesce(sum(v.file_size), 0) from public.document_versions v
                         join live d on d.id = v.document_id where d.current_version <> v.version_number)
  );
$$;

create or replace function public.storage_usage()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare v_user uuid := private.require_user();
begin
  return jsonb_build_object('used', private.storage_used(v_user), 'quota', private.quota_bytes(v_user));
end;
$$;

-- Exact copies share a hash; near copies share most of their text signature.
create or replace function public.find_similar_documents(p_document_id uuid)
returns table (id uuid, title text, kind text, similarity real)
language sql stable security invoker set search_path = '' set enable_nestloop = off
as $$
  with me as (
    select d.id, d.content_hash, c.signature
    from public.documents d left join public.document_contents c on c.document_id = d.id
    where d.id = p_document_id
  ), scored as (
    select d.id, d.title,
           me.content_hash is not null and d.content_hash = me.content_hash as exact,
           case when me.signature is not null and c.signature is not null then
             (select count(*) from generate_subscripts(me.signature, 1) i where me.signature[i] = c.signature[i])::real / 64
           end as overlap
    from me
    join public.documents d on d.id <> me.id and d.deleted_at is null
    left join public.document_contents c on c.document_id = d.id
  )
  select s.id, s.title, case when s.exact then 'exact' else 'near' end,
         case when s.exact then 1::real else s.overlap end
  from scored s
  where s.exact or s.overlap >= 0.6
  order by 4 desc, 2
  limit 20;
$$;

-- Files left behind when a browser closed between upload and record.
create or replace function public.list_orphaned_files()
returns setof text
language plpgsql stable security definer set search_path = ''
as $$
declare v_user uuid := private.require_user();
begin
  return query
  select o.name from storage.objects o
  where o.bucket_id = 'documents'
    and o.name collate "C" >= v_user::text || '/' and o.name collate "C" < v_user::text || '0'
    and o.created_at < now() - interval '24 hours'
    and not exists (select 1 from public.document_versions v where v.storage_path = o.name)
    and not exists (select 1 from public.documents d where d.storage_path = o.name)
  limit 100;
end;
$$;

-- ---------------------------------------------------------------------------
-- Sessions
-- ---------------------------------------------------------------------------

create or replace function public.list_my_sessions()
returns table (id uuid, created_at timestamptz, last_active_at timestamptz, user_agent text, is_current boolean)
language plpgsql stable security definer set search_path = ''
as $$
declare v_user uuid := private.require_user();
begin
  return query
  select s.id, s.created_at, greatest(s.created_at, s.updated_at, s.refreshed_at at time zone 'UTC'),
         s.user_agent, s.id::text = (auth.jwt() ->> 'session_id')
  from auth.sessions s
  where s.user_id = v_user and (s.not_after is null or s.not_after > now())
  order by 5 desc, 3 desc;
end;
$$;

create or replace function public.revoke_my_session(p_session_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare v_user uuid := private.require_user();
begin
  delete from auth.sessions s where s.id = p_session_id and s.user_id = v_user;
end;
$$;

-- ---------------------------------------------------------------------------
-- Access tokens for assistants (JARVIS)
-- ---------------------------------------------------------------------------

create table if not exists public.api_tokens (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  name         text not null check (char_length(btrim(name)) between 1 and 60),
  token_hash   text not null unique,
  token_prefix text not null,
  scopes       text[] not null,
  expires_at   timestamptz not null,
  revoked_at   timestamptz,
  last_used_at timestamptz,
  created_at   timestamptz not null default now(),
  constraint api_tokens_scopes_valid check (cardinality(scopes) > 0 and scopes <@ array[
    'documents:read', 'documents:content', 'documents:write', 'documents:organize',
    'reminders:read', 'reminders:write'
  ])
);
create index if not exists api_tokens_user_idx on public.api_tokens (user_id, created_at desc);

create or replace function public.create_api_token(p_name text, p_scopes text[], p_expires_at timestamptz)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_user  uuid := private.require_user();
  v_token text := 'dn_' || encode(extensions.gen_random_bytes(32), 'hex');
  v_id    uuid;
begin
  if p_expires_at is null or p_expires_at <= now() or p_expires_at > now() + interval '366 days' then
    raise exception 'invalid_expiry' using errcode = '22023';
  end if;
  if (select count(*) from public.api_tokens t
      where t.user_id = v_user and t.revoked_at is null and t.expires_at > now()) >= 10 then
    raise exception 'too_many_tokens' using errcode = '54000';
  end if;
  insert into public.api_tokens (user_id, name, token_hash, token_prefix, scopes, expires_at)
  values (v_user, btrim(p_name), encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), left(v_token, 9),
          array(select distinct unnest(p_scopes) order by 1), p_expires_at)
  returning id into v_id;
  perform private.log_activity(v_user, null, 'token.created', jsonb_build_object('name', btrim(p_name), 'scopes', to_jsonb(p_scopes)));
  return jsonb_build_object('id', v_id, 'token', v_token);
end;
$$;

create or replace function public.revoke_api_token(p_token_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_user uuid := private.require_user();
  v_name text;
begin
  update public.api_tokens t set revoked_at = now()
  where t.id = p_token_id and t.user_id = v_user and t.revoked_at is null
  returning t.name into v_name;
  if v_name is not null then
    perform private.log_activity(v_user, null, 'token.revoked', jsonb_build_object('name', v_name));
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------

alter table public.folders           enable row level security;
alter table public.document_versions enable row level security;
alter table public.document_contents enable row level security;
alter table public.activity_log      enable row level security;
alter table public.document_shares   enable row level security;
alter table public.api_tokens        enable row level security;
alter table private.user_limits      enable row level security;
alter table private.rate_limits      enable row level security;

revoke all on public.folders, public.document_versions, public.document_contents, public.activity_log,
              public.document_shares, public.api_tokens from anon, authenticated;
revoke all on private.user_limits, private.rate_limits from public, anon, authenticated;

grant select, insert, delete on public.folders to authenticated;
grant update (name, parent_id) on public.folders to authenticated;
grant select on public.document_versions, public.activity_log to authenticated;
grant select, insert, update, delete on public.document_contents to authenticated;
-- Hashes stay server side.
grant select (id, user_id, document_id, label, allow_download, max_views, view_count, expires_at, revoked_at,
              last_viewed_at, created_at) on public.document_shares to authenticated;
grant select (id, user_id, name, token_prefix, scopes, expires_at, revoked_at, last_used_at, created_at)
  on public.api_tokens to authenticated;

do $$
declare
  t text;
begin
  foreach t in array array['folders', 'document_versions', 'document_contents', 'activity_log',
                           'document_shares', 'api_tokens'] loop
    execute format('drop policy if exists %I on public.%I', t || '_select_own', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select auth.uid()) = user_id)',
                   t || '_select_own', t);
  end loop;
  foreach t in array array['folders', 'document_contents'] loop
    execute format('drop policy if exists %I on public.%I', t || '_insert_own', t);
    execute format('create policy %I on public.%I for insert to authenticated with check ((select auth.uid()) = user_id)',
                   t || '_insert_own', t);
    execute format('drop policy if exists %I on public.%I', t || '_update_own', t);
    execute format('create policy %I on public.%I for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id)',
                   t || '_update_own', t);
    execute format('drop policy if exists %I on public.%I', t || '_delete_own', t);
    execute format('create policy %I on public.%I for delete to authenticated using ((select auth.uid()) = user_id)',
                   t || '_delete_own', t);
  end loop;
  -- Second factor, enforced in the database.
  foreach t in array array['documents', 'folders', 'document_versions', 'document_contents', 'activity_log',
                           'document_shares', 'api_tokens', 'notification_preferences', 'reminder_log'] loop
    execute format('drop policy if exists %I on public.%I', t || '_mfa', t);
    execute format('create policy %I on public.%I as restrictive for all to authenticated using ((select private.session_is_allowed())) with check ((select private.session_is_allowed()))',
                   t || '_mfa', t);
  end loop;
end;
$$;

drop policy if exists "documents_storage_mfa" on storage.objects;
create policy "documents_storage_mfa" on storage.objects as restrictive
  for all to authenticated
  using (bucket_id <> 'documents' or (select private.session_is_allowed()))
  with check (bucket_id <> 'documents' or (select private.session_is_allowed()));

drop policy if exists "documents_storage_quota" on storage.objects;
create policy "documents_storage_quota" on storage.objects as restrictive
  for insert to authenticated
  with check (bucket_id <> 'documents' or (select private.within_quota()));

-- ---------------------------------------------------------------------------
-- Function privileges
-- ---------------------------------------------------------------------------

revoke execute on all functions in schema private from public, anon, authenticated;
-- Evaluated inside policies as the calling role.
grant execute on function private.session_is_allowed(), private.within_quota() to authenticated;

do $$
declare f text;
begin
  foreach f in array array[
    'public.add_document_version(uuid, text, text, text, text)',
    'public.restore_document_version(uuid, integer)',
    'public.delete_document_version(uuid, integer)',
    'public.log_account_event(text)',
    'public.create_share(uuid, timestamptz, boolean, integer, text, text)',
    'public.revoke_share(uuid)',
    'public.search_documents(text, uuid, boolean, text, text[], boolean, text, text, timestamptz, timestamptz, timestamptz, timestamptz, boolean, text, integer, integer)',
    'public.vault_stats()', 'public.storage_usage()', 'public.find_similar_documents(uuid)',
    'public.list_orphaned_files()', 'public.list_my_sessions()', 'public.revoke_my_session(uuid)',
    'public.create_api_token(text, text[], timestamptz)', 'public.revoke_api_token(uuid)'
  ] loop
    execute 'revoke execute on function ' || f || ' from public, anon';
    execute 'grant execute on function ' || f || ' to authenticated';
  end loop;
  foreach f in array array[
    'public.consume_rate_limit(text, integer, integer)',
    'public.resolve_share(text, text, boolean)'
  ] loop
    execute 'revoke execute on function ' || f || ' from public, anon, authenticated';
    execute 'grant execute on function ' || f || ' to service_role';
  end loop;
end;
$$;

-- Fill the search vector for documents that already exist, without making them
-- look freshly edited.
alter table public.documents disable trigger documents_set_updated_at;
update public.documents set title = title where search is null;
alter table public.documents enable trigger documents_set_updated_at;
