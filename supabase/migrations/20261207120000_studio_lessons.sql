-- Workshop lessons & learned mistakes across past chats and clients (studio_lessons).
-- Keeps shop-wide rules and client-specific preferences/mistakes that the agent learns from.
-- Existing studio_* tables are untouched.

create table if not exists public.studio_lessons (
  id uuid primary key default gen_random_uuid(),
  scope text not null default 'shop' check (scope in ('shop', 'client')),
  client_id uuid references public.studio_clients (id) on delete set null,
  client_name text not null default '',
  category text not null default 'general' check (category in ('pricing', 'cut_list', 'assembly', 'check', 'client', 'general')),
  mistake text not null default '',
  rule text not null,
  status text not null default 'active' check (status in ('active', 'draft', 'archived')),
  source text not null default 'manual' check (source in ('manual', 'chat_tool', 'auto_extract', 'backfill')),
  source_chat_id uuid references public.studio_chats (id) on delete set null,
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists studio_lessons_status_scope_idx
  on public.studio_lessons (status, scope, updated_at desc);

create index if not exists studio_lessons_client_id_idx
  on public.studio_lessons (client_id)
  where client_id is not null;

create index if not exists studio_lessons_source_chat_idx
  on public.studio_lessons (source_chat_id)
  where source_chat_id is not null;

alter table public.studio_lessons enable row level security;
revoke all on public.studio_lessons from anon, public;
grant select, insert, update, delete on public.studio_lessons to authenticated;

create policy studio_lessons_select on public.studio_lessons
  for select to authenticated
  using (studio_private.role() is not null);

create policy studio_lessons_insert on public.studio_lessons
  for insert to authenticated
  with check (studio_private.can_write());

create policy studio_lessons_update on public.studio_lessons
  for update to authenticated
  using (studio_private.can_write())
  with check (studio_private.can_write());

create policy studio_lessons_delete on public.studio_lessons
  for delete to authenticated
  using (studio_private.can_write());
