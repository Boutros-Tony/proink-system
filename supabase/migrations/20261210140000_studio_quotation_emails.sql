-- ProInk Studio quotation email delivery log (Resend).
-- Existing public website tables (projects, clients, quotation_*, media, etc.) are untouched.

create table if not exists public.studio_quotation_emails (
  id uuid primary key default gen_random_uuid(),
  quotation_id uuid references public.studio_quotations (id) on delete set null,
  project_id uuid references public.studio_projects (id) on delete set null,
  sent_by uuid default auth.uid() references auth.users (id) on delete set null,
  to_email text not null,
  to_name text not null default '',
  cc_emails text[] not null default '{}',
  reply_to text not null default '',
  subject text not null default '',
  body text not null default '',
  attachment_filename text not null default '',
  resend_id text,
  sent_at timestamptz not null default now()
);

create index if not exists studio_quotation_emails_project_sent_idx
  on public.studio_quotation_emails (project_id, sent_at desc)
  where project_id is not null;

create index if not exists studio_quotation_emails_quotation_sent_idx
  on public.studio_quotation_emails (quotation_id, sent_at desc)
  where quotation_id is not null;

alter table public.studio_quotation_emails enable row level security;
revoke all on public.studio_quotation_emails from anon, public;
grant select, insert, delete on public.studio_quotation_emails to authenticated;

drop policy if exists studio_quotation_emails_select on public.studio_quotation_emails;
drop policy if exists studio_quotation_emails_insert on public.studio_quotation_emails;
drop policy if exists studio_quotation_emails_delete on public.studio_quotation_emails;

create policy studio_quotation_emails_select on public.studio_quotation_emails
  for select to authenticated
  using ((select studio_private.can_read_prices()));

create policy studio_quotation_emails_insert on public.studio_quotation_emails
  for insert to authenticated
  with check ((select studio_private.can_read_prices()));

create policy studio_quotation_emails_delete on public.studio_quotation_emails
  for delete to authenticated
  using ((select studio_private.can_read_prices()));
