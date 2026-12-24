-- Search could not find numbers written with dashes or slashes. To undo, run the
-- search_documents definition from 20261222100000_phase7_workspace.sql again.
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
    select to_tsquery('english', string_agg(case when t ~ '^[0-9]+$' then format('(%s:* | ''-%s'':*)', t, t) else t || ':*' end, ' & ')) into v_tsq
    from unnest(string_to_array(v_clean, ' ')) t;
    -- A number such as TEST-000-111 or 01/02/2027 is indexed as the parser reads
    -- it ('-111', '01/02/2027'), not as the bare words above. Also match the
    -- query read the same way as the paper.
    v_tsq := v_tsq || plainto_tsquery('english', p_query);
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
