-- ProInk Studio team role & price-visibility access control.
-- Adds 'manager' and 'team' roles, studio_private.can_read_prices(), price-preserving
-- triggers, price-masked RPCs (supporting admin Preview-as-Team), team listing RPC,
-- and RLS hardening on price-book / quotation tables and studio-quotations storage.
-- Existing public website tables (projects, clients, quotation_*, media, etc.) are untouched.

-- 1. Roles: admin, manager, team, viewer (defaulting new accounts to 'team').
update public.studio_profiles
set role = 'manager'
where role = 'estimator';

alter table public.studio_profiles
  drop constraint if exists studio_profiles_role_check;

alter table public.studio_profiles
  add constraint studio_profiles_role_check
  check (role in ('admin', 'manager', 'team', 'viewer'));

alter table public.studio_profiles
  alter column role set default 'team';

create or replace function studio_private.can_write()
returns boolean
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select studio_private.role() in ('admin', 'manager', 'team')
$$;

create or replace function studio_private.can_read_prices()
returns boolean
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select studio_private.role() in ('admin', 'manager')
$$;

create or replace function studio_private.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
set row_security = off
as $$
  select studio_private.role() = 'admin'
$$;

revoke all on function studio_private.can_read_prices() from public, anon;
revoke all on function studio_private.is_admin() from public, anon;
grant execute on function studio_private.can_read_prices() to authenticated;
grant execute on function studio_private.is_admin() to authenticated;

create or replace function studio_private.assign_profile_role()
returns trigger
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
begin
  if tg_op = 'INSERT' then
    if (select count(*) from public.studio_profiles) = 0 then
      new.role := 'admin';
    elsif auth.uid() is not null and studio_private.role() is distinct from 'admin' then
      new.role := 'team';
    elsif new.role is null then
      new.role := 'team';
    end if;
    return new;
  end if;

  if new.role is distinct from old.role then
    if auth.uid() is not null and studio_private.role() is distinct from 'admin' then
      new.role := old.role;
    elsif old.role = 'admin' and new.role <> 'admin' then
      if (select count(*) from public.studio_profiles where role = 'admin' and id <> old.id) = 0 then
        raise exception 'At least one admin account is required.';
      end if;
    end if;
  end if;
  return new;
end;
$$;

-- Allow admins to remove a team member's studio access (except deleting the last admin).
drop policy if exists studio_profiles_delete on public.studio_profiles;
create policy studio_profiles_delete on public.studio_profiles
  for delete to authenticated
  using ((select studio_private.is_admin()) and id <> auth.uid());

-- 2. Price redaction & preservation helpers.
create or replace function studio_private.redact_price_text(p_text text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case
    when p_text is null or p_text = '' then p_text
    else regexp_replace(
      regexp_replace(
        regexp_replace(
          regexp_replace(
            p_text,
            '(?:US\$|USD|\$)\s*[+-]?\d[\d,]*(?:\.\d+)?(?:\s*/\s*(?:m2|m²|board|sheet|pc|pcs|unit|each|hr|hour|day|trip|set|kg|m|meter|liter|l))?',
            '—',
            'gi'
          ),
          '[+-]?\d[\d,]*(?:\.\d+)?\s*(?:USD|US\$|\$)',
          '—',
          'gi'
        ),
        '\m((?:default\s+)?margin\s*(?:is|of|:|=)?\s*)\d+(?:\.\d+)?%',
        '\1—',
        'gi'
      ),
      '\m\d+(?:\.\d+)?%(\s+margin)\M',
      '—\1',
      'gi'
    )
  end
$$;

create or replace function studio_private.strip_document_prices(p_document jsonb)
returns jsonb
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case
    when p_document is null or jsonb_typeof(p_document) <> 'object' then p_document
    when jsonb_typeof(p_document->'jobMaterials') = 'array' then
      jsonb_set(
        p_document,
        '{jobMaterials}',
        coalesce(
          (
            select jsonb_agg(
              case
                when jsonb_typeof(m.val) = 'object' then jsonb_set(m.val, '{priceCents}', '0'::jsonb, true)
                else m.val
              end
              order by m.ord
            )
            from jsonb_array_elements(p_document->'jobMaterials') with ordinality as m(val, ord)
          ),
          '[]'::jsonb
        ),
        true
      )
    else p_document
  end
$$;

create or replace function studio_private.strip_costing_prices(p_costing jsonb)
returns jsonb
language plpgsql
immutable
parallel safe
set search_path = ''
as $$
declare
  v_res jsonb;
  v_overrides jsonb := '{}'::jsonb;
  v_extras jsonb := '[]'::jsonb;
  v_sections jsonb := '[]'::jsonb;
  v_review jsonb;
begin
  if p_costing is null or jsonb_typeof(p_costing) <> 'object' then
    return p_costing;
  end if;
  v_res := p_costing;

  if jsonb_typeof(p_costing->'overrides') = 'object' then
    select coalesce(
      jsonb_object_agg(
        kv.key,
        case when jsonb_typeof(kv.value) = 'object' then kv.value - 'unitCents' else kv.value end
      ),
      '{}'::jsonb
    )
    into v_overrides
    from jsonb_each(p_costing->'overrides') as kv(key, value);
    v_res := jsonb_set(v_res, '{overrides}', v_overrides, true);
  end if;

  if jsonb_typeof(p_costing->'extras') = 'array' then
    select coalesce(
      jsonb_agg(
        case when jsonb_typeof(e.val) = 'object' then jsonb_set(e.val, '{unitCents}', '0'::jsonb, true) else e.val end
        order by e.ord
      ),
      '[]'::jsonb
    )
    into v_extras
    from jsonb_array_elements(p_costing->'extras') with ordinality as e(val, ord);
    v_res := jsonb_set(v_res, '{extras}', v_extras, true);
  end if;

  if jsonb_typeof(p_costing->'sections') = 'array' then
    select coalesce(
      jsonb_agg(
        case
          when jsonb_typeof(s.val) = 'object' then
            jsonb_set(
              jsonb_set(s.val, '{sellCents}', '0'::jsonb, true),
              '{allocations}',
              case
                when jsonb_typeof(s.val->'allocations') = 'array' then
                  coalesce(
                    (
                      select jsonb_agg(
                        case when jsonb_typeof(a.val) = 'object' then jsonb_set(a.val, '{cents}', '0'::jsonb, true) else a.val end
                        order by a.ord
                      )
                      from jsonb_array_elements(s.val->'allocations') with ordinality as a(val, ord)
                    ),
                    '[]'::jsonb
                  )
                else '[]'::jsonb
              end,
              true
            )
          else s.val
        end
        order by s.ord
      ),
      '[]'::jsonb
    )
    into v_sections
    from jsonb_array_elements(p_costing->'sections') with ordinality as s(val, ord);
    v_res := jsonb_set(v_res, '{sections}', v_sections, true);
  end if;

  if jsonb_typeof(p_costing->'review') = 'object' then
    v_review := p_costing->'review';
    if jsonb_typeof(v_review->'summary') = 'string' then
      v_review := jsonb_set(v_review, '{summary}', to_jsonb(studio_private.redact_price_text(v_review->>'summary')), true);
    end if;
    if jsonb_typeof(v_review->'suggestions') = 'array' then
      v_review := jsonb_set(
        v_review,
        '{suggestions}',
        coalesce(
          (
            select jsonb_agg(
              case when jsonb_typeof(sg.val) = 'object' then jsonb_set(sg.val, '{unitCents}', '0'::jsonb, true) else sg.val end
              order by sg.ord
            )
            from jsonb_array_elements(v_review->'suggestions') with ordinality as sg(val, ord)
          ),
          '[]'::jsonb
        ),
        true
      );
    end if;
    v_res := jsonb_set(v_res, '{review}', v_review, true);
  end if;

  return v_res;
end;
$$;

create or replace function studio_private.strip_json_prices(p_val jsonb)
returns jsonb
language plpgsql
immutable
parallel safe
set search_path = ''
as $$
declare
  v_type text := jsonb_typeof(p_val);
begin
  if p_val is null then
    return null;
  elsif v_type = 'string' then
    return to_jsonb(studio_private.redact_price_text(p_val #>> '{}'));
  elsif v_type = 'array' then
    return coalesce(
      (
        select jsonb_agg(studio_private.strip_json_prices(el.val) order by el.ord)
        from jsonb_array_elements(p_val) with ordinality as el(val, ord)
      ),
      '[]'::jsonb
    );
  elsif v_type = 'object' then
    return coalesce(
      (
        select jsonb_object_agg(
          kv.key,
          case
            when kv.key in (
              'priceCents', 'price_cents', 'unitCents', 'unit_cents',
              'unitCostCents', 'unit_cost_cents', 'totalCents', 'total_cents',
              'totalCostCents', 'total_cost_cents', 'costCents', 'cost_cents',
              'sellCents', 'sell_cents', 'vatCents', 'vat_cents',
              'grandTotalCents', 'grand_total_cents', 'grandTotalUsd',
              'subtotalCents', 'marginPercent', 'margin_percent',
              'unitUsd', 'priceUsd', 'cents', 'pdfPath', 'pdf_path'
            ) then 'null'::jsonb
            else studio_private.strip_json_prices(kv.value)
          end
        )
        from jsonb_each(p_val) as kv(key, value)
      ),
      '{}'::jsonb
    );
  else
    return p_val;
  end if;
end;
$$;

create or replace function studio_private.redact_message_part(p jsonb)
returns jsonb
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case
    when p is null or jsonb_typeof(p) <> 'object' then p
    when p->>'type' = 'text' and jsonb_typeof(p->'text') = 'string' then
      jsonb_set(p, '{text}', to_jsonb(studio_private.redact_price_text(p->>'text')), true)
    when coalesce(p->>'type', '') like 'tool-%' then
      case
        when p ? 'output' and p ? 'input' then
          jsonb_set(
            jsonb_set(p, '{output}', studio_private.strip_json_prices(p->'output'), true),
            '{input}',
            studio_private.strip_json_prices(p->'input'),
            true
          )
        when p ? 'output' then
          jsonb_set(p, '{output}', studio_private.strip_json_prices(p->'output'), true)
        when p ? 'input' then
          jsonb_set(p, '{input}', studio_private.strip_json_prices(p->'input'), true)
        else p
      end
    else p
  end
$$;

create or replace function studio_private.redact_ui_messages(p_messages jsonb)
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
                    select jsonb_agg(studio_private.redact_message_part(p.val) order by p.ord)
                    from jsonb_array_elements(m.val->'parts') with ordinality as p(val, ord)
                  ),
                  '[]'::jsonb
                ),
                true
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

-- 3. Server-side price hydration & preservation when non-price roles save jobs or clients.
create or replace function studio_private.lookup_ref_price_cents(p_ref text)
returns integer
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
declare
  v_price integer;
begin
  if p_ref is null or p_ref = '' then
    return null;
  end if;
  if p_ref like 'material:%' then
    select m.price_cents into v_price from public.studio_materials m where m.id = substring(p_ref from 10);
    return v_price;
  elsif p_ref like 'item:%' then
    select it.price_cents into v_price from public.studio_price_items it where it.id = substring(p_ref from 6);
    return v_price;
  elsif p_ref like 'catalog:%' then
    select c.price_cents into v_price from public.studio_catalog_prices c where c.sku = substring(p_ref from 9);
    return v_price;
  end if;
  return null;
end;
$$;

create or replace function studio_private.preserve_document_prices(p_old jsonb, p_new jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
begin
  if p_new is null or jsonb_typeof(p_new) <> 'object' then
    return p_new;
  end if;
  if jsonb_typeof(p_new->'jobMaterials') <> 'array' then
    return p_new;
  end if;
  return jsonb_set(
    p_new,
    '{jobMaterials}',
    coalesce(
      (
        select jsonb_agg(
          case
            when jsonb_typeof(nm.val) = 'object' then
              jsonb_set(
                nm.val,
                '{priceCents}',
                to_jsonb(
                  coalesce(
                    (
                      select (om.val->>'priceCents')::integer
                      from jsonb_array_elements(
                        case when jsonb_typeof(p_old->'jobMaterials') = 'array' then p_old->'jobMaterials' else '[]'::jsonb end
                      ) as om(val)
                      where om.val->>'id' = nm.val->>'id'
                        and (om.val->>'priceCents') ~ '^[0-9]+$'
                      limit 1
                    ),
                    0
                  )
                ),
                true
              )
            else nm.val
          end
          order by nm.ord
        )
        from jsonb_array_elements(p_new->'jobMaterials') with ordinality as nm(val, ord)
      ),
      '[]'::jsonb
    ),
    true
  );
end;
$$;

create or replace function studio_private.preserve_and_hydrate_costing(p_old jsonb, p_new jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
declare
  v_res jsonb;
  v_old_overrides jsonb := case when jsonb_typeof(p_old->'overrides') = 'object' then p_old->'overrides' else '{}'::jsonb end;
  v_new_overrides jsonb := case when jsonb_typeof(p_new->'overrides') = 'object' then p_new->'overrides' else '{}'::jsonb end;
  v_merged_overrides jsonb := '{}'::jsonb;
  v_old_extras jsonb := case when jsonb_typeof(p_old->'extras') = 'array' then p_old->'extras' else '[]'::jsonb end;
  v_old_sections jsonb := case when jsonb_typeof(p_old->'sections') = 'array' then p_old->'sections' else '[]'::jsonb end;
  v_extras jsonb;
  v_sections jsonb;
  v_review jsonb;
begin
  if p_new is null or jsonb_typeof(p_new) <> 'object' then
    return coalesce(p_old, p_new);
  end if;
  v_res := p_new;

  -- Preserve any existing unitCents overrides while keeping team quantity/excluded edits.
  select coalesce(
    jsonb_object_agg(
      k.key,
      case
        when v_old_overrides ? k.key and (v_old_overrides->k.key) ? 'unitCents' then
          jsonb_set(
            coalesce(v_new_overrides->k.key, '{}'::jsonb) - 'unitCents',
            '{unitCents}',
            (v_old_overrides->k.key)->'unitCents',
            true
          )
        else
          coalesce(v_new_overrides->k.key, '{}'::jsonb) - 'unitCents'
      end
    ),
    '{}'::jsonb
  )
  into v_merged_overrides
  from (
    select jsonb_object_keys(v_new_overrides) as key
    union
    select key
    from jsonb_each(v_old_overrides) as ov(key, val)
    where jsonb_typeof(ov.val) = 'object' and ov.val ? 'unitCents'
  ) as k;

  v_res := jsonb_set(v_res, '{overrides}', v_merged_overrides, true);

  -- Preserve existing extra unitCents; for brand-new ref-linked extras (e.g. Manual Pricing / Cost Panel / AI),
  -- hydrate the real shop unit price silently from studio_materials / studio_price_items / studio_catalog_prices.
  if jsonb_typeof(p_new->'extras') = 'array' then
    select coalesce(
      jsonb_agg(
        case
          when jsonb_typeof(ne.val) = 'object' then
            jsonb_set(
              ne.val,
              '{unitCents}',
              to_jsonb(
                coalesce(
                  (
                    select (oe.val->>'unitCents')::integer
                    from jsonb_array_elements(v_old_extras) as oe(val)
                    where oe.val->>'id' = ne.val->>'id'
                      and (oe.val->>'unitCents') ~ '^[0-9]+$'
                    limit 1
                  ),
                  studio_private.lookup_ref_price_cents(ne.val->>'ref'),
                  0
                )
              ),
              true
            )
          else ne.val
        end
        order by ne.ord
      ),
      '[]'::jsonb
    )
    into v_extras
    from jsonb_array_elements(p_new->'extras') with ordinality as ne(val, ord);
    v_res := jsonb_set(v_res, '{extras}', v_extras, true);
  end if;

  -- Preserve existing section sellCents / allocations for matching section IDs.
  if jsonb_typeof(p_new->'sections') = 'array' then
    select coalesce(
      jsonb_agg(
        case
          when jsonb_typeof(ns.val) = 'object' then
            coalesce(
              (
                select jsonb_set(
                  jsonb_set(ns.val, '{sellCents}', coalesce(os.val->'sellCents', '0'::jsonb), true),
                  '{allocations}',
                  coalesce(os.val->'allocations', '[]'::jsonb),
                  true
                )
                from jsonb_array_elements(v_old_sections) as os(val)
                where os.val->>'id' = ns.val->>'id'
                limit 1
              ),
              ns.val
            )
          else ns.val
        end
        order by ns.ord
      ),
      '[]'::jsonb
    )
    into v_sections
    from jsonb_array_elements(p_new->'sections') with ordinality as ns(val, ord);
    v_res := jsonb_set(v_res, '{sections}', v_sections, true);
  end if;

  -- Hydrate ref-linked suggestions inside review if present.
  if jsonb_typeof(p_new->'review') = 'object' and jsonb_typeof(p_new->'review'->'suggestions') = 'array' then
    v_review := jsonb_set(
      p_new->'review',
      '{suggestions}',
      coalesce(
        (
          select jsonb_agg(
            case
              when jsonb_typeof(sg.val) = 'object' then
                jsonb_set(
                  sg.val,
                  '{unitCents}',
                  to_jsonb(coalesce(studio_private.lookup_ref_price_cents(sg.val->>'ref'), 0)),
                  true
                )
              else sg.val
            end
            order by sg.ord
          )
          from jsonb_array_elements(p_new->'review'->'suggestions') with ordinality as sg(val, ord)
        ),
        '[]'::jsonb
      ),
      true
    );
    v_res := jsonb_set(v_res, '{review}', v_review, true);
  end if;

  return v_res;
end;
$$;

-- Trigger on studio_projects: non-price roles never clobber margin_percent, jobMaterials prices, or costing prices.
create or replace function studio_private.protect_project_prices()
returns trigger
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_client_margin numeric;
begin
  if auth.uid() is null or studio_private.can_read_prices() then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if new.client_id is not null then
      select c.margin_percent into v_client_margin from public.studio_clients c where c.id = new.client_id;
    end if;
    new.margin_percent := coalesce(v_client_margin, 20);
    new.document := studio_private.preserve_document_prices('{}'::jsonb, new.document);
    new.costing := studio_private.preserve_and_hydrate_costing('{}'::jsonb, new.costing);
    return new;
  end if;

  -- UPDATE: preserve stored margin unless client_id changed on a project with default margin
  if new.client_id is distinct from old.client_id and new.client_id is not null then
    select c.margin_percent into v_client_margin from public.studio_clients c where c.id = new.client_id;
    new.margin_percent := coalesce(v_client_margin, old.margin_percent);
  else
    new.margin_percent := old.margin_percent;
  end if;
  new.document := studio_private.preserve_document_prices(old.document, new.document);
  new.costing := studio_private.preserve_and_hydrate_costing(old.costing, new.costing);
  return new;
end;
$$;

drop trigger if exists studio_projects_protect_prices on public.studio_projects;
create trigger studio_projects_protect_prices
  before insert or update on public.studio_projects
  for each row execute function studio_private.protect_project_prices();

-- Trigger on studio_clients: non-price roles never clobber margin_percent.
create or replace function studio_private.protect_client_margin()
returns trigger
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
begin
  if auth.uid() is null or studio_private.can_read_prices() then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.margin_percent := 20;
  else
    new.margin_percent := old.margin_percent;
  end if;
  return new;
end;
$$;

drop trigger if exists studio_clients_protect_margin on public.studio_clients;
create trigger studio_clients_protect_margin
  before insert or update on public.studio_clients
  for each row execute function studio_private.protect_client_margin();

-- 4. Tighten RLS on price-book tables, quotation tables, and studio-quotations storage bucket.
do $$
declare
  price_table text;
begin
  foreach price_table in array array[
    'studio_materials',
    'studio_price_items',
    'studio_catalog_prices',
    'studio_section_rates',
    'studio_quotations',
    'studio_quotation_sections',
    'studio_quotation_lines'
  ]
  loop
    execute format('drop policy if exists %I on public.%I', price_table || '_select', price_table);
    execute format('drop policy if exists %I on public.%I', price_table || '_insert', price_table);
    execute format('drop policy if exists %I on public.%I', price_table || '_update', price_table);
    execute format('drop policy if exists %I on public.%I', price_table || '_delete', price_table);

    execute format(
      'create policy %I on public.%I for select to authenticated using ((select studio_private.can_read_prices()))',
      price_table || '_select', price_table
    );
    execute format(
      'create policy %I on public.%I for insert to authenticated with check ((select studio_private.can_read_prices()))',
      price_table || '_insert', price_table
    );
    execute format(
      'create policy %I on public.%I for update to authenticated using ((select studio_private.can_read_prices())) with check ((select studio_private.can_read_prices()))',
      price_table || '_update', price_table
    );
    execute format(
      'create policy %I on public.%I for delete to authenticated using ((select studio_private.can_read_prices()))',
      price_table || '_delete', price_table
    );
  end loop;
end $$;

-- Scope studio_ai_runs so team/viewer see their own usage while admin/manager see the full team's usage.
drop policy if exists studio_ai_runs_select on public.studio_ai_runs;
create policy studio_ai_runs_select on public.studio_ai_runs
  for select to authenticated
  using ((select studio_private.can_read_prices()) or user_id = auth.uid());

-- Protect studio-quotations storage PDFs (which contain client pricing) while keeping all other studio-* buckets open to team.
drop policy if exists studio_storage_select on storage.objects;
drop policy if exists studio_storage_insert on storage.objects;
drop policy if exists studio_storage_update on storage.objects;
drop policy if exists studio_storage_delete on storage.objects;

create policy studio_storage_select on storage.objects
  for select to authenticated
  using (
    bucket_id like 'studio-%'
    and (
      case
        when bucket_id = 'studio-quotations' then (select studio_private.can_read_prices())
        else (select studio_private.role()) is not null
      end
    )
  );

create policy studio_storage_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id like 'studio-%'
    and (
      case
        when bucket_id = 'studio-quotations' then (select studio_private.can_read_prices())
        else (select studio_private.can_write())
      end
    )
  );

create policy studio_storage_update on storage.objects
  for update to authenticated
  using (
    bucket_id like 'studio-%'
    and (
      case
        when bucket_id = 'studio-quotations' then (select studio_private.can_read_prices())
        else (select studio_private.can_write())
      end
    )
  )
  with check (
    bucket_id like 'studio-%'
    and (
      case
        when bucket_id = 'studio-quotations' then (select studio_private.can_read_prices())
        else (select studio_private.can_write())
      end
    )
  );

create policy studio_storage_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id like 'studio-%'
    and (
      case
        when bucket_id = 'studio-quotations' then (select studio_private.can_read_prices())
        else (select studio_private.can_write())
      end
    )
  );

-- 5. Safe RPCs with role-enforced price masking (and optional p_mask_prices for admin Preview-as-Team).

create or replace function public.studio_get_price_book(p_mask_prices boolean default false)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
declare
  v_show_prices boolean;
  v_materials jsonb;
  v_items jsonb;
  v_catalog jsonb;
  v_rules jsonb;
begin
  if studio_private.role() is null then
    return null;
  end if;
  v_show_prices := studio_private.can_read_prices() and not coalesce(p_mask_prices, false);

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', m.id,
        'name', m.name,
        'piece', m.piece,
        'unit', m.unit,
        'price_cents', case when v_show_prices then m.price_cents else 0 end,
        'board_width_mm', m.board_width_mm,
        'board_height_mm', m.board_height_mm,
        'thickness_mm', m.thickness_mm,
        'waste_percent', m.waste_percent
      )
      order by m.name asc
    ),
    '[]'::jsonb
  ) into v_materials from public.studio_materials m;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', it.id,
        'name', it.name,
        'group', it."group",
        'unit', it.unit,
        'price_cents', case when v_show_prices then it.price_cents else 0 end
      )
      order by it."group" asc, it.name asc
    ),
    '[]'::jsonb
  ) into v_items from public.studio_price_items it;

  if v_show_prices then
    select coalesce(jsonb_object_agg(c.sku, c.price_cents), '{}'::jsonb)
    into v_catalog
    from public.studio_catalog_prices c;
  else
    v_catalog := '{}'::jsonb;
  end if;

  select s.value into v_rules from public.studio_settings s where s.key = 'shop_rules';

  return jsonb_build_object(
    'pricesHidden', not v_show_prices,
    'materials', v_materials,
    'items', v_items,
    'catalog', v_catalog,
    'rules', v_rules
  );
end;
$$;

create or replace function public.studio_load_project_work(p_project_id uuid, p_mask_prices boolean default false)
returns table (
  document jsonb,
  costing jsonb,
  simulation_path text,
  client_id uuid,
  client_name text,
  source_kind text,
  margin_percent numeric
)
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
declare
  v_show_prices boolean;
begin
  if studio_private.role() is null then
    return;
  end if;
  v_show_prices := studio_private.can_read_prices() and not coalesce(p_mask_prices, false);

  return query
  select
    case when v_show_prices then p.document else studio_private.strip_document_prices(p.document) end,
    case when v_show_prices then p.costing else studio_private.strip_costing_prices(p.costing) end,
    p.simulation_path,
    p.client_id,
    p.client_name,
    p.source_kind,
    case when v_show_prices then p.margin_percent else null::numeric end
  from public.studio_projects p
  where p.id = p_project_id;
end;
$$;

create or replace function public.studio_save_project_work(
  p_project_id uuid,
  p_document jsonb default null,
  p_costing jsonb default null,
  p_mask_prices boolean default false
)
returns table (
  id uuid,
  client_id uuid,
  client_name text
)
language plpgsql
security definer
set search_path = public
set row_security = off
as $$
declare
  v_protect boolean;
  v_old public.studio_projects%rowtype;
  v_next_doc jsonb;
  v_next_costing jsonb;
begin
  if not studio_private.can_write() then
    raise exception 'Write access required.';
  end if;
  select * into v_old from public.studio_projects where public.studio_projects.id = p_project_id;
  if not found then
    return;
  end if;

  v_protect := (not studio_private.can_read_prices()) or coalesce(p_mask_prices, false);
  v_next_doc := coalesce(p_document, v_old.document);
  v_next_costing := coalesce(p_costing, v_old.costing);

  if v_protect then
    v_next_doc := studio_private.preserve_document_prices(v_old.document, v_next_doc);
    v_next_costing := studio_private.preserve_and_hydrate_costing(v_old.costing, v_next_costing);
  end if;

  update public.studio_projects
  set
    document = v_next_doc,
    costing = v_next_costing,
    updated_at = now()
  where public.studio_projects.id = p_project_id;

  return query
  select v_old.id, v_old.client_id, v_old.client_name;
end;
$$;

create or replace function public.studio_list_quotations(
  p_project_id uuid default null,
  p_client_name text default null,
  p_mask_prices boolean default false
)
returns table (
  id uuid,
  project_id uuid,
  ref text,
  revision integer,
  status text,
  title text,
  client_name text,
  grand_total_cents integer,
  pdf_path text,
  issued_at timestamptz,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
declare
  v_show_prices boolean;
  v_client text := nullif(btrim(coalesce(p_client_name, '')), '');
begin
  if studio_private.role() is null then
    return;
  end if;
  v_show_prices := studio_private.can_read_prices() and not coalesce(p_mask_prices, false);

  return query
  select
    q.id,
    q.project_id,
    q.ref,
    q.revision,
    q.status,
    q.title,
    q.client_name,
    case when v_show_prices then q.grand_total_cents else null::integer end,
    case when v_show_prices then q.pdf_path else null::text end,
    q.issued_at,
    q.created_at
  from public.studio_quotations q
  where (p_project_id is null or q.project_id = p_project_id)
    and (v_client is null or lower(btrim(q.client_name)) = lower(v_client))
  order by coalesce(q.issued_at, q.created_at) desc;
end;
$$;

-- Update studio_list_chats to accept optional p_mask_prices and mask margin_percent.
drop function if exists public.studio_list_chats();
drop function if exists public.studio_list_chats(boolean);

create or replace function public.studio_list_chats(p_mask_prices boolean default false)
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
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
declare
  v_show_prices boolean;
begin
  if studio_private.role() is null then
    return;
  end if;
  v_show_prices := studio_private.can_read_prices() and not coalesce(p_mask_prices, false);

  return query
  select
    c.id as chat_id,
    p.id as project_id,
    coalesce(nullif(c.title, ''), p.title, 'New chat') as title,
    c.mode,
    p.client_id,
    coalesce(p.client_name, '') as client_name,
    p.source_kind,
    case when v_show_prices then p.margin_percent else null::numeric end as margin_percent,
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
  order by c.updated_at desc;
end;
$$;

-- Update studio_load_chat to accept optional p_mask_prices and redact prices from tool outputs & prose.
drop function if exists public.studio_load_chat(uuid);
drop function if exists public.studio_load_chat(uuid, boolean);

create or replace function public.studio_load_chat(p_chat_id uuid, p_mask_prices boolean default false)
returns table (
  chat_id uuid,
  project_id uuid,
  messages jsonb,
  run_started_at timestamptz,
  updated_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
declare
  v_show_prices boolean;
begin
  if studio_private.role() is null then
    return;
  end if;
  v_show_prices := studio_private.can_read_prices() and not coalesce(p_mask_prices, false);

  return query
  select
    c.id as chat_id,
    c.project_id,
    case
      when v_show_prices then studio_private.slim_ui_messages(c.messages, true)
      else studio_private.redact_ui_messages(studio_private.slim_ui_messages(c.messages, true))
    end as messages,
    c.run_started_at,
    c.updated_at
  from public.studio_chats c
  where c.id = p_chat_id;
end;
$$;

-- Update studio_search to mask quotation totals, PDF paths, material prices, and chat snippets when prices are hidden.
drop function if exists public.studio_search(text, text, text, integer);
drop function if exists public.studio_search(text, text, text, integer, boolean);

create or replace function public.studio_search(
  p_query text default '',
  p_scope text default 'all',
  p_client text default null,
  p_limit integer default 24,
  p_mask_prices boolean default false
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
security definer
set search_path = ''
set row_security = off
as $$
declare
  v_show_prices boolean;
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
  if studio_private.role() is null then
    return;
  end if;
  v_show_prices := studio_private.can_read_prices() and not coalesce(p_mask_prices, false);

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
        when v_show_prices then studio_private.extract_snippet(c.search_text, v_norm)
        else studio_private.redact_price_text(studio_private.extract_snippet(c.search_text, v_norm))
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
          nullif(
            case
              when v_show_prices then studio_private.extract_snippet(qr.notes, v_norm)
              else studio_private.redact_price_text(studio_private.extract_snippet(qr.notes, v_norm))
            end,
            ''
          ),
          ''
        )
      end as snippet,
      jsonb_build_object(
        'ref', qr.ref_label,
        'revision', qr.revision,
        'status', qr.status,
        'clientName', qr.client_name,
        'grandTotalCents', case when v_show_prices then qr.grand_total_cents else null::integer end,
        'currency', qr.currency,
        'projectId', qr.project_id,
        'chatId', qr.chat_id,
        'pdfPath', case when v_show_prices then qr.pdf_path else null::text end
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
          'priceCents', case when v_show_prices then m.price_cents else null::integer end,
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
          'priceCents', case when v_show_prices then it.price_cents else null::integer end,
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

-- 6. Admin-only team listing RPC (joins studio_profiles with auth.users for email & last sign-in).
create or replace function public.studio_list_team()
returns table (
  id uuid,
  email text,
  full_name text,
  role text,
  created_at timestamptz,
  last_sign_in_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public
set row_security = off
as $$
begin
  if not studio_private.is_admin() then
    raise exception 'Admin access required.';
  end if;

  return query
  select
    p.id,
    coalesce(u.email::text, '') as email,
    coalesce(nullif(btrim(p.full_name), ''), nullif(btrim(u.raw_user_meta_data->>'full_name'), ''), '') as full_name,
    p.role,
    p.created_at,
    u.last_sign_in_at
  from public.studio_profiles p
  left join auth.users u on u.id = p.id
  order by
    case p.role when 'admin' then 0 when 'manager' then 1 when 'team' then 2 else 3 end,
    p.created_at asc;
end;
$$;

-- Grants for all new/updated RPCs
revoke all on function public.studio_get_price_book(boolean) from public, anon;
revoke all on function public.studio_load_project_work(uuid, boolean) from public, anon;
revoke all on function public.studio_save_project_work(uuid, jsonb, jsonb, boolean) from public, anon;
revoke all on function public.studio_list_quotations(uuid, text, boolean) from public, anon;
revoke all on function public.studio_list_chats(boolean) from public, anon;
revoke all on function public.studio_load_chat(uuid, boolean) from public, anon;
revoke all on function public.studio_search(text, text, text, integer, boolean) from public, anon;
revoke all on function public.studio_list_team() from public, anon;

grant execute on function public.studio_get_price_book(boolean) to authenticated;
grant execute on function public.studio_load_project_work(uuid, boolean) to authenticated;
grant execute on function public.studio_save_project_work(uuid, jsonb, jsonb, boolean) to authenticated;
grant execute on function public.studio_list_quotations(uuid, text, boolean) to authenticated;
grant execute on function public.studio_list_chats(boolean) to authenticated;
grant execute on function public.studio_load_chat(uuid, boolean) to authenticated;
grant execute on function public.studio_search(text, text, text, integer, boolean) to authenticated;
grant execute on function public.studio_list_team() to authenticated;
