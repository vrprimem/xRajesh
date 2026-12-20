-- The same product on a dispatch twice: some of its cartons hold other pieces this time (Rat 100ml, 40 cartons of one
-- count and 21 of another). Until now a new dispatch or "add products" refused that.
--
-- A dispatch still has one line per product and carton type: all its cartons. Each carton's label already carries its
-- own pieces and weight (that is how "change pieces" works), so cartons of one product may differ. The first pieces
-- given for a product (or those of its line already on the dispatch) are the line's own. Each other count of pieces
-- becomes label requests, one per carton, with those pieces and their weight, exactly like the new labels "change
-- pieces" asks for. The inventory software prints them with the rest. The same pieces of a product go with one weight:
-- labels are made by product, carton type and pieces.
--
-- (Replaces supplier_dispatch_create from 20261123115000 and supplier_dispatch_add_lines from 20261124100000, applied
-- live.)

-- Puts p_lines ([{product_id, cartons, units_per_carton?, weight_per_carton?, carton_type?}], already checked) on a
-- dispatch. Returns the cartons put on.
create function private.supplier_dispatch_put(p_dispatch uuid, p_supplier uuid, p_lines jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  r record;
  l public.supplier_dispatch_lines%rowtype;
  v_w numeric;
  v_added integer := 0;
begin
  if exists (select 1
             from jsonb_to_recordset(p_lines) as x(product_id uuid, carton_type text, units_per_carton integer, weight_per_carton numeric)
             join public.supplier_products p on p.id = x.product_id
             group by p.id, coalesce(nullif(btrim(x.carton_type), ''), p.carton_type), coalesce(x.units_per_carton, p.units_per_carton)
             having count(distinct coalesce(round(x.weight_per_carton, 2), -1)) > 1) then
    raise exception 'a product is on two lines with the same pieces but another weight: the same pieces go with one weight' using errcode = '22023';
  end if;
  for r in
    select p.id as product_id, p.name, coalesce(nullif(btrim(e.v ->> 'carton_type'), ''), p.carton_type) as carton_type,
           coalesce(nullif(e.v ->> 'units_per_carton', '')::integer, p.units_per_carton) as units,
           sum((e.v ->> 'cartons')::integer)::integer as cartons,
           max(round(nullif(e.v ->> 'weight_per_carton', '')::numeric, 2)) as weight,
           min(e.n) as first_n
    from jsonb_array_elements(p_lines) with ordinality as e(v, n)
    join public.supplier_products p on p.id = (e.v ->> 'product_id')::uuid
    group by 1, 2, 3, 4
    order by 1, 3, first_n
  loop
    if r.carton_type not in ('H', 'T') or r.units < 1 or r.units > 100000 then
      raise exception 'a line has a carton type or units per carton that is not understood' using errcode = '22023';
    end if;
    select * into l from public.supplier_dispatch_lines x
    where x.dispatch_id = p_dispatch and x.product_id = r.product_id and x.carton_type = r.carton_type
    for update;
    if not found then
      -- With no weight given, the line takes the product's (private.supplier_line_weight).
      insert into public.supplier_dispatch_lines (dispatch_id, product_id, carton_type, units_per_carton, cartons, weight_per_carton)
      values (p_dispatch, r.product_id, r.carton_type, r.units, r.cartons, r.weight);
    elsif l.units_per_carton = r.units then
      if r.weight is not null and l.weight_per_carton is distinct from r.weight then
        raise exception '% is on this dispatch with % pieces a carton at % kg: the same pieces go with the same weight',
          r.name, l.units_per_carton, coalesce(l.weight_per_carton::text, 'no') using errcode = '22023';
      end if;
      update public.supplier_dispatch_lines set cartons = cartons + r.cartons
      where dispatch_id = p_dispatch and product_id = r.product_id and carton_type = r.carton_type;
    else
      -- Other pieces: more cartons of the line, each with a label request for its own pieces and weight.
      v_w := null;
      select q.weight into v_w from public.supplier_label_requests q
      where q.dispatch_id = p_dispatch and q.product_id = r.product_id and q.carton_type = r.carton_type and q.units = r.units
        and q.done_carton is null and q.weight is not null
      order by q.created_at
      limit 1;
      if v_w is not null and r.weight is not null and v_w <> r.weight then
        raise exception '% is on this dispatch with % pieces a carton at % kg: the same pieces go with the same weight',
          r.name, r.units, v_w using errcode = '22023';
      end if;
      update public.supplier_dispatch_lines set cartons = cartons + r.cartons
      where dispatch_id = p_dispatch and product_id = r.product_id and carton_type = r.carton_type;
      insert into public.supplier_label_requests (dispatch_id, supplier_id, product_id, carton_type, units, weight, created_by)
      select p_dispatch, p_supplier, r.product_id, r.carton_type, r.units, coalesce(r.weight, v_w), (select auth.uid())
      from generate_series(1, r.cartons);
    end if;
    if (select x.cartons from public.supplier_dispatch_lines x
        where x.dispatch_id = p_dispatch and x.product_id = r.product_id and x.carton_type = r.carton_type) > 5000 then
      raise exception 'a product holds 5,000 cartons at most on one dispatch' using errcode = '22023';
    end if;
    v_added := v_added + r.cartons;
  end loop;
  return v_added;
end $$;

revoke all on function private.supplier_dispatch_put(uuid, uuid, jsonb) from public, anon, authenticated;

-- As in 20261123115000, and the same product may come twice with other pieces or weight (supplier_dispatch_put).
create or replace function public.supplier_dispatch_create(p_supplier uuid, p_due date, p_note text, p_lines jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_number integer;
  v_total integer;
  v_bad text;
begin
  perform private.require_supplier_editor(p_supplier);
  if p_due is null or p_due < current_date - 7 or p_due > current_date + 365 then
    raise exception 'pick a dispatch date' using errcode = '22023';
  end if;
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) = 0 or jsonb_array_length(p_lines) > 200 then
    raise exception 'add at least one product' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_to_recordset(p_lines) as x(product_id uuid, cartons integer)
             where x.product_id is null or x.cartons is null or x.cartons < 1 or x.cartons > 5000) then
    raise exception 'every line needs a product and a number of cartons from 1' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_to_recordset(p_lines) as x(weight_per_carton numeric)
             where x.weight_per_carton is not null and (x.weight_per_carton <= 0 or x.weight_per_carton > 1000)) then
    raise exception 'a carton weight must be above 0 and at most 1,000 kg' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_to_recordset(p_lines) as x(product_id uuid)
             where not exists (select 1 from public.supplier_products p
                               where p.id = x.product_id and p.supplier_id = p_supplier and p.active)) then
    raise exception 'a product in the plan is not one of this supplier''s active products' using errcode = '22023';
  end if;
  -- Labels are printed by the inventory software for its own product, so every product needs its master SKU.
  select string_agg(distinct p.name, ', ') into v_bad
  from jsonb_to_recordset(p_lines) as x(product_id uuid)
  join public.supplier_products p on p.id = x.product_id
  where p.master_id is null;
  if v_bad is not null then
    raise exception 'set the VRPRIME master SKU first for: %', left(v_bad, 300) using errcode = '22023';
  end if;
  select sum(x.cartons) into v_total from jsonb_to_recordset(p_lines) as x(cartons integer);
  if v_total > 10000 then
    raise exception 'a dispatch holds 10,000 cartons at most' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtext('supplier_dispatch:' || p_supplier::text));
  select coalesce(max(d.number), 0) + 1 into v_number from public.supplier_dispatches d where d.supplier_id = p_supplier;

  insert into public.supplier_dispatches (supplier_id, number, due_on, note, created_by)
  values (p_supplier, v_number, p_due, nullif(left(btrim(coalesce(p_note, '')), 500), ''), (select auth.uid()))
  returning id into v_id;

  perform private.supplier_dispatch_put(v_id, p_supplier, p_lines);

  perform private.call_function('carton-labels', jsonb_build_object('job', 'issue', 'dispatch_id', v_id));
  return v_id;
end $$;

-- As in 20261124100000, and a product may come again with other pieces or weight (supplier_dispatch_put): more of its
-- line's pieces join the line; other pieces get their own labels.
create or replace function public.supplier_dispatch_add_lines(p_dispatch uuid, p_lines jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  d public.supplier_dispatches%rowtype;
  v_bad text;
  v_total integer;
  v_added integer;
begin
  select * into d from public.supplier_dispatches where id = p_dispatch for update;
  if not found then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  perform private.require_supplier_editor(d.supplier_id);
  if d.status not in ('planned', 'loading') then
    raise exception 'this dispatch is closed: make a new one for these products' using errcode = '22023';
  end if;
  if d.labels_run_at > now() - interval '90 seconds' then
    raise exception 'the labels are being made right now; wait a minute' using errcode = '22023';
  end if;
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) = 0 or jsonb_array_length(p_lines) > 200 then
    raise exception 'add at least one product' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_to_recordset(p_lines) as x(product_id uuid, cartons integer)
             where x.product_id is null or x.cartons is null or x.cartons < 1 or x.cartons > 5000) then
    raise exception 'every line needs a product and a number of cartons from 1' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_to_recordset(p_lines) as x(weight_per_carton numeric)
             where x.weight_per_carton is not null and (x.weight_per_carton <= 0 or x.weight_per_carton > 1000)) then
    raise exception 'a carton weight must be above 0 and at most 1,000 kg' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_to_recordset(p_lines) as x(product_id uuid)
             where not exists (select 1 from public.supplier_products p
                               where p.id = x.product_id and p.supplier_id = d.supplier_id and p.active)) then
    raise exception 'a product in the plan is not one of this supplier''s active products' using errcode = '22023';
  end if;
  select string_agg(distinct p.name, ', ') into v_bad
  from jsonb_to_recordset(p_lines) as x(product_id uuid)
  join public.supplier_products p on p.id = x.product_id
  where p.master_id is null;
  if v_bad is not null then
    raise exception 'set the VRPRIME master SKU first for: %', left(v_bad, 300) using errcode = '22023';
  end if;

  v_added := private.supplier_dispatch_put(d.id, d.supplier_id, p_lines);

  select sum(x.cartons) into v_total from public.supplier_dispatch_lines x where x.dispatch_id = d.id;
  if v_total > 10000 then
    raise exception 'a dispatch holds 10,000 cartons at most' using errcode = '22023';
  end if;

  perform private.call_function('carton-labels', jsonb_build_object('job', 'issue', 'dispatch_id', d.id));
  return v_added;
end $$;
