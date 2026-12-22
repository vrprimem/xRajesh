-- QC of a supplier's cartons when they reach VRPRIME (the user, 2026-12-22): every carton is scanned and weighed, the
-- weight says how many pieces are inside, and that is matched with its label. Weight cannot show quality, and in a big
-- carton cannot always show one missing piece, so some cartons are also opened and counted.
--
--   supplier_qc_weights     what one piece and one empty carton of a product weigh, by VRPRIME's own scale. Never the
--                           supplier's carton weight: a short carton he weighed himself would match his own number.
--   supplier_qc_dispatches  a dispatch whose check has begun, and when it was finished
--   supplier_qc_checks      one carton's check: its weight, the pieces that makes, what was found, approved or rejected.
--                           The weights it was judged by are copied, so weighing the product again changes no old check
--   private.supplier_qc_picks  the cartons to open, picked at random when the check begins (1 in 10, at least 2). Not
--                           readable: a carton is only said to be one when it has been weighed
--
-- The light, for a carton that should weigh E (empty carton + pieces) and weighs W:
--   green   W is within half a piece of E
--   red     W is off by more than half a piece plus the product's normal variation (its fill; 1% unless set)
--   yellow  between the two: count it by hand
-- Approving needs a count for yellow, red and picked cartons.
--
-- Only VRPRIME's owner and admins, reading too. Nothing here changes a dispatch, a bill, stock or the inventory software.

create table public.supplier_qc_weights (
  product_id uuid primary key references public.supplier_products (id) on delete cascade,
  supplier_id uuid not null references public.suppliers (id) on delete cascade,
  sample_pieces integer not null check (sample_pieces between 1 and 10000),
  sample_kg numeric(9, 3) not null check (sample_kg > 0 and sample_kg <= 1000),
  empty_kg numeric(9, 3) not null check (empty_kg >= 0 and empty_kg <= 100),
  variation_pct numeric(4, 2) not null default 1 check (variation_pct between 0 and 10),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles (id) on delete set null
);
create index supplier_qc_weights_supplier_idx on public.supplier_qc_weights (supplier_id);
create index supplier_qc_weights_updated_by_idx on public.supplier_qc_weights (updated_by);

create table public.supplier_qc_dispatches (
  dispatch_id uuid primary key references public.supplier_dispatches (id) on delete cascade,
  supplier_id uuid not null references public.suppliers (id) on delete cascade,
  started_at timestamptz not null default now(),
  started_by uuid references public.profiles (id) on delete set null,
  finished_at timestamptz,
  finished_by uuid references public.profiles (id) on delete set null
);
create index supplier_qc_dispatches_supplier_idx on public.supplier_qc_dispatches (supplier_id);
create index supplier_qc_dispatches_started_by_idx on public.supplier_qc_dispatches (started_by);
create index supplier_qc_dispatches_finished_by_idx on public.supplier_qc_dispatches (finished_by);

create table public.supplier_qc_checks (
  carton_id uuid primary key references public.supplier_cartons (id) on delete cascade,
  dispatch_id uuid not null references public.supplier_qc_dispatches (dispatch_id) on delete cascade,
  supplier_id uuid not null references public.suppliers (id) on delete cascade,
  -- What the label says, and the weights it was judged by.
  units integer not null,
  piece_kg numeric(12, 6) not null check (piece_kg > 0),
  empty_kg numeric(9, 3) not null,
  variation_pct numeric(4, 2) not null,
  weight_kg numeric(9, 3) not null check (weight_kg > 0 and weight_kg <= 1000),
  -- The pieces that weight makes.
  by_weight integer not null check (by_weight >= 0),
  light text not null check (light in ('green', 'yellow', 'red')),
  picked boolean not null,
  -- How often it was weighed: more than once is worth a look.
  weighed integer not null default 1,
  weighed_at timestamptz not null default now(),
  weighed_by uuid references public.profiles (id) on delete set null,
  counted integer check (counted is null or counted between 0 and 100000),
  problems text[] not null default '{}'
    check (problems <@ array['leaking', 'broken', 'sticker', 'wrong_product', 'carton_damaged', 'other']::text[]),
  note text check (note is null or length(note) <= 500),
  photo_path text check (photo_path is null or length(photo_path) <= 300),
  verdict text not null default 'open' check (verdict in ('open', 'approved', 'rejected')),
  decided_at timestamptz,
  decided_by uuid references public.profiles (id) on delete set null
);
create index supplier_qc_checks_dispatch_idx on public.supplier_qc_checks (dispatch_id);
create index supplier_qc_checks_supplier_idx on public.supplier_qc_checks (supplier_id);
create index supplier_qc_checks_weighed_by_idx on public.supplier_qc_checks (weighed_by);
create index supplier_qc_checks_decided_by_idx on public.supplier_qc_checks (decided_by);

create table private.supplier_qc_picks (
  carton_id uuid primary key references public.supplier_cartons (id) on delete cascade,
  dispatch_id uuid not null references public.supplier_dispatches (id) on delete cascade
);
create index supplier_qc_picks_dispatch_idx on private.supplier_qc_picks (dispatch_id);
alter table private.supplier_qc_picks enable row level security;
revoke all on private.supplier_qc_picks from public, anon, authenticated;

do $$
declare
  t text;
begin
  foreach t in array array['supplier_qc_weights', 'supplier_qc_dispatches', 'supplier_qc_checks'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    -- VRPRIME only: not the supplier, whose goods are being checked.
    execute format('create policy %I on public.%I for select to authenticated using ((select private.is_staff()))', t || '_select', t);
  end loop;
end $$;

-- What a product weighs: p_pieces of it weighed together, and one empty carton with its packing.
create function public.supplier_qc_weight_set(p_product uuid, p_pieces integer, p_kg numeric, p_empty_kg numeric, p_variation numeric default 1) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_supplier uuid;
begin
  perform private.require_staff();
  select supplier_id into v_supplier from public.supplier_products where id = p_product;
  if not found then
    raise exception 'that product was not found' using errcode = '22023';
  end if;
  if p_pieces is null or p_pieces not between 1 and 10000 then
    raise exception 'enter how many pieces you weighed together' using errcode = '22023';
  end if;
  if p_kg is null or round(p_kg, 3) <= 0 or p_kg > 1000 then
    raise exception 'enter what those pieces weigh, in kg' using errcode = '22023';
  end if;
  if p_empty_kg is null or p_empty_kg < 0 or p_empty_kg > 100 then
    raise exception 'enter what one empty carton weighs, in kg' using errcode = '22023';
  end if;
  if p_variation is null or p_variation < 0 or p_variation > 10 then
    raise exception 'the normal variation is 0 to 10 percent' using errcode = '22023';
  end if;
  insert into public.supplier_qc_weights (product_id, supplier_id, sample_pieces, sample_kg, empty_kg, variation_pct, updated_by)
  values (p_product, v_supplier, p_pieces, round(p_kg, 3), round(p_empty_kg, 3), round(p_variation, 2), (select auth.uid()))
  on conflict (product_id) do update
    set sample_pieces = excluded.sample_pieces, sample_kg = excluded.sample_kg, empty_kg = excluded.empty_kg,
        variation_pct = excluded.variation_pct, updated_at = now(), updated_by = excluded.updated_by;
end $$;

-- One carton weighed. Answers {ok: true, carton, light, by_weight, picked} or {ok: false, reason[, number, challan_no, product_id]}:
--   unknown      no such label of this supplier          other_dispatch  a carton of another dispatch (which one)
--   not_loaded   on this dispatch, but never scanned when it was loaded          void  a cancelled label
--   no_weights   the product has not been weighed yet    done  already approved or rejected (undo that first)
create function public.supplier_qc_weigh(p_dispatch uuid, p_code text, p_kg numeric) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_code text := regexp_replace(coalesce(p_code, ''), '\s', '', 'g');
  v_uid uuid := (select auth.uid());
  d public.supplier_dispatches%rowtype;
  c public.supplier_cartons%rowtype;
  w public.supplier_qc_weights%rowtype;
  k public.supplier_qc_checks%rowtype;
  v_piece numeric;
  v_off numeric;
  v_light text;
  v_by integer;
  v_picked boolean;
  v_kg numeric := round(p_kg, 3);
begin
  perform private.require_staff();
  select * into d from public.supplier_dispatches where id = p_dispatch for update;
  if not found then
    raise exception 'that dispatch was not found' using errcode = '22023';
  end if;
  if d.status not in ('closed', 'received') then
    raise exception 'this dispatch has not left the supplier yet' using errcode = '22023';
  end if;
  if exists (select 1 from public.supplier_qc_dispatches where dispatch_id = d.id and finished_at is not null) then
    raise exception 'this dispatch''s QC is finished: open it again to change it' using errcode = '22023';
  end if;

  select * into c from public.supplier_cartons where barcode = v_code and supplier_id = d.supplier_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'unknown');
  end if;
  if c.dispatch_id <> d.id then
    return (select jsonb_build_object('ok', false, 'reason', 'other_dispatch', 'number', o.number, 'challan_no', o.challan_no)
            from public.supplier_dispatches o where o.id = c.dispatch_id);
  end if;
  if c.status <> 'loaded' then
    return jsonb_build_object('ok', false, 'reason', case when c.status = 'void' then 'void' else 'not_loaded' end);
  end if;
  select * into k from public.supplier_qc_checks where carton_id = c.id for update;
  if found and k.verdict <> 'open' then
    return jsonb_build_object('ok', false, 'reason', 'done');
  end if;
  select * into w from public.supplier_qc_weights where product_id = c.product_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'no_weights', 'product_id', c.product_id);
  end if;
  if v_kg is null or v_kg <= 0 or v_kg > 1000 then
    raise exception 'enter the carton''s weight in kg' using errcode = '22023';
  end if;

  -- The first carton of a dispatch begins its check, and picks the cartons to open.
  insert into public.supplier_qc_dispatches (dispatch_id, supplier_id, started_by) values (d.id, d.supplier_id, v_uid)
  on conflict (dispatch_id) do nothing;
  if found then
    insert into private.supplier_qc_picks (carton_id, dispatch_id)
    select x.id, d.id from public.supplier_cartons x
    where x.dispatch_id = d.id and x.status = 'loaded'
    order by random()
    limit greatest(2, ceil((select count(*) from public.supplier_cartons y where y.dispatch_id = d.id and y.status = 'loaded') / 10.0));
  end if;
  v_picked := exists (select 1 from private.supplier_qc_picks where carton_id = c.id);

  v_piece := w.sample_kg / w.sample_pieces;
  v_off := abs(v_kg - w.empty_kg - c.units * v_piece);
  v_by := greatest(0, round((v_kg - w.empty_kg) / v_piece))::integer;
  v_light := case
    when v_off <= v_piece / 2 then 'green'
    when v_off > v_piece / 2 + c.units * v_piece * w.variation_pct / 100 then 'red'
    else 'yellow' end;

  insert into public.supplier_qc_checks (carton_id, dispatch_id, supplier_id, units, piece_kg, empty_kg, variation_pct, weight_kg, by_weight, light, picked, weighed_by)
  values (c.id, d.id, d.supplier_id, c.units, v_piece, w.empty_kg, w.variation_pct, v_kg, v_by, v_light, v_picked, v_uid)
  on conflict (carton_id) do update
    set units = excluded.units, piece_kg = excluded.piece_kg, empty_kg = excluded.empty_kg, variation_pct = excluded.variation_pct,
        weight_kg = excluded.weight_kg, by_weight = excluded.by_weight, light = excluded.light, picked = excluded.picked,
        weighed = public.supplier_qc_checks.weighed + 1, weighed_at = now(), weighed_by = excluded.weighed_by;
  return jsonb_build_object('ok', true, 'carton', c.id, 'light', v_light, 'by_weight', v_by, 'picked', v_picked);
end $$;

-- Approves or rejects a weighed carton. p_counted: the pieces counted by hand, needed to approve a yellow, red or picked
-- carton. A rejection says why: a problem, a note, or a count that is not the label's.
create function public.supplier_qc_decide(p_carton uuid, p_approve boolean, p_counted integer default null, p_problems text[] default '{}',
                                          p_note text default null, p_photo text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  k public.supplier_qc_checks%rowtype;
  v_problems text[] := coalesce(p_problems, '{}');
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  perform private.require_staff();
  select * into k from public.supplier_qc_checks where carton_id = p_carton for update;
  if not found then
    raise exception 'weigh this carton first' using errcode = '22023';
  end if;
  if exists (select 1 from public.supplier_qc_dispatches where dispatch_id = k.dispatch_id and finished_at is not null) then
    raise exception 'this dispatch''s QC is finished: open it again to change it' using errcode = '22023';
  end if;
  if k.verdict <> 'open' then
    raise exception 'this carton is already decided' using errcode = '22023';
  end if;
  if p_approve is null then
    raise exception 'approve or reject the carton' using errcode = '22023';
  end if;
  if p_counted is not null and p_counted not between 0 and 100000 then
    raise exception 'the count is not understood' using errcode = '22023';
  end if;
  if not (v_problems <@ array['leaking', 'broken', 'sticker', 'wrong_product', 'carton_damaged', 'other']::text[]) then
    raise exception 'that problem is not understood' using errcode = '22023';
  end if;
  if length(v_note) > 500 then
    raise exception 'the note is at most 500 letters' using errcode = '22023';
  end if;
  if p_photo is not null and p_photo !~ ('^' || k.supplier_id::text || '/qc/[0-9a-f-]{36}\.jpg$') then
    raise exception 'that photo is not understood' using errcode = '22023';
  end if;
  if p_approve and p_counted is null and (k.light <> 'green' or k.picked) then
    raise exception 'open this carton and count it before approving' using errcode = '22023';
  end if;
  if not p_approve and v_problems = '{}' and v_note is null and (p_counted is null or p_counted = k.units) then
    raise exception 'say why it is rejected' using errcode = '22023';
  end if;
  update public.supplier_qc_checks
     set verdict = case when p_approve then 'approved' else 'rejected' end, counted = p_counted, problems = v_problems, note = v_note,
         photo_path = p_photo, decided_at = now(), decided_by = (select auth.uid())
   where carton_id = k.carton_id;
end $$;

-- Takes a decision back; the carton keeps its weight, and what was found stays filled in.
create function public.supplier_qc_undo(p_carton uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_staff();
  update public.supplier_qc_checks k set verdict = 'open', decided_at = null, decided_by = null
  where k.carton_id = p_carton and k.verdict <> 'open'
    and not exists (select 1 from public.supplier_qc_dispatches q where q.dispatch_id = k.dispatch_id and q.finished_at is not null);
  if not found then
    raise exception 'there is no decision to undo on this carton' using errcode = '22023';
  end if;
end $$;

-- Finishes a dispatch's QC (p_done), or opens it again. The loaded cartons not weighed by then are its missing ones.
create function public.supplier_qc_finish(p_dispatch uuid, p_done boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  q public.supplier_qc_dispatches%rowtype;
begin
  perform private.require_staff();
  select * into q from public.supplier_qc_dispatches where dispatch_id = p_dispatch for update;
  if not found then
    raise exception 'weigh the first carton to begin' using errcode = '22023';
  end if;
  if coalesce(p_done, false) then
    if exists (select 1 from public.supplier_qc_checks where dispatch_id = p_dispatch and verdict = 'open') then
      raise exception 'approve or reject every weighed carton first' using errcode = '22023';
    end if;
    update public.supplier_qc_dispatches set finished_at = now(), finished_by = (select auth.uid())
    where dispatch_id = p_dispatch and finished_at is null;
  else
    update public.supplier_qc_dispatches set finished_at = null, finished_by = null where dispatch_id = p_dispatch;
  end if;
end $$;

revoke all on function public.supplier_qc_weight_set(uuid, integer, numeric, numeric, numeric), public.supplier_qc_weigh(uuid, text, numeric),
  public.supplier_qc_decide(uuid, boolean, integer, text[], text, text), public.supplier_qc_undo(uuid), public.supplier_qc_finish(uuid, boolean) from public, anon;
grant execute on function public.supplier_qc_weight_set(uuid, integer, numeric, numeric, numeric), public.supplier_qc_weigh(uuid, text, numeric),
  public.supplier_qc_decide(uuid, boolean, integer, text[], text, text), public.supplier_qc_undo(uuid), public.supplier_qc_finish(uuid, boolean) to authenticated, service_role;
