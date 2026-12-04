-- Fast, smart, RLS-safe search across ProInk Studio tables (studio_* only).
-- Uses pg_trgm + unaccent + weighted tsvector (simple + english) with GIN indexes.

create extension if not exists pg_trgm with schema extensions;
create extension if not exists unaccent with schema extensions;

create or replace function studio_private.normalize_text(input text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select lower(extensions.unaccent('extensions.unaccent'::regdictionary, coalesce(input, '')))
$$;

create or replace function studio_private.extract_chat_text(p_messages jsonb)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select left(
    coalesce(
      (
        select string_agg(chunk, E'\n')
        from (
          select extracted.chunk
          from jsonb_array_elements(
            case when jsonb_typeof(p_messages) = 'array' then p_messages else '[]'::jsonb end
          ) with ordinality as m(val, m_ord)
          cross join lateral (
            select
              case
                when p->>'type' = 'text' then nullif(btrim(p->>'text'), '')
                when p->>'type' = 'file' then nullif(btrim(p->>'filename'), '')
                else null
              end as chunk,
              p_ord
            from jsonb_array_elements(
              case when jsonb_typeof(m.val->'parts') = 'array' then m.val->'parts' else '[]'::jsonb end
            ) with ordinality as p_row(p, p_ord)
            union all
            select
              nullif(btrim(m.val->>'content'), '') as chunk,
              0::bigint as p_ord
            where jsonb_typeof(m.val->'content') = 'string'
              and (m.val->'parts' is null or jsonb_typeof(m.val->'parts') <> 'array')
          ) extracted
          where extracted.chunk is not null
          order by m.m_ord, extracted.p_ord
        ) ordered_chunks
      ),
      ''
    ),
    60000
  )
$$;

create or replace function studio_private.build_prefix_tsquery(p_norm text)
returns tsquery
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case
    when p_norm is null or btrim(p_norm) = '' then null::tsquery
    else (
      select to_tsquery('simple', string_agg(tok || ':*', ' & '))
      from (
        select distinct m[1] as tok
        from regexp_matches(p_norm, '[[:alnum:]]+', 'g') as m
        where length(m[1]) > 0
        limit 12
      ) tokens
    )
  end
$$;

create or replace function studio_private.extract_snippet(p_text text, p_norm_query text)
returns text
language plpgsql
immutable
parallel safe
set search_path = ''
as $$
declare
  v_clean text;
  v_norm_text text;
  v_pos integer := 0;
  v_tok text;
  v_start integer;
  v_slice text;
begin
  if p_text is null or btrim(p_text) = '' or p_norm_query is null or btrim(p_norm_query) = '' then
    return '';
  end if;

  v_clean := regexp_replace(p_text, E'[\\r\\n\\t]+', ' ', 'g');
  v_clean := regexp_replace(v_clean, E' {2,}', ' ', 'g');
  v_norm_text := studio_private.normalize_text(v_clean);

  v_pos := strpos(v_norm_text, p_norm_query);
  if v_pos = 0 then
    for v_tok in
      select m[1]
      from regexp_matches(p_norm_query, '[[:alnum:]]+', 'g') as m
      where length(m[1]) >= 2
      order by length(m[1]) desc
      limit 6
    loop
      v_pos := strpos(v_norm_text, v_tok);
      exit when v_pos > 0;
    end loop;
  end if;

  if v_pos = 0 then
    return '';
  end if;

  v_start := greatest(1, v_pos - 48);
  v_slice := btrim(substr(v_clean, v_start, 150));
  if v_start > 1 then
    v_slice := '…' || v_slice;
  end if;
  if v_start + 150 <= length(v_clean) then
    v_slice := v_slice || '…';
  end if;
  return v_slice;
end;
$$;

alter table public.studio_chats
  add column if not exists search_text text not null default '',
  add column if not exists search_tsv tsvector;

create or replace function studio_private.refresh_chat_search()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.search_text := studio_private.extract_chat_text(new.messages);
  new.search_tsv :=
    setweight(to_tsvector('simple', studio_private.normalize_text(new.title)), 'A') ||
    setweight(to_tsvector('english', studio_private.normalize_text(new.title)), 'A') ||
    setweight(to_tsvector('simple', studio_private.normalize_text(new.search_text)), 'B') ||
    setweight(to_tsvector('english', studio_private.normalize_text(new.search_text)), 'C');
  return new;
end;
$$;

create or replace trigger studio_chats_z_refresh_search
  before insert or update of title, messages on public.studio_chats
  for each row execute function studio_private.refresh_chat_search();

update public.studio_chats
set search_text = studio_private.extract_chat_text(messages),
    search_tsv =
      setweight(to_tsvector('simple', studio_private.normalize_text(title)), 'A') ||
      setweight(to_tsvector('english', studio_private.normalize_text(title)), 'A') ||
      setweight(to_tsvector('simple', studio_private.normalize_text(studio_private.extract_chat_text(messages))), 'B') ||
      setweight(to_tsvector('english', studio_private.normalize_text(studio_private.extract_chat_text(messages))), 'C')
where search_tsv is null;

create index if not exists studio_chats_search_tsv_idx on public.studio_chats using gin (search_tsv);
create index if not exists studio_chats_title_trgm_idx on public.studio_chats using gin (studio_private.normalize_text(title) extensions.gin_trgm_ops);
create index if not exists studio_chats_updated_idx on public.studio_chats (updated_at desc);

create index if not exists studio_projects_client_id_idx on public.studio_projects (client_id);
create index if not exists studio_projects_client_name_trgm_idx on public.studio_projects using gin (studio_private.normalize_text(client_name) extensions.gin_trgm_ops);

create index if not exists studio_clients_name_trgm_idx on public.studio_clients using gin (studio_private.normalize_text(name) extensions.gin_trgm_ops);
create index if not exists studio_client_contacts_client_id_idx on public.studio_client_contacts (client_id);
create index if not exists studio_client_locations_client_id_idx on public.studio_client_locations (client_id);

create index if not exists studio_quotations_project_id_idx on public.studio_quotations (project_id);
create index if not exists studio_quotations_issued_idx on public.studio_quotations (issued_at desc nulls last, created_at desc);
create index if not exists studio_quotations_search_trgm_idx
  on public.studio_quotations using gin (
    studio_private.normalize_text(coalesce(ref, '') || ' ' || title || ' ' || client_name || ' ' || notes)
    extensions.gin_trgm_ops
  );

create index if not exists studio_materials_name_trgm_idx on public.studio_materials using gin (studio_private.normalize_text(name) extensions.gin_trgm_ops);
create index if not exists studio_price_items_name_trgm_idx on public.studio_price_items using gin (studio_private.normalize_text(name || ' ' || "group") extensions.gin_trgm_ops);

revoke all on function studio_private.normalize_text(text) from public, anon;
revoke all on function studio_private.extract_chat_text(jsonb) from public, anon;
revoke all on function studio_private.build_prefix_tsquery(text) from public, anon;
revoke all on function studio_private.extract_snippet(text, text) from public, anon;
revoke all on function studio_private.refresh_chat_search() from public, anon;

grant execute on function studio_private.normalize_text(text) to authenticated;
grant execute on function studio_private.extract_chat_text(jsonb) to authenticated;
grant execute on function studio_private.build_prefix_tsquery(text) to authenticated;
grant execute on function studio_private.extract_snippet(text, text) to authenticated;
grant execute on function studio_private.refresh_chat_search() to authenticated;

create or replace function public.studio_search(
  p_query text default '',
  p_scope text default 'all',
  p_client text default null,
  p_limit integer default 24
)
returns table (
  kind text,
  id text,
  title text,
  subtitle text,
  snippet text,
  meta jsonb,
  updated_at timestamptz,
  rank real
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_raw text := btrim(left(coalesce(p_query, ''), 200));
  v_norm text := studio_private.normalize_text(v_raw);
  v_like text := '%' || replace(replace(replace(v_norm, E'\\', E'\\\\'), '%', E'\\%'), '_', E'\\_') || '%';
  v_prefix text := replace(replace(replace(v_norm, E'\\', E'\\\\'), '%', E'\\%'), '_', E'\\_') || '%';
  v_single_word boolean := position(' ' in v_norm) = 0;
  v_tsq_simple tsquery := studio_private.build_prefix_tsquery(v_norm);
  v_tsq_en tsquery := case when v_norm = '' then null::tsquery else websearch_to_tsquery('english', v_norm) end;
  v_scope text := case when p_scope in ('all', 'chats', 'clients', 'quotations', 'materials') then p_scope else 'all' end;
  v_client text := nullif(studio_private.normalize_text(btrim(coalesce(p_client, ''))), '');
  v_limit integer := greatest(1, least(coalesce(p_limit, 24), 50));
  v_chat_cap integer := case when v_scope = 'all' then (case when v_client is not null then 16 when v_norm = '' then 8 else 12 end) else v_limit end;
  v_client_cap integer := case when v_scope = 'all' then (case when v_client is not null or v_norm = '' then 0 else 6 end) else v_limit end;
  v_quote_cap integer := case when v_scope = 'all' then (case when v_client is not null then 10 when v_norm = '' then 3 else 6 end) else v_limit end;
  v_mat_cap integer := case when v_scope = 'all' then (case when v_norm = '' or v_client is not null then 0 else 6 end) else v_limit end;
begin
  return query
  with
  chat_hits as (
    select
      'chat'::text as kind,
      c.id::text as id,
      coalesce(nullif(btrim(c.title), ''), nullif(btrim(p.title), ''), 'Untitled chat') as title,
      coalesce(nullif(btrim(p.client_name), ''), '') as subtitle,
      case
        when v_norm = '' then ''
        else studio_private.extract_snippet(c.search_text, v_norm)
      end as snippet,
      jsonb_build_object(
        'projectId', p.id,
        'clientName', coalesce(p.client_name, ''),
        'mode', c.mode,
        'messageCount', case when jsonb_typeof(c.messages) = 'array' then jsonb_array_length(c.messages) else 0 end
      ) as meta,
      c.updated_at,
      (
        case
          when v_norm = '' then
            (case when jsonb_typeof(c.messages) = 'array' and jsonb_array_length(c.messages) > 0 then 1.0 else 0.1 end)
          else
            (case when studio_private.normalize_text(c.title) like v_prefix then 5.0 else 0.0 end) +
            (case when studio_private.normalize_text(c.title) like v_like then 3.0 else 0.0 end) +
            (case when studio_private.normalize_text(p.client_name) like v_prefix then 2.6 else 0.0 end) +
            (case when studio_private.normalize_text(p.client_name) like v_like then 1.8 else 0.0 end) +
            (case when v_tsq_simple is not null and c.search_tsv @@ v_tsq_simple then ts_rank_cd(c.search_tsv, v_tsq_simple) * 4.0 else 0.0 end) +
            (case when v_tsq_en is not null and c.search_tsv @@ v_tsq_en then ts_rank_cd(c.search_tsv, v_tsq_en) * 2.5 else 0.0 end) +
            (case when v_single_word and length(v_norm) >= 3 then extensions.word_similarity(v_norm, studio_private.normalize_text(c.title || ' ' || p.client_name)) * 2.0 else 0.0 end) +
            (case when studio_private.normalize_text(c.search_text) like v_like then 1.0 else 0.0 end)
        end
        + 0.15 / (1.0 + greatest(0.0, extract(epoch from (now() - c.updated_at)) / 2592000.0))
      )::real as rank
    from public.studio_chats c
    join public.studio_projects p on p.id = c.project_id
    where (v_scope in ('all', 'chats'))
      and (v_client is null or studio_private.normalize_text(p.client_name) = v_client)
      and (
        v_norm = ''
        or (v_tsq_simple is not null and c.search_tsv @@ v_tsq_simple)
        or (v_tsq_en is not null and c.search_tsv @@ v_tsq_en)
        or studio_private.normalize_text(c.title) like v_like
        or studio_private.normalize_text(p.client_name) like v_like
        or studio_private.normalize_text(c.search_text) like v_like
        or (v_single_word and length(v_norm) >= 3 and extensions.word_similarity(v_norm, studio_private.normalize_text(c.title || ' ' || p.client_name)) >= 0.4)
      )
    order by rank desc, c.updated_at desc
    limit v_chat_cap
  ),
  client_rows as (
    select
      cl.id,
      cl.name,
      cl.created_at,
      coalesce((
        select count(*)::integer
        from public.studio_projects pr
        where pr.client_id = cl.id
           or studio_private.normalize_text(pr.client_name) = studio_private.normalize_text(cl.name)
      ), 0) as chat_count,
      coalesce((
        select count(*)::integer from public.studio_client_contacts ct where ct.client_id = cl.id
      ), 0) as contact_count,
      coalesce((
        select count(*)::integer from public.studio_client_locations loc where loc.client_id = cl.id
      ), 0) as location_count,
      coalesce((
        select string_agg(
          btrim(concat_ws(' ', ct.name, ct.role, ct.phone, ct.email)),
          ' · '
        )
        from public.studio_client_contacts ct
        where ct.client_id = cl.id
      ), '') as contacts_blob,
      coalesce((
        select string_agg(
          btrim(concat_ws(' ', loc.place, loc.spot)),
          ' · '
        )
        from public.studio_client_locations loc
        where loc.client_id = cl.id
      ), '') as locations_blob
    from public.studio_clients cl
    where (v_scope in ('all', 'clients'))
      and v_client_cap > 0
      and v_client is null
  ),
  client_hits as (
    select
      'client'::text as kind,
      cr.id::text as id,
      cr.name as title,
      btrim(
        concat_ws(
          ' · ',
          case when cr.chat_count > 0 then cr.chat_count || case when cr.chat_count = 1 then ' chat' else ' chats' end else null end,
          case when cr.contact_count > 0 then cr.contact_count || case when cr.contact_count = 1 then ' contact' else ' contacts' end else null end,
          case when cr.location_count > 0 then cr.location_count || case when cr.location_count = 1 then ' location' else ' locations' end else null end
        )
      ) as subtitle,
      case
        when v_norm = '' then coalesce(left(nullif(concat_ws(' · ', nullif(cr.locations_blob, ''), nullif(cr.contacts_blob, '')), ''), 120), '')
        else coalesce(
          nullif(studio_private.extract_snippet(cr.contacts_blob, v_norm), ''),
          nullif(studio_private.extract_snippet(cr.locations_blob, v_norm), ''),
          ''
        )
      end as snippet,
      jsonb_build_object(
        'chatCount', cr.chat_count,
        'contactCount', cr.contact_count,
        'locationCount', cr.location_count
      ) as meta,
      cr.created_at as updated_at,
      (
        case
          when v_norm = '' then 0.5 + least(cr.chat_count, 10) * 0.05
          else
            (case when studio_private.normalize_text(cr.name) = v_norm then 7.0 else 0.0 end) +
            (case when studio_private.normalize_text(cr.name) like v_prefix then 5.2 else 0.0 end) +
            (case when studio_private.normalize_text(cr.name) like v_like then 3.2 else 0.0 end) +
            (case when studio_private.normalize_text(cr.contacts_blob || ' ' || cr.locations_blob) like v_like then 2.0 else 0.0 end) +
            (case when v_tsq_simple is not null and to_tsvector('simple', studio_private.normalize_text(cr.name || ' ' || cr.contacts_blob || ' ' || cr.locations_blob)) @@ v_tsq_simple then 3.5 else 0.0 end) +
            (case when v_single_word and length(v_norm) >= 3 then extensions.word_similarity(v_norm, studio_private.normalize_text(cr.name || ' ' || cr.contacts_blob || ' ' || cr.locations_blob)) * 2.2 else 0.0 end)
        end
      )::real as rank
    from client_rows cr
    where v_norm = ''
      or studio_private.normalize_text(cr.name) like v_like
      or studio_private.normalize_text(cr.contacts_blob) like v_like
      or studio_private.normalize_text(cr.locations_blob) like v_like
      or (v_tsq_simple is not null and to_tsvector('simple', studio_private.normalize_text(cr.name || ' ' || cr.contacts_blob || ' ' || cr.locations_blob)) @@ v_tsq_simple)
      or (v_single_word and length(v_norm) >= 3 and extensions.word_similarity(v_norm, studio_private.normalize_text(cr.name || ' ' || cr.contacts_blob || ' ' || cr.locations_blob)) >= 0.4)
    order by rank desc, cr.name asc
    limit v_client_cap
  ),
  quote_rows as (
    select
      q.id,
      q.project_id,
      ch.id as chat_id,
      coalesce(nullif(btrim(q.ref), ''), 'Draft') as ref_label,
      q.revision,
      q.status,
      coalesce(nullif(btrim(q.title), ''), 'Quotation') as title,
      coalesce(nullif(btrim(q.client_name), ''), nullif(btrim(pr.client_name), ''), '') as client_name,
      q.grand_total_cents,
      q.currency,
      q.pdf_path,
      q.notes,
      coalesce(q.issued_at, q.created_at) as sort_at,
      coalesce((
        select string_agg(s.title, ' · ')
        from public.studio_quotation_sections s
        where s.quotation_id = q.id
      ), '') as sections_blob,
      coalesce((
        select string_agg(e.name, ' · ')
        from public.studio_quotation_elements e
        where e.quotation_id = q.id
      ), '') as elements_blob
    from public.studio_quotations q
    left join public.studio_projects pr on pr.id = q.project_id
    left join public.studio_chats ch on ch.project_id = q.project_id
    where (v_scope in ('all', 'quotations'))
      and (
        v_client is null
        or studio_private.normalize_text(coalesce(nullif(btrim(q.client_name), ''), nullif(btrim(pr.client_name), ''), '')) = v_client
      )
  ),
  quote_hits as (
    select
      'quotation'::text as kind,
      qr.id::text as id,
      case when qr.revision > 1 then qr.ref_label || ' rev ' || qr.revision else qr.ref_label end || ' · ' || qr.title as title,
      qr.client_name as subtitle,
      case
        when v_norm = '' then coalesce(left(nullif(qr.sections_blob, ''), 120), '')
        else coalesce(
          nullif(studio_private.extract_snippet(qr.sections_blob, v_norm), ''),
          nullif(studio_private.extract_snippet(qr.elements_blob, v_norm), ''),
          nullif(studio_private.extract_snippet(qr.notes, v_norm), ''),
          ''
        )
      end as snippet,
      jsonb_build_object(
        'ref', qr.ref_label,
        'revision', qr.revision,
        'status', qr.status,
        'clientName', qr.client_name,
        'grandTotalCents', qr.grand_total_cents,
        'currency', qr.currency,
        'projectId', qr.project_id,
        'chatId', qr.chat_id,
        'pdfPath', qr.pdf_path
      ) as meta,
      qr.sort_at as updated_at,
      (
        case
          when v_norm = '' then 0.6
          else
            (case when studio_private.normalize_text(qr.ref_label) = v_norm then 8.0 else 0.0 end) +
            (case when studio_private.normalize_text(qr.ref_label) like v_prefix then 6.0 else 0.0 end) +
            (case when studio_private.normalize_text(qr.ref_label) like v_like then 4.5 else 0.0 end) +
            (case when studio_private.normalize_text(qr.title) like v_like then 3.2 else 0.0 end) +
            (case when studio_private.normalize_text(qr.client_name) like v_like then 2.4 else 0.0 end) +
            (case when studio_private.normalize_text(qr.status) = v_norm then 2.0 else 0.0 end) +
            (case when v_tsq_simple is not null and to_tsvector('simple', studio_private.normalize_text(qr.ref_label || ' ' || qr.title || ' ' || qr.client_name || ' ' || qr.sections_blob || ' ' || qr.elements_blob)) @@ v_tsq_simple then 3.5 else 0.0 end) +
            (case when studio_private.normalize_text(qr.sections_blob || ' ' || qr.elements_blob || ' ' || qr.notes) like v_like then 1.5 else 0.0 end) +
            (case when v_single_word and length(v_norm) >= 3 then extensions.word_similarity(v_norm, studio_private.normalize_text(qr.ref_label || ' ' || qr.title || ' ' || qr.client_name)) * 2.0 else 0.0 end)
        end
        + 0.15 / (1.0 + greatest(0.0, extract(epoch from (now() - qr.sort_at)) / 2592000.0))
      )::real as rank
    from quote_rows qr
    where v_norm = ''
      or studio_private.normalize_text(qr.ref_label) like v_like
      or studio_private.normalize_text(qr.title) like v_like
      or studio_private.normalize_text(qr.client_name) like v_like
      or studio_private.normalize_text(qr.status) = v_norm
      or studio_private.normalize_text(qr.notes) like v_like
      or studio_private.normalize_text(qr.sections_blob) like v_like
      or studio_private.normalize_text(qr.elements_blob) like v_like
      or (v_tsq_simple is not null and to_tsvector('simple', studio_private.normalize_text(qr.ref_label || ' ' || qr.title || ' ' || qr.client_name || ' ' || qr.sections_blob || ' ' || qr.elements_blob)) @@ v_tsq_simple)
      or (v_single_word and length(v_norm) >= 3 and extensions.word_similarity(v_norm, studio_private.normalize_text(qr.ref_label || ' ' || qr.title || ' ' || qr.client_name)) >= 0.4)
    order by rank desc, qr.sort_at desc
    limit v_quote_cap
  ),
  material_hits as (
    select *
    from (
      select
        'material'::text as kind,
        'board:' || m.id as id,
        m.name as title,
        btrim(concat_ws(
          ' · ',
          case when m.unit = 'board' and m.board_width_mm is not null and m.board_height_mm is not null
            then m.board_width_mm::text || '×' || m.board_height_mm::text || ' mm'
            else m.unit
          end,
          case when m.thickness_mm is not null then m.thickness_mm::text || ' mm' else null end
        )) as subtitle,
        ''::text as snippet,
        jsonb_build_object(
          'itemType', 'board',
          'unit', m.unit,
          'priceCents', m.price_cents,
          'piece', m.piece,
          'thicknessMm', m.thickness_mm,
          'boardWidthMm', m.board_width_mm,
          'boardHeightMm', m.board_height_mm
        ) as meta,
        m.updated_at,
        (
          case
            when v_norm = '' then 0.5
            else
              (case when studio_private.normalize_text(m.name) like v_prefix then 4.8 else 0.0 end) +
              (case when studio_private.normalize_text(m.name) like v_like then 3.2 else 0.0 end) +
              (case when v_tsq_simple is not null and to_tsvector(
                'simple',
                studio_private.normalize_text(
                  m.name || ' ' || coalesce(m.piece, '') || ' ' ||
                  coalesce(m.thickness_mm::text || ' mm', '') || ' ' ||
                  coalesce(m.thickness_mm::text || 'mm', '') || ' ' ||
                  coalesce(m.board_width_mm::text || ' ' || m.board_height_mm::text, '')
                )
              ) @@ v_tsq_simple then 4.5 else 0.0 end) +
              (case when v_single_word and length(v_norm) >= 3 then extensions.word_similarity(v_norm, studio_private.normalize_text(m.name)) * 2.0 else 0.0 end)
          end
        )::real as rank
      from public.studio_materials m
      where v_mat_cap > 0
        and v_client is null
        and (
          v_norm = ''
          or studio_private.normalize_text(
            m.name || ' ' || coalesce(m.piece, '') || ' ' || m.unit || ' ' ||
            coalesce(m.thickness_mm::text || 'mm', '') || ' ' ||
            coalesce(m.board_width_mm::text || 'x' || m.board_height_mm::text, '')
          ) like v_like
          or (
            v_tsq_simple is not null and to_tsvector(
              'simple',
              studio_private.normalize_text(
                m.name || ' ' || coalesce(m.piece, '') || ' ' ||
                coalesce(m.thickness_mm::text || ' mm', '') || ' ' ||
                coalesce(m.thickness_mm::text || 'mm', '') || ' ' ||
                coalesce(m.board_width_mm::text || ' ' || m.board_height_mm::text, '')
              )
            ) @@ v_tsq_simple
          )
          or (v_single_word and length(v_norm) >= 3 and extensions.word_similarity(v_norm, studio_private.normalize_text(m.name)) >= 0.4)
        )
      union all
      select
        'material'::text as kind,
        'item:' || it.id as id,
        it.name as title,
        btrim(concat_ws(' · ', initcap(it."group"), it.unit)) as subtitle,
        ''::text as snippet,
        jsonb_build_object(
          'itemType', 'item',
          'unit', it.unit,
          'priceCents', it.price_cents,
          'group', it."group"
        ) as meta,
        it.updated_at,
        (
          case
            when v_norm = '' then 0.45
            else
              (case when studio_private.normalize_text(it.name) like v_prefix then 4.5 else 0.0 end) +
              (case when studio_private.normalize_text(it.name) like v_like then 3.0 else 0.0 end) +
              (case when studio_private.normalize_text(it."group") like v_like then 1.4 else 0.0 end) +
              (case when v_tsq_simple is not null and to_tsvector(
                'simple',
                studio_private.normalize_text(it.name || ' ' || it."group" || ' ' || it.unit)
              ) @@ v_tsq_simple then 4.2 else 0.0 end) +
              (case when v_single_word and length(v_norm) >= 3 then extensions.word_similarity(v_norm, studio_private.normalize_text(it.name || ' ' || it."group")) * 2.0 else 0.0 end)
          end
        )::real as rank
      from public.studio_price_items it
      where v_mat_cap > 0
        and v_client is null
        and (
          v_norm = ''
          or studio_private.normalize_text(it.name || ' ' || it."group" || ' ' || it.unit) like v_like
          or (
            v_tsq_simple is not null and to_tsvector(
              'simple',
              studio_private.normalize_text(it.name || ' ' || it."group" || ' ' || it.unit)
            ) @@ v_tsq_simple
          )
          or (v_single_word and length(v_norm) >= 3 and extensions.word_similarity(v_norm, studio_private.normalize_text(it.name || ' ' || it."group")) >= 0.4)
        )
    ) combined_materials
    order by rank desc, title asc
    limit v_mat_cap
  )
  select * from chat_hits
  union all
  select * from client_hits
  union all
  select * from quote_hits
  union all
  select * from material_hits
  order by rank desc, updated_at desc
  limit v_limit;
end;
$$;

revoke all on function public.studio_search(text, text, text, integer) from public, anon;
grant execute on function public.studio_search(text, text, text, integer) to authenticated;
