-- Rajesh takes a target out of production until a date (the user, 2026-12-07: "give him option to remove anything from
-- production and let him give the date to make it possible because sometimes rajesh dont have raw material for the
-- product to make ... let us know the timing so we can predict and give him targets accordingly").
--
--   supplier_produce_requests.hold_until   the first day he can make it again (null: not held)
--                            .hold_reason  material, machine, labour or other
--                            .hold_note    his words, e.g. which material
--   supplier_target_hold     Rajesh (or VRPRIME) holds a target until a date, or puts it back (date null). VRPRIME's
--                            owner and admins are told either way.
--   supplier_forecast        now returns the hold with each target, so the line plan starts a held target on its date.
--
-- A held target stays a target: it is still cleared when stock is back at the minimum, and it still counts as live.

alter table public.supplier_produce_requests
  add column hold_until date,
  add column hold_reason text check (hold_reason is null or hold_reason in ('material', 'machine', 'labour', 'other')),
  add column hold_note text check (hold_note is null or length(hold_note) between 1 and 200),
  add column held_by uuid references public.profiles (id) on delete set null,
  add column held_at timestamptz,
  add constraint supplier_produce_requests_hold_check check ((hold_until is null) = (hold_reason is null));
create index supplier_produce_requests_held_by_idx on public.supplier_produce_requests (held_by);

-- Hold a target until p_until (from tomorrow up to 6 months ahead) with a reason and a note, or put it back in
-- production (p_until null). Rajesh and VRPRIME; the warehouse person is refused.
create function public.supplier_target_hold(p_request uuid, p_until date, p_reason text, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  q public.supplier_produce_requests%rowtype;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_product text;
  v_supplier text;
  v_title text;
  v_body text;
  u uuid;
begin
  select * into q from public.supplier_produce_requests where id = p_request for update;
  if not found then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  perform private.require_supplier_editor(q.supplier_id);
  if q.status in ('cleared', 'dispatched') then
    raise exception 'this target is already closed' using errcode = '22023';
  end if;
  select p.name, s.name into v_product, v_supplier
  from public.supplier_products p join public.suppliers s on s.id = p.supplier_id where p.id = q.product_id;

  if p_until is null then
    if q.hold_until is null then
      return;
    end if;
    update public.supplier_produce_requests
    set hold_until = null, hold_reason = null, hold_note = null, held_by = (select auth.uid()), held_at = now()
    where id = q.id;
    v_title := v_supplier || ' can make ' || v_product || ' again';
    v_body := 'It is back in the production plan. Target ' || to_char(q.suggested_units, 'FM99,99,99,999') || ' pcs.';
  else
    if p_until <= v_today or p_until > v_today + 180 then
      raise exception 'pick a date from tomorrow up to 6 months ahead' using errcode = '22023';
    end if;
    if p_reason is null or p_reason not in ('material', 'machine', 'labour', 'other') then
      raise exception 'say why it cannot be made now' using errcode = '22023';
    end if;
    if length(v_note) > 200 then
      raise exception 'keep the note under 200 letters' using errcode = '22023';
    end if;
    if p_reason = 'other' and v_note is null then
      raise exception 'write a few words on why' using errcode = '22023';
    end if;
    update public.supplier_produce_requests
    set hold_until = p_until, hold_reason = p_reason, hold_note = v_note, held_by = (select auth.uid()), held_at = now()
    where id = q.id;
    v_title := v_supplier || ' cannot make ' || v_product || ' until ' || to_char(p_until, 'FMDD Mon');
    v_body := case p_reason when 'material' then 'No raw material' when 'machine' then 'Machine or line problem'
                            when 'labour' then 'No labour' else 'Other reason' end
              || coalesce(': ' || v_note, '') || '. Target ' || to_char(q.suggested_units, 'FM99,99,99,999') || ' pcs'
              || coalesce('; VRPRIME stock runs out ' || to_char(q.make_by, 'FMDD Mon'), '') || '.';
  end if;
  for u in select id from public.profiles where active and role in ('owner', 'admin') loop
    insert into public.notifications (user_id, kind, url, title, body)
    values (u, 'supplier_produce', '/suppliers/' || q.supplier_id::text, v_title, v_body);
  end loop;
end $$;

-- As in 20261207100000, plus the hold on each target.
create or replace function public.supplier_forecast(p_supplier uuid) returns jsonb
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
                                                     'raised_at', q.raised_at, 'responded_at', q.responded_at,
                                                     'hold_until', q.hold_until, 'hold_reason', q.hold_reason, 'hold_note', q.hold_note)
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

revoke all on function public.supplier_target_hold(uuid, date, text, text) from public, anon;
grant execute on function public.supplier_target_hold(uuid, date, text, text) to authenticated, service_role;
