-- Pricing (the user, 2026-12-12: "Add 1 more page for Rajesh & Admin of Pricing where all products and raw material
-- prices will be shown and the input will be done by Rajesh & Admin only. Mahesh or any other person will not see this.
-- Later we will give an option to make a final bill with challan, so it will be easy to calculate the goods and profit
-- & loss").
--
--   supplier_prices   a price for one supply (per its unit: pcs, kg, litre) or one product (per piece, what VRPRIME
--                     pays), with its GST, from a day on. A change adds the day's price and keeps the old ones, so a
--                     bill can later use the price of the dispatch's day. One price a day per supply or product.
--
-- Who: the supplier's own owner login, and VRPRIME's owner and admin. Not the warehouse person, not another supplier.
-- (Unlike the money tables, which stay the supplier owner's alone.)
--
--   supplier_price_list(supplier)   every supply and product with its price today and the one before it
--   supplier_price_set(supplier, item, product, price, gst)   sets today's price (India's day)

create table public.supplier_prices (
  id bigint generated always as identity primary key,
  supplier_id uuid not null references public.suppliers (id) on delete cascade,
  item_id uuid references public.supplier_items (id) on delete cascade,
  product_id uuid references public.supplier_products (id) on delete cascade,
  price numeric(14, 4) not null check (price >= 0 and price <= 100000000),
  gst_pct numeric(5, 2) not null default 0 check (gst_pct >= 0 and gst_pct <= 40),
  from_day date not null,
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now(),
  constraint supplier_prices_one_thing check ((item_id is null) <> (product_id is null))
);
create unique index supplier_prices_item_day on public.supplier_prices (item_id, from_day) where item_id is not null;
create unique index supplier_prices_product_day on public.supplier_prices (product_id, from_day) where product_id is not null;
create index supplier_prices_supplier_idx on public.supplier_prices (supplier_id);
create index supplier_prices_updated_by_idx on public.supplier_prices (updated_by);

-- The supplier's owner (its own supplier) or VRPRIME's owner and admin.
create function private.can_price(p_supplier uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(private.is_money_owner(p_supplier) or private.is_staff(), false)
$$;

alter table public.supplier_prices enable row level security;
create policy supplier_prices_select on public.supplier_prices for select to authenticated using ((select private.can_price(supplier_id)));
revoke all on public.supplier_prices from public, anon, authenticated;
grant select on public.supplier_prices to authenticated;
grant all on public.supplier_prices to service_role;

create function public.supplier_price_list(p_supplier uuid)
returns table (kind text, id uuid, name text, unit text, active boolean, price numeric, gst_pct numeric, from_day date,
               prev_price numeric, prev_from date)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if not private.can_price(p_supplier) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return query
  with things as (
    select 'item'::text as kind, i.id, i.name, i.unit, i.active from public.supplier_items i where i.supplier_id = p_supplier
    union all
    select 'product', p.id, p.name, 'pcs', p.active from public.supplier_products p where p.supplier_id = p_supplier
  ), ranked as (
    select coalesce(s.item_id, s.product_id) as thing, s.price, s.gst_pct, s.from_day,
           row_number() over (partition by coalesce(s.item_id, s.product_id) order by s.from_day desc) as n
    from public.supplier_prices s
    where s.supplier_id = p_supplier and s.from_day <= v_today
  )
  select t.kind, t.id, t.name, t.unit, t.active, c.price, c.gst_pct, c.from_day, b.price, b.from_day
  from things t
  left join ranked c on c.thing = t.id and c.n = 1
  left join ranked b on b.thing = t.id and b.n = 2
  order by t.kind, t.name;
end $$;

create function public.supplier_price_set(p_supplier uuid, p_item uuid, p_product uuid, p_price numeric, p_gst numeric)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if not private.can_price(p_supplier) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if (p_item is null) = (p_product is null) then
    raise exception 'choose one supply or product' using errcode = '22023';
  end if;
  if p_item is not null and not exists (select 1 from public.supplier_items where id = p_item and supplier_id = p_supplier) then
    raise exception 'that supply was not found' using errcode = '22023';
  end if;
  if p_product is not null and not exists (select 1 from public.supplier_products where id = p_product and supplier_id = p_supplier) then
    raise exception 'that product was not found' using errcode = '22023';
  end if;
  if p_price is null or p_price < 0 or p_price > 100000000 then
    raise exception 'the price must be a number from 0' using errcode = '22023';
  end if;
  if p_gst is null or p_gst < 0 or p_gst > 40 then
    raise exception 'GST must be from 0 to 40 percent' using errcode = '22023';
  end if;
  if p_item is not null then
    insert into public.supplier_prices (supplier_id, item_id, price, gst_pct, from_day, updated_by)
    values (p_supplier, p_item, round(p_price, 4), round(p_gst, 2), v_today, (select auth.uid()))
    on conflict (item_id, from_day) where item_id is not null
    do update set price = excluded.price, gst_pct = excluded.gst_pct, updated_by = excluded.updated_by, updated_at = now();
  else
    insert into public.supplier_prices (supplier_id, product_id, price, gst_pct, from_day, updated_by)
    values (p_supplier, p_product, round(p_price, 4), round(p_gst, 2), v_today, (select auth.uid()))
    on conflict (product_id, from_day) where product_id is not null
    do update set price = excluded.price, gst_pct = excluded.gst_pct, updated_by = excluded.updated_by, updated_at = now();
  end if;
end $$;

revoke all on function private.can_price(uuid) from public, anon;
grant execute on function private.can_price(uuid) to authenticated, service_role;
revoke all on function public.supplier_price_list(uuid), public.supplier_price_set(uuid, uuid, uuid, numeric, numeric) from public, anon;
grant execute on function public.supplier_price_list(uuid), public.supplier_price_set(uuid, uuid, uuid, numeric, numeric) to authenticated, service_role;
