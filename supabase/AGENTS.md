# Supabase Database, Auth & Migrations (`supabase/`)

This Supabase project is **shared** between ProInk Studio (`proink-system`) and the public ProInk website.

## Critical Boundary & Security Rules

1. **Never touch website tables**: Public website tables (`projects`, `clients`, `quotation_*`, `media`, etc.) live in the same database. Migrations in this repo must **only** create or alter `public.studio_*` tables/functions/indexes and objects in the `studio_private` schema.
2. **Auth & role helpers (`studio_private`)**:
   - `studio_private.role()` returns `'admin' | 'estimator' | 'viewer'` (or `null` if the user has no `studio_profiles` row).
   - `studio_private.can_write()` returns `true` for `'admin'` and `'estimator'` only.
   - Both are `security definer` with `set search_path = public` and `set row_security = off`.
   - Wrap helper calls in RLS policies as `(select studio_private.role())` / `(select studio_private.can_write())` for initPlan caching.
3. **Strict grants**: Always `enable row level security`, `revoke all on <table> from anon, public`, and grant only needed privileges to `authenticated`.
4. **No self-signup after bootstrap**: `public.studio_needs_bootstrap()` returns `true` only when `studio_profiles` is empty; afterwards accounts are provisioned/assigned roles from the dashboard (see `20261109105130_studio_no_self_signup.sql` and `20261109105326_studio_profile_role_from_dashboard.sql`).

## Studio Tables & Key Triggers/RPCs

- **Identity & settings**: `studio_profiles`, `studio_settings`.
- **Clients**: `studio_clients` (includes `margin_percent`), `studio_client_contacts`, `studio_client_locations` (includes `notes`), `studio_client_photos` (bucket `studio-client-photos`).
- **Jobs, chats & history**: `studio_projects`, `studio_chats`, `studio_design_versions`, `studio_attachments`, `studio_library`, `studio_ai_runs`.
- **Price book**: `studio_materials`, `studio_price_items`, `studio_catalog_prices`, `studio_section_rates`.
- **Quotations**: `studio_quotations`, `studio_quotation_sections`, `studio_quotation_elements`, `studio_quotation_lines`.
- **Memory & learning**: `studio_lessons`, `studio_corrections`.
- **Data-loss protection trigger**: `studio_chats_keep_messages` (`20261111104500_studio_chats_never_shrink.sql`) silently preserves `old.messages` if an update tries to write fewer messages than stored.
- **Fast loading & search RPCs**:
  - `public.studio_list_chats()` — lightweight sidebar metadata without full `document`/`costing` JSON blobs.
  - `public.studio_load_chat(p_chat_id uuid)` — loads slimmed UI messages via `studio_private.slim_ui_messages()` (strips bulky `providerMetadata` and legacy `output.document` over the wire).
  - `public.studio_search(...)` — prefix full-text search across chats/jobs.

## App Integration Files

- Server client & gate: `src/lib/supabase/server.ts`, `src/lib/studio/server-data.ts` (`requireStudio()`, `loadShopPriceBook()`, `saveProjectWork()`).
- Browser client & sync: `src/lib/supabase/client.ts`, `src/lib/studio/cloud.ts`.
- Request proxy: `src/proxy.ts` → `src/lib/supabase/proxy.ts` (uses `supabase.auth.getClaims()` and redirects unauthenticated requests to `/login`).

## Migration Conventions

- File naming: `supabase/migrations/YYYYMMDDHHMMSS_studio_<description>.sql`.
- Make DDL idempotent where practical (`create table if not exists`, `add column if not exists`, `create index if not exists`, `create or replace function`).
- Always set an explicit `search_path` (`set search_path = ''` or `public`) on new SQL/PLpgSQL functions.
- Add a header comment confirming website tables are untouched.
