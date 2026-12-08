---
name: supabase-studio-migration
description: >-
  Workflow for creating or updating Supabase SQL migrations, studio_* tables,
  RLS policies, indexes, triggers, and RPCs in ProInk Studio. Use whenever
  changing the database schema, adding storage buckets, or modifying auth/RLS
  rules in supabase/migrations/.
---

# Supabase `studio_*` Migration Runbook

ProInk Studio shares its Supabase Postgres database with the public ProInk website. Every migration must preserve that isolation strictly.

## 1. Follow Naming & Isolation Rules

1. **Migration filename**: `supabase/migrations/YYYYMMDDHHMMSS_studio_<short_snake_description>.sql` (use a timestamp later than the newest file in `supabase/migrations/`).
2. **Header comment**: Start the file with a brief comment describing the change and noting that existing website tables are untouched.
3. **Table & function naming**:
   - Public tables and RPCs must be prefixed `public.studio_*`.
   - Internal security-definer helpers and triggers belong in `studio_private.*`.
   - **Never** alter, drop, or attach triggers/policies to non-`studio_*` tables (`projects`, `clients`, `quotation_*`, `media`, etc.).

## 2. Standard Table & RLS Template

Use idempotent DDL and the standard Studio RLS pattern (mirroring `20261207130000_studio_client_margin_and_photos.sql`):

```sql
create table if not exists public.studio_<name> (
  id uuid primary key default gen_random_uuid(),
  -- columns...
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

alter table public.studio_<name> enable row level security;
revoke all on public.studio_<name> from anon, public;
grant select, insert, update, delete on public.studio_<name> to authenticated;

create policy studio_<name>_select on public.studio_<name>
  for select to authenticated
  using ((select studio_private.role()) is not null);

create policy studio_<name>_insert on public.studio_<name>
  for insert to authenticated
  with check ((select studio_private.can_write()));

create policy studio_<name>_update on public.studio_<name>
  for update to authenticated
  using ((select studio_private.can_write()))
  with check ((select studio_private.can_write()));

create policy studio_<name>_delete on public.studio_<name>
  for delete to authenticated
  using ((select studio_private.can_write()));
```

## 3. Extra Safety Checks

- **Explicit `search_path`**: Every SQL/PLpgSQL function must declare `set search_path = ''` or `set search_path = public` (never leave mutable `search_path`).
- **Chat safety**: Do not weaken or drop the `studio_chats_keep_messages` trigger unless replacing it with an equivalent safeguard.
- **Fast-load RPCs**: If adding columns to `studio_chats` or `studio_projects` needed in the sidebar or chat loader, update `public.studio_list_chats()` / `public.studio_load_chat()` and `src/lib/studio/cloud.ts` + `src/lib/studio/server-data.ts` together.
- **Role checks**: Keep `viewer` read-only (`studio_private.can_write()` is `admin` + `estimator` only).

## 4. Verify

1. Review the SQL against existing migrations in `supabase/migrations/` to confirm no non-`studio_*` tables are referenced except `auth.users` or `storage.objects` (scoped strictly to `studio-*` buckets).
2. Run affected app tests and lint:
   ```bash
   npx vitest run src/lib/studio
   npm run lint
   ```
3. Before applying to a remote Supabase project, confirm with the user and check advisories after applying.
