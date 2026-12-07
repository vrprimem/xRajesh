-- Selling speed, days of stock and production targets (the user, 2026-12-07: "predict what would be needed according
-- to the selling in near future, how many days of stock is left in vrprime inventory ... whenever stock goes below
-- minimum quantity ... send him alert with Target, date to fulfill, qty and urgency days of cover"). Their choices:
-- the selling speed comes from VRPRIME's stock going down day by day, each line's daily output is set by VRPRIME, goods
-- reach VRPRIME the day they leave, and a target is at least 10,000 units (more when the minimum needs more).
--
--   inventory_daily          per product and VRPRIME warehouse, per day in India: the pieces that went out (every drop
--                            seen between two stock syncs, added up; arrivals do not offset it) and the last count. Kept
--                            for the supplier's products at the supplier's warehouse only, 120 days.
--   supplier_lines           the supplier's production lines and what each makes in a day (VRPRIME sets them)
--   supplier_products.line_id the line a product is made on
--   private.supplier_plan    the numbers for one product: target, days left, date to fulfil, urgency
--   supplier_forecast        what Rajesh's dashboard shows: every product with its selling speed and days of stock, the
--                            live targets, and the lines. Rajesh and VRPRIME; the warehouse person is refused.
--   supplier_produce_check   now raises a target with its date and urgency, one notification per product
--
-- Selling speed: the pieces that went out on the last 14 full days that were recorded, divided by those days. Fewer
-- than 3 recorded days: not known yet. A stock correction downwards counts as going out.

-- ---------------------------------------------------------------------------
-- The daily record
-- ---------------------------------------------------------------------------

create table public.inventory_daily (
  code text not null references public.master_products (code) on update cascade on delete cascade,
  warehouse_id uuid not null references public.warehouses (id) on delete cascade,
  day date not null,
  sold integer not null default 0 check (sold >= 0),
  closing integer not null check (closing >= 0),
  primary key (code, warehouse_id, day)
);
create index inventory_daily_warehouse_idx on public.inventory_daily (warehouse_id);

alter table public.inventory_daily enable row level security;
revoke all on public.inventory_daily from public, anon, authenticated;
grant select on public.inventory_daily to authenticated;
grant all on public.inventory_daily to service_role;
create policy inventory_daily_select on public.inventory_daily for select to authenticated using ((select private.is_staff()));

-- Every stock save passes through here: a drop is added to the day's "went out", and the day's last count is kept.
create function private.inventory_daily_record() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.supplier_products p
                 join public.master_products m on m.id = p.master_id
                 join public.suppliers s on s.id = p.supplier_id
                 where m.code = new.code and s.warehouse_id = new.warehouse_id) then
    return null;
  end if;
  insert into public.inventory_daily (code, warehouse_id, day, sold, closing)
  values (new.code, new.warehouse_id, (now() at time zone 'Asia/Kolkata')::date,
          case when tg_op = 'UPDATE' then greatest(old.pieces - new.pieces, 0) else 0 end, new.pieces)
  on conflict (code, warehouse_id, day)
  do update set sold = public.inventory_daily.sold + excluded.sold, closing = excluded.closing;
  return null;
end $$;

create trigger inventory_stock_daily after insert or update of pieces, synced_at on public.inventory_stock
  for each row execute function private.inventory_daily_record();

-- ---------------------------------------------------------------------------
-- Lines
-- ---------------------------------------------------------------------------

create table public.supplier_lines (
  id uuid primary key default gen_random_uuid(),
  supplier_id uuid not null references public.suppliers (id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 80),
  daily_units integer not null check (daily_units between 1 and 1000000),
  position integer not null default 0,
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);
create unique index supplier_lines_name_idx on public.supplier_lines (supplier_id, lower(btrim(name)));
create index supplier_lines_updated_by_idx on public.supplier_lines (updated_by);

alter table public.supplier_lines enable row level security;
revoke all on public.supplier_lines from public, anon, authenticated;
grant select on public.supplier_lines to authenticated;
grant all on public.supplier_lines to service_role;
create policy supplier_lines_select on public.supplier_lines for select to authenticated using ((select private.can_see_supplier(supplier_id)));

alter table public.supplier_products add column line_id uuid references public.supplier_lines (id) on delete set null;
create index supplier_products_line_idx on public.supplier_products (line_id);

-- The five lines the user named, 2,000 a day each (about 10,000 a day in all) until VRPRIME sets them.
insert into public.supplier_lines (supplier_id, name, daily_units, position)
select s.id, l.name, 2000, l.position
from public.suppliers s
cross join (values ('Rat Balls', 1), ('Scratch removers', 2), ('Repellents 250 ml', 3), ('100 ml bottles', 4), ('500 ml cleaners', 5)) as l(name, position)
where not exists (select 1 from public.supplier_lines o where o.supplier_id = s.id);

update public.supplier_products p set line_id = l.id
from public.supplier_lines l
where l.supplier_id = p.supplier_id and p.line_id is null
  and ((l.name = 'Rat Balls' and p.name ilike '%rat ball%') or (l.name = 'Scratch removers' and p.name ilike '%scratch%'));

-- VRPRIME owner and admin add a line (p_line null) or change one. Returns its id.
create function public.supplier_line_save(p_supplier uuid, p_line uuid, p_name text, p_daily_units integer) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  perform private.require_staff();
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

-- VRPRIME owner and admin remove a line; its products are left without one.
create function public.supplier_line_delete(p_line uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_staff();
  delete from public.supplier_lines where id = p_line;
  if not found then
    raise exception 'that line was not found' using errcode = '22023';
  end if;
end $$;

-- VRPRIME owner and admin put a product on a line of its own supplier (null: no line).
create function public.supplier_product_set_line(p_product uuid, p_line uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_supplier uuid;
begin
  perform private.require_staff();
  select supplier_id into v_supplier from public.supplier_products where id = p_product;
  if v_supplier is null then
    raise exception 'that product was not found' using errcode = '22023';
  end if;
  if p_line is not null and not exists (select 1 from public.supplier_lines where id = p_line and supplier_id = v_supplier) then
    raise exception 'that line is not one of this supplier''s' using errcode = '22023';
  end if;
  update public.supplier_products set line_id = p_line where id = p_product;
end $$;

-- ---------------------------------------------------------------------------
-- The numbers
-- ---------------------------------------------------------------------------

-- Pieces that went out a day, from the last 14 full recorded days: (per day, days recorded). Null under 3 days.
create function private.supplier_sold_per_day(p_code text, p_warehouse uuid) returns table (per_day numeric, days integer)
language sql stable security definer set search_path = '' as $$
  select case when count(*) >= 3 then round(sum(d.sold)::numeric / count(*), 1) end, count(*)::integer
  from public.inventory_daily d
  where d.code = p_code and d.warehouse_id = p_warehouse
    and d.day < (now() at time zone 'Asia/Kolkata')::date
    and d.day >= (now() at time zone 'Asia/Kolkata')::date - 14
$$;

-- One product's plan. cover = in stock + on the way.
--   days_left    cover / selling speed (null while the speed is not known or nothing sells)
--   runs_out_on  today + whole days left: the date to fulfil, as goods arrive the day they leave
--   below_min_on the day it is expected to go under the minimum (null when already under, or not known)
--   target       when under the minimum: at least 10,000, or enough to reach twice the minimum, in full cartons
--   urgency      urgent (3 days or less, or nothing left), soon (7 days or less), planned (more), unknown (no speed)
create function private.supplier_plan(p_cover integer, p_min integer, p_per_carton integer, p_per_day numeric)
returns table (days_left numeric, runs_out_on date, below_min_on date, target integer, urgency text)
language sql stable set search_path = '' as $$
  with v as (
    select (now() at time zone 'Asia/Kolkata')::date as today,
           case when p_per_day > 0 then round(greatest(p_cover, 0) / p_per_day, 1) end as days_left
  )
  select v.days_left,
         case when v.days_left is not null then v.today + floor(v.days_left)::integer end,
         case when v.days_left is not null and p_min is not null and p_cover >= p_min then v.today + floor((p_cover - p_min) / p_per_day)::integer end,
         case when p_min is not null and p_cover < p_min then
           (ceil(greatest(10000, 2 * p_min - p_cover)::numeric / greatest(p_per_carton, 1)) * greatest(p_per_carton, 1))::integer end,
         case when p_cover <= 0 then 'urgent'
              when v.days_left is null then 'unknown'
              when v.days_left <= 3 then 'urgent'
              when v.days_left <= 7 then 'soon'
              else 'planned' end
  from v
$$;

alter table public.supplier_produce_requests
  add column make_by date,
  add column days_left numeric,
  add column sold_per_day numeric,
  add column urgency text check (urgency is null or urgency in ('urgent', 'soon', 'planned', 'unknown'));

-- What Rajesh's dashboard shows. One jsonb value:
--   today, synced_at
--   lines:    [{id, name, daily_units, position}]
--   products: [{product_id, name, line_id, units_per_carton, linked, stock, transit, min_units, sold_per_day,
--               sold_days, days_left, runs_out_on, below_min_on, urgency,
--               request: null or {id, status, target, make_by, raised_at, responded_at}}]
create function public.supplier_forecast(p_supplier uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_warehouse uuid;
begin
  perform private.require_supplier_editor(p_supplier);
  select warehouse_id into v_warehouse from public.suppliers where id = p_supplier;
  return jsonb_build_object(
    'today', (now() at time zone 'Asia/Kolkata')::date,
    'synced_at', (select last_ok_at from public.inventory_sync_state where id),
    'lines', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'daily_units', l.daily_units, 'position', l.position)
                                        order by l.position, l.name)
                       from public.supplier_lines l where l.supplier_id = p_supplier), '[]'::jsonb),
    'products', coalesce((
      select jsonb_agg(jsonb_build_object(
               'product_id', x.id, 'name', x.name, 'line_id', x.line_id, 'units_per_carton', x.units_per_carton,
               'linked', x.code is not null, 'stock', x.stock, 'transit', x.transit, 'min_units', x.min_units,
               'sold_per_day', sp.per_day, 'sold_days', coalesce(sp.days, 0),
               'days_left', pl.days_left, 'runs_out_on', pl.runs_out_on, 'below_min_on', pl.below_min_on, 'urgency', pl.urgency,
               'request', (select jsonb_build_object('id', q.id, 'status', q.status, 'target', q.suggested_units, 'make_by', q.make_by,
                                                     'raised_at', q.raised_at, 'responded_at', q.responded_at)
                           from public.supplier_produce_requests q
                           where q.product_id = x.id and q.status <> 'cleared' order by q.raised_at desc limit 1))
             order by x.name)
      from (
        select p.id, p.name, p.line_id, p.units_per_carton, m.code, th.min_units,
               coalesce(st.pieces, 0) as stock, coalesce(t.units, 0)::integer as transit
        from public.supplier_products p
        left join public.master_products m on m.id = p.master_id
        left join public.inventory_stock st on st.code = m.code and st.warehouse_id = v_warehouse
        left join private.supplier_in_transit(p_supplier) t on t.product_id = p.id
        left join public.supplier_thresholds th on th.product_id = p.id
        where p.supplier_id = p_supplier and p.active
      ) x
      left join lateral private.supplier_sold_per_day(x.code, v_warehouse) sp on x.code is not null
      left join lateral private.supplier_plan(x.stock + x.transit, x.min_units, x.units_per_carton, sp.per_day) pl on x.code is not null
    ), '[]'::jsonb)
  );
end $$;

-- ---------------------------------------------------------------------------
-- The alert
-- ---------------------------------------------------------------------------

-- Raises and clears targets. Run after each stock sync (cron, 10 and 40 past) and safe to run any time.
--   under the minimum, no live target -> a target (quantity, date to fulfil, urgency, days left) and one notification
--                                        per product to the supplier's owners
--   back at or above the minimum      -> the live target is cleared
-- Nothing is raised while the stock sync has not worked for a day (old numbers would raise false alarms).
create or replace function private.supplier_produce_check() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  s record;
  r record;
  v_raised integer := 0;
  u uuid;
  v_title text;
  v_body text;
begin
  delete from public.inventory_daily where day < (now() at time zone 'Asia/Kolkata')::date - 120;
  if not exists (select 1 from public.inventory_sync_state where id and last_ok_at > now() - interval '24 hours') then
    return 0;
  end if;
  for s in select id, warehouse_id from public.suppliers where active loop
    for r in
      select x.*, sp.per_day, pl.days_left, pl.runs_out_on, pl.target, pl.urgency
      from (
        select p.id as product_id, p.name, p.units_per_carton, th.min_units, m.code,
               coalesce(st.pieces, 0) as stock, coalesce(t.units, 0)::integer as transit,
               (select q.id from public.supplier_produce_requests q where q.product_id = p.id and q.status <> 'cleared') as live
        from public.supplier_products p
        join public.supplier_thresholds th on th.product_id = p.id
        join public.master_products m on m.id = p.master_id
        left join public.inventory_stock st on st.code = m.code and st.warehouse_id = s.warehouse_id
        left join private.supplier_in_transit(s.id) t on t.product_id = p.id
        where p.supplier_id = s.id and p.active
      ) x
      cross join lateral private.supplier_sold_per_day(x.code, s.warehouse_id) sp
      cross join lateral private.supplier_plan(x.stock + x.transit, x.min_units, x.units_per_carton, sp.per_day) pl
    loop
      if r.stock + r.transit < r.min_units and r.live is null then
        insert into public.supplier_produce_requests (supplier_id, product_id, stock_units, in_transit_units, min_units, suggested_units,
                                                      make_by, days_left, sold_per_day, urgency)
        values (s.id, r.product_id, r.stock, r.transit, r.min_units, r.target, r.runs_out_on, r.days_left, r.per_day, r.urgency);
        -- In Hinglish for Rajesh (the user, 2026-12-07: "Hinglish Needed for Rajesh").
        v_title := r.name || ' banao: ' || to_char(r.target, 'FM99,99,99,999') || ' pcs'
                   || coalesce(', ' || to_char(r.runs_out_on, 'FMDD Mon') || ' tak', '');
        v_body := case r.urgency when 'urgent' then 'Urgent. ' when 'soon' then 'Jaldi. ' else '' end
                  || case when r.days_left is null then 'VRPRIME mein minimum se neeche hai; roz kitna bikta hai abhi pata nahi.'
                          when r.days_left < 1 then 'VRPRIME mein 1 din se kam ka stock bacha hai.'
                          else 'VRPRIME mein ' || floor(r.days_left) || ' din ka stock bacha hai.' end;
        for u in select id from public.profiles where active and role = 'supplier_owner' and supplier_id = s.id loop
          insert into public.notifications (user_id, kind, url, title, body) values (u, 'supplier_produce', '/supplier', v_title, v_body);
        end loop;
        v_raised := v_raised + 1;
      elsif r.stock + r.transit >= r.min_units and r.live is not null then
        update public.supplier_produce_requests set status = 'cleared', cleared_at = now() where id = r.live;
      end if;
    end loop;
  end loop;
  return v_raised;
end $$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

revoke all on function private.inventory_daily_record(), private.supplier_sold_per_day(text, uuid),
  private.supplier_plan(integer, integer, integer, numeric), private.supplier_produce_check() from public, anon, authenticated;
grant execute on function private.supplier_sold_per_day(text, uuid), private.supplier_plan(integer, integer, integer, numeric),
  private.supplier_produce_check() to service_role;

revoke all on function public.supplier_line_save(uuid, uuid, text, integer), public.supplier_line_delete(uuid),
  public.supplier_product_set_line(uuid, uuid), public.supplier_forecast(uuid) from public, anon;
grant execute on function public.supplier_line_save(uuid, uuid, text, integer), public.supplier_line_delete(uuid),
  public.supplier_product_set_line(uuid, uuid), public.supplier_forecast(uuid) to authenticated, service_role;
