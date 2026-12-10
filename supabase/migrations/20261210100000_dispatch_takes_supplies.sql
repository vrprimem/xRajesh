-- Closing a dispatch takes the supplies off (the user, 2026-12-10, after dispatch 13 went out with 150 cartons and no
-- bottle or chemical came off: nobody had entered production).
--
-- Supplies come off only through production (supplier_production_save, by the recipes). Now, when a dispatch becomes
-- closed, each of its products is checked against the ready stock: the pieces loaded that production (and counts)
-- did not already cover are entered as production of that product, by the dispatch ("Dispatch 13 (auto)"), and the
-- supplies come off by its recipe as for any production. Production entered beforehand is used first, so nothing comes
-- off twice. A product without a recipe still gets the production entry (its ready stock stays right), but nothing
-- comes off until it has a recipe.
--
--   supplier_production.dispatch_id   the dispatch an entry was made for; deleting that dispatch takes the entry and
--                                     its supply moves with it (both cascade), so the supplies come back.
--   private.supplier_dispatch_take    does it for one dispatch; run by a trigger when a dispatch becomes closed.
--
-- Dispatches closed from 2026-12-10 on (dispatch 13) are done once here, as if closed now.

alter table public.supplier_production
  add column dispatch_id uuid references public.supplier_dispatches (id) on delete cascade;
create index supplier_production_dispatch_idx on public.supplier_production (dispatch_id) where dispatch_id is not null;

create function private.supplier_dispatch_take(p_dispatch uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  d public.supplier_dispatches%rowtype;
  r record;
  v_ever boolean;
  v_short integer;
  v_cartons numeric;
  v_id uuid;
  v_n integer := 0;
begin
  select * into d from public.supplier_dispatches where id = p_dispatch;
  if not found or d.status not in ('closed', 'received') then
    return 0;
  end if;
  -- Done once per dispatch.
  if exists (select 1 from public.supplier_production where dispatch_id = d.id) then
    return 0;
  end if;
  for r in
    select k.product_id, sum(k.units)::integer as units, count(*)::integer as cartons,
           min((coalesce(k.loaded_at, k.created_at) at time zone 'Asia/Kolkata')::date) as first_day
    from public.supplier_cartons k
    where k.dispatch_id = d.id and k.status = 'loaded'
    group by k.product_id
  loop
    v_ever := exists (select 1 from public.supplier_production x where x.product_id = r.product_id)
           or exists (select 1 from public.supplier_stock_counts c where c.product_id = r.product_id);
    -- The ready stock already has these cartons taken off: what it is short by is what was never entered as made.
    v_short := case when v_ever then least(r.units, greatest(0, -private.ready_units(r.product_id))) else r.units end;
    continue when v_short < 1;
    v_cartons := round(r.cartons::numeric * v_short / r.units);
    insert into public.supplier_production (supplier_id, product_id, made_on, units, note, created_by, dispatch_id)
    values (d.supplier_id, r.product_id, least(r.first_day, (now() at time zone 'Asia/Kolkata')::date), v_short,
            'Dispatch ' || d.number || ' (auto)', (select auth.uid()), d.id)
    returning id into v_id;
    insert into public.supplier_item_moves (supplier_id, item_id, qty, reason, production_id, moved_on, created_by)
    select d.supplier_id, u.item_id, -u.used, 'production', v_id, least(r.first_day, (now() at time zone 'Asia/Kolkata')::date), (select auth.uid())
    from (select rc.item_id,
                 round(case when rc.per = 'carton' then rc.qty * v_cartons else rc.qty * v_short end, 4) as used
          from public.supplier_recipes rc
          where rc.product_id = r.product_id) u
    where u.used > 0;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

create function private.supplier_dispatch_take_trigger() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.supplier_dispatch_take(new.id);
  return null;
end $$;

create trigger supplier_dispatches_take_supplies
  after update of status on public.supplier_dispatches
  for each row when (new.status = 'closed' and old.status is distinct from 'closed')
  execute function private.supplier_dispatch_take_trigger();

revoke all on function private.supplier_dispatch_take(uuid), private.supplier_dispatch_take_trigger() from public, anon, authenticated;
grant execute on function private.supplier_dispatch_take(uuid) to service_role;

-- Once: the dispatches already closed since 2026-12-10.
select private.supplier_dispatch_take(id) from public.supplier_dispatches
where status in ('closed', 'received') and closed_at >= timestamptz '2026-12-10 00:00 Asia/Kolkata';
