-- Fast studio loading:
-- 1. Lightweight sidebar list RPC (no full document/costing JSON blobs).
-- 2. Slim UI chat loader RPC (strips non-rendered providerMetadata / legacy output.document over the wire).
-- 3. Cleanup of untouched blank "New chat" rows and duplicate resultProviderMetadata / legacy output.document in stored messages.

create index if not exists studio_chats_updated_idx on public.studio_chats (updated_at desc);

create or replace function studio_private.slim_message_part(p jsonb, p_strip_provider_meta boolean default true)
returns jsonb
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case
    when p is null or jsonb_typeof(p) <> 'object' then p
    else (
      case
        when jsonb_typeof(p->'output') = 'object' and (p->'output') ? 'document' then
          jsonb_set(
            case
              when p_strip_provider_meta then p - 'callProviderMetadata' - 'resultProviderMetadata' - 'providerMetadata'
              else p - 'resultProviderMetadata'
            end,
            '{output}',
            (p->'output') - 'document'
          )
        else
          case
            when p_strip_provider_meta then p - 'callProviderMetadata' - 'resultProviderMetadata' - 'providerMetadata'
            else p - 'resultProviderMetadata'
          end
      end
    )
  end
$$;

create or replace function studio_private.slim_ui_messages(p_messages jsonb, p_strip_provider_meta boolean default true)
returns jsonb
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case
    when p_messages is null or jsonb_typeof(p_messages) <> 'array' then '[]'::jsonb
    else coalesce(
      (
        select jsonb_agg(
          case
            when jsonb_typeof(m.val) = 'object' and jsonb_typeof(m.val->'parts') = 'array' then
              jsonb_set(
                m.val,
                '{parts}',
                coalesce(
                  (
                    select jsonb_agg(studio_private.slim_message_part(p.val, p_strip_provider_meta) order by p.ord)
                    from jsonb_array_elements(m.val->'parts') with ordinality as p(val, ord)
                  ),
                  '[]'::jsonb
                )
              )
            else m.val
          end
          order by m.ord
        )
        from jsonb_array_elements(p_messages) with ordinality as m(val, ord)
      ),
      '[]'::jsonb
    )
  end
$$;

create or replace function public.studio_list_chats()
returns table (
  chat_id uuid,
  project_id uuid,
  title text,
  mode text,
  client_id uuid,
  client_name text,
  source_kind text,
  margin_percent numeric,
  simulation_path text,
  run_started_at timestamptz,
  updated_at timestamptz,
  has_price boolean,
  has_parts boolean,
  has_walls boolean,
  assembled boolean,
  part_count integer
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    c.id as chat_id,
    p.id as project_id,
    coalesce(nullif(c.title, ''), p.title, 'New chat') as title,
    c.mode,
    p.client_id,
    coalesce(p.client_name, '') as client_name,
    p.source_kind,
    p.margin_percent,
    p.simulation_path,
    c.run_started_at,
    coalesce(c.updated_at, p.updated_at) as updated_at,
    (
      (jsonb_typeof(p.costing->'extras') = 'array' and jsonb_array_length(p.costing->'extras') > 0)
      or (jsonb_typeof(p.document->'parts') = 'array' and jsonb_array_length(p.document->'parts') > 0)
      or exists (
        select 1
        from jsonb_array_elements(
          case when jsonb_typeof(p.document->'walls') = 'array' then p.document->'walls' else '[]'::jsonb end
        ) as w(val)
        where jsonb_typeof(w.val->'bays') = 'array' and jsonb_array_length(w.val->'bays') > 0
      )
    ) as has_price,
    (jsonb_typeof(p.document->'parts') = 'array' and jsonb_array_length(p.document->'parts') > 0) as has_parts,
    exists (
      select 1
      from jsonb_array_elements(
        case when jsonb_typeof(p.document->'walls') = 'array' then p.document->'walls' else '[]'::jsonb end
      ) as w(val)
      where jsonb_typeof(w.val->'bays') = 'array' and jsonb_array_length(w.val->'bays') > 0
    ) as has_walls,
    coalesce((p.document->>'assembled')::boolean, false) as assembled,
    case when jsonb_typeof(p.document->'parts') = 'array' then jsonb_array_length(p.document->'parts') else 0 end as part_count
  from public.studio_chats c
  join public.studio_projects p on p.id = c.project_id
  order by c.updated_at desc
$$;

create or replace function public.studio_load_chat(p_chat_id uuid)
returns table (
  chat_id uuid,
  project_id uuid,
  messages jsonb,
  run_started_at timestamptz,
  updated_at timestamptz
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    c.id as chat_id,
    c.project_id,
    studio_private.slim_ui_messages(c.messages, true) as messages,
    c.run_started_at,
    c.updated_at
  from public.studio_chats c
  where c.id = p_chat_id
$$;

revoke all on function studio_private.slim_message_part(jsonb, boolean) from public, anon;
revoke all on function studio_private.slim_ui_messages(jsonb, boolean) from public, anon;
revoke all on function public.studio_list_chats() from public, anon;
revoke all on function public.studio_load_chat(uuid) from public, anon;

grant execute on function studio_private.slim_message_part(jsonb, boolean) to authenticated;
grant execute on function studio_private.slim_ui_messages(jsonb, boolean) to authenticated;
grant execute on function public.studio_list_chats() to authenticated;
grant execute on function public.studio_load_chat(uuid) to authenticated;

-- Compact existing stored messages: drop duplicate resultProviderMetadata and legacy output.document snapshots
-- while preserving callProviderMetadata (needed for Gemini thought signatures on follow-up turns).
update public.studio_chats
set messages = studio_private.slim_ui_messages(messages, false)
where messages::text like '%"resultProviderMetadata"%'
   or messages::text like '%"document":%';
