-- A third kind of supplier login: 'supplier_manager'. He sees and does everything the supplier's owner does, except
-- prices and bills: the price list, the tax invoices and their settings, purchases, payments and costs stay with
-- 'supplier_owner' (and, for prices and bills, VRPRIME). Those rules all name 'supplier_owner', so he is shut out of them
-- without touching them; this file only opens the rest.

alter table public.profiles drop constraint profiles_role_check, drop constraint profiles_supplier_check;
alter table public.profiles
  add constraint profiles_role_check check (role in ('owner', 'admin', 'supplier_owner', 'supplier_manager', 'supplier_scanner')),
  -- A supplier login always has a supplier; VRPRIME's own people never do.
  add constraint profiles_supplier_check check ((role in ('supplier_owner', 'supplier_manager', 'supplier_scanner')) = (supplier_id is not null));

-- 'supplier_owner', 'supplier_manager' or 'supplier_scanner' for an active login of an active supplier, else NULL.
create or replace function private.supplier_role() returns text
language sql stable security definer set search_path = '' as $$
  select p.role from public.profiles p
  join public.suppliers s on s.id = p.supplier_id and s.active
  where p.id = (select auth.uid()) and p.active and p.role in ('supplier_owner', 'supplier_manager', 'supplier_scanner')
$$;

create or replace function private.my_supplier() returns uuid
language sql stable security definer set search_path = '' as $$
  select p.supplier_id from public.profiles p
  join public.suppliers s on s.id = p.supplier_id and s.active
  where p.id = (select auth.uid()) and p.active and p.role in ('supplier_owner', 'supplier_manager', 'supplier_scanner')
$$;

create or replace function private.require_supplier_editor(p_supplier uuid, p_scanner_too boolean default false) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null or p_supplier is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if private.is_staff() then
    return;
  end if;
  if p_supplier = private.my_supplier()
     and (private.supplier_role() in ('supplier_owner', 'supplier_manager') or (p_scanner_too and private.supplier_role() = 'supplier_scanner')) then
    return;
  end if;
  raise exception 'not allowed' using errcode = '42501';
end $$;

-- Two long functions, each with one line about roles: that line is changed in place, and it is an error if it is not there.
do $$
declare
  v_def text;
  v_new text;
begin
  -- He links products to master SKUs as the owner does.
  v_def := pg_get_functiondef('public.master_sku_search(text)'::regprocedure);
  v_new := replace(v_def, 'private.supplier_role() is not distinct from ''supplier_owner''', 'coalesce(private.supplier_role() in (''supplier_owner'', ''supplier_manager''), false)');
  if v_new = v_def then
    raise exception 'master_sku_search: the role line was not found';
  end if;
  execute v_new;
  -- A reset of everything removes his login too.
  v_def := pg_get_functiondef('public.factory_reset(text, text)'::regprocedure);
  v_new := replace(v_def, 'p.role in (''supplier_owner'', ''supplier_scanner'')', 'p.role in (''supplier_owner'', ''supplier_manager'', ''supplier_scanner'')');
  if v_new = v_def then
    raise exception 'factory_reset: the role line was not found';
  end if;
  execute v_new;
end $$;

-- What the supplier's owner is told (send plans, products to make, dispatches due), his managers are told too. Copied
-- from the notice to the supplier's first active owner, so two owners do not mean two copies. None of these is about
-- prices or bills.
create function private.notify_managers_too() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_supplier uuid;
begin
  select p.supplier_id into v_supplier from public.profiles p where p.id = new.user_id and p.role = 'supplier_owner';
  if v_supplier is null
     or new.user_id is distinct from (select p.id from public.profiles p where p.supplier_id = v_supplier and p.role = 'supplier_owner' and p.active
                                      order by p.created_at, p.id limit 1) then
    return null;
  end if;
  insert into public.notifications (user_id, kind, title, body, url)
  select p.id, new.kind, new.title, new.body, new.url
  from public.profiles p
  where p.supplier_id = v_supplier and p.role = 'supplier_manager' and p.active;
  return null;
end $$;
revoke all on function private.notify_managers_too() from public, anon, authenticated;

create trigger notifications_managers_too after insert on public.notifications
  for each row execute function private.notify_managers_too();
