-- The supplier's owner sets his own production lines too (the user, 2026-12-08: "Give Rajesh of this production lines
-- option same given to me"): add, change and remove a line, and put a product on a line, for his own supplier only.
-- VRPRIME owner and admin keep doing it for every supplier. The warehouse person cannot.
--
-- Only the permission check changes: private.require_staff() becomes private.require_supplier_editor(supplier), which
-- lets VRPRIME staff through, and the supplier's own active owner. Same names and arguments, so the grants stay.

create or replace function public.supplier_line_save(p_supplier uuid, p_line uuid, p_name text, p_daily_units integer) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  perform private.require_supplier_editor(p_supplier);
  if coalesce(length(btrim(p_name)), 0) not between 1 and 80 then
    raise exception 'give the line a name of up to 80 letters' using errcode = '22023';
  end if;
  if p_daily_units is null or p_daily_units not between 1 and 1000000 then
    raise exception 'pieces a day must be a whole number from 1' using errcode = '22023';
  end if;
  if exists (select 1 from public.supplier_lines o where o.supplier_id = p_supplier and lower(btrim(o.name)) = lower(btrim(p_name))
             and o.id is distinct from p_line) then
    raise exception 'there is already a line called %', btrim(p_name) using errcode = '22023';
  end if;
  if p_line is null then
    if not exists (select 1 from public.suppliers where id = p_supplier) then
      raise exception 'that supplier was not found' using errcode = '22023';
    end if;
    insert into public.supplier_lines (supplier_id, name, daily_units, position, updated_by)
    values (p_supplier, btrim(p_name), p_daily_units,
            coalesce((select max(position) from public.supplier_lines where supplier_id = p_supplier), 0) + 1, (select auth.uid()))
    returning id into v_id;
  else
    update public.supplier_lines set name = btrim(p_name), daily_units = p_daily_units, updated_by = (select auth.uid()), updated_at = now()
    where id = p_line and supplier_id = p_supplier
    returning id into v_id;
    if v_id is null then
      raise exception 'that line was not found' using errcode = '22023';
    end if;
  end if;
  return v_id;
end $$;

create or replace function public.supplier_line_delete(p_line uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_supplier uuid;
begin
  select supplier_id into v_supplier from public.supplier_lines where id = p_line;
  if v_supplier is null then
    -- Not found and not allowed look the same, so nobody learns of another supplier's lines.
    perform private.require_staff();
    raise exception 'that line was not found' using errcode = '22023';
  end if;
  perform private.require_supplier_editor(v_supplier);
  delete from public.supplier_lines where id = p_line;
end $$;

create or replace function public.supplier_product_set_line(p_product uuid, p_line uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_supplier uuid;
begin
  select supplier_id into v_supplier from public.supplier_products where id = p_product;
  if v_supplier is null then
    perform private.require_staff();
    raise exception 'that product was not found' using errcode = '22023';
  end if;
  perform private.require_supplier_editor(v_supplier);
  if p_line is not null and not exists (select 1 from public.supplier_lines where id = p_line and supplier_id = v_supplier) then
    raise exception 'that line is not one of this supplier''s' using errcode = '22023';
  end if;
  update public.supplier_products set line_id = p_line where id = p_product;
end $$;
