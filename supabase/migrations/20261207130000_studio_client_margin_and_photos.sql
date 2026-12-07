-- Per-client default margin, location notes, and client location photos
-- (structured for manual upload now and AI size extraction later).
-- Existing website tables are untouched; all objects are studio_* only.

alter table public.studio_clients
  add column if not exists margin_percent numeric not null default 20
  check (margin_percent >= 0 and margin_percent <= 100);

alter table public.studio_client_locations
  add column if not exists notes text not null default '';

create table if not exists public.studio_client_photos (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.studio_clients (id) on delete cascade,
  location_id uuid references public.studio_client_locations (id) on delete set null,
  bucket text not null default 'studio-client-photos',
  path text not null,
  filename text not null default '',
  mime text not null default '',
  bytes integer not null default 0 check (bytes >= 0),
  width_px integer check (width_px is null or width_px > 0),
  height_px integer check (height_px is null or height_px > 0),
  caption text not null default '',
  extraction_status text not null default 'pending'
    check (extraction_status in ('pending', 'extracted', 'verified', 'failed')),
  extracted_data jsonb,
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists studio_client_photos_client_created_idx
  on public.studio_client_photos (client_id, created_at desc);

create index if not exists studio_client_photos_location_idx
  on public.studio_client_photos (location_id)
  where location_id is not null;

create index if not exists studio_client_photos_pending_idx
  on public.studio_client_photos (client_id, extraction_status)
  where extraction_status <> 'verified';

alter table public.studio_client_photos enable row level security;
revoke all on public.studio_client_photos from anon, public;
grant select, insert, update, delete on public.studio_client_photos to authenticated;

create policy studio_client_photos_select on public.studio_client_photos
  for select to authenticated
  using ((select studio_private.role()) is not null);

create policy studio_client_photos_insert on public.studio_client_photos
  for insert to authenticated
  with check ((select studio_private.can_write()));

create policy studio_client_photos_update on public.studio_client_photos
  for update to authenticated
  using ((select studio_private.can_write()))
  with check ((select studio_private.can_write()));

create policy studio_client_photos_delete on public.studio_client_photos
  for delete to authenticated
  using ((select studio_private.can_write()));

-- Private storage bucket for client location photos.
-- Existing studio_storage_* policies on storage.objects cover all bucket_id like 'studio-%'.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'studio-client-photos',
  'studio-client-photos',
  false,
  20971520,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif']
)
on conflict (id) do nothing;
