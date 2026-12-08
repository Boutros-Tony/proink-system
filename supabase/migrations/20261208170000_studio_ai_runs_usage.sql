-- Server-side Google Gemini spend tracking on public.studio_ai_runs:
-- adds per-chat linkage, cached/reasoning token breakdown, feature & skill tags,
-- image counts, query indexes, and a one-time Google-only backfill from stored chats.
-- Existing website tables are untouched; all objects are studio_* only.

alter table public.studio_ai_runs
  add column if not exists chat_id uuid references public.studio_chats (id) on delete set null,
  add column if not exists cached_input_tokens integer not null default 0,
  add column if not exists reasoning_tokens integer not null default 0,
  add column if not exists feature text not null default 'chat',
  add column if not exists skill text,
  add column if not exists images integer not null default 0;

create index if not exists studio_ai_runs_created_at_idx
  on public.studio_ai_runs (created_at desc);

create index if not exists studio_ai_runs_chat_created_idx
  on public.studio_ai_runs (chat_id, created_at desc)
  where chat_id is not null;

create index if not exists studio_ai_runs_provider_created_idx
  on public.studio_ai_runs (provider, created_at desc);

-- One-time Google Gemini backfill from stored chat message metadata (ignores Anthropic/OpenAI).
insert into public.studio_ai_runs (
  note_id,
  chat_id,
  project_id,
  mode,
  feature,
  skill,
  provider,
  model,
  cost_mills,
  counted,
  created_at
)
select
  coalesce(nullif(m.val->'metadata'->'spend'->>'id', ''), 'backfill:msg:' || c.id::text || ':' || m.ord::text) as note_id,
  c.id as chat_id,
  c.project_id,
  'chat' as mode,
  'chat' as feature,
  nullif(m.val->'metadata'->>'skill', '') as skill,
  'google' as provider,
  coalesce(nullif(m.val->'metadata'->'spend'->>'model', ''), 'gemini-4-neon') as model,
  greatest(0, round((m.val->'metadata'->'spend'->>'mills')::numeric)::integer) as cost_mills,
  true as counted,
  coalesce(c.updated_at, c.created_at, now()) as created_at
from public.studio_chats c,
lateral jsonb_array_elements(
  case when jsonb_typeof(c.messages) = 'array' then c.messages else '[]'::jsonb end
) with ordinality as m(val, ord)
where jsonb_typeof(m.val->'metadata'->'spend') = 'object'
  and m.val->'metadata'->'spend'->>'provider' = 'google'
  and (m.val->'metadata'->'spend'->>'mills') ~ '^[0-9]+(\.[0-9]+)?$'
  and (m.val->'metadata'->'spend'->>'mills')::numeric > 0
on conflict (note_id) do nothing;

-- One-time Google Gemini backfill from stored tool outputs (simulation, assemble, inspect).
insert into public.studio_ai_runs (
  note_id,
  chat_id,
  project_id,
  mode,
  feature,
  skill,
  provider,
  model,
  images,
  cost_mills,
  counted,
  created_at
)
select
  coalesce(
    nullif(p.val->'output'->'spend'->>'id', ''),
    'backfill:tool:' || c.id::text || ':' || m.ord::text || ':' || p.ord::text
  ) as note_id,
  c.id as chat_id,
  c.project_id,
  case p.val->>'type'
    when 'tool-generateStandImage' then 'simulation'
    when 'tool-assemble' then 'assemble'
    when 'tool-assembleSections' then 'assemble'
    when 'tool-inspect' then 'inspect'
    else 'chat'
  end as mode,
  case p.val->>'type'
    when 'tool-generateStandImage' then 'simulation'
    when 'tool-assemble' then 'assemble'
    when 'tool-assembleSections' then 'assemble'
    when 'tool-inspect' then 'inspect'
    else 'chat'
  end as feature,
  nullif(m.val->'metadata'->>'skill', '') as skill,
  'google' as provider,
  coalesce(nullif(p.val->'output'->'spend'->>'model', ''), 'gemini-4-neon') as model,
  case when p.val->>'type' = 'tool-generateStandImage' then 1 else 0 end as images,
  greatest(0, round((p.val->'output'->'spend'->>'mills')::numeric)::integer) as cost_mills,
  true as counted,
  coalesce(c.updated_at, c.created_at, now()) as created_at
from public.studio_chats c,
lateral jsonb_array_elements(
  case when jsonb_typeof(c.messages) = 'array' then c.messages else '[]'::jsonb end
) with ordinality as m(val, ord),
lateral jsonb_array_elements(
  case when jsonb_typeof(m.val->'parts') = 'array' then m.val->'parts' else '[]'::jsonb end
) with ordinality as p(val, ord)
where jsonb_typeof(p.val->'output') = 'object'
  and jsonb_typeof(p.val->'output'->'spend') = 'object'
  and p.val->'output'->'spend'->>'provider' = 'google'
  and (p.val->'output'->'spend'->>'mills') ~ '^[0-9]+(\.[0-9]+)?$'
  and (p.val->'output'->'spend'->>'mills')::numeric > 0
on conflict (note_id) do nothing;
