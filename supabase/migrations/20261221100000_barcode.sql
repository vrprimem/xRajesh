-- Barcodes for the supplier's supplies (the user, 2026-12-21): the supplier's own barcode system, built like VRPRIME's
-- inventory software but entirely separate from it. Nothing here reads or writes the inventory software; its labels
-- (serials starting with 1) are only recognised, to say "this is a VRPRIME label".
--
-- Scanning replaces typing goods in at the godown: a box is labelled, scanned in, and its pieces are on the supply's
-- stock. Supplies used to make products still come off by the recipe ("Aaj banaya" and dispatch closing, as before), so
-- the stock is never taken off twice; scanning a box "khatam" only marks the label finished. A box that leaves another
-- way (returned, damaged) is scanned "bahar" and its pieces come off. One place: the factory (code 01).
--
--   supplier_items        + item_no: a short number for the serials; + piece_code: the supply's piece barcode
--                         ("9" and 7 digits, the same on every piece, made by itself)
--   supplier_boxes        one label per box: serial "2" + place 01 + item_no (5 digits) + 8 random digits (16 digits),
--                         what the box holds, and where it is: printed -> in -> used (khatam) or gone (bahar); void when
--                         cancelled before it was scanned
--   supplier_barcode_scans every scan, for the log and for undo
--   supplier_item_moves   + reason 'scan': a piece or box taken off by scanning. Goods in by scanning is 'received',
--                         as typed goods in was, so the day book and the godown show it as before
--
-- Who: the supplier's owner (and VRPRIME) make and cancel labels; the warehouse person scans and undoes his own scans
-- of today. Reading: the supplier's logins and VRPRIME.

alter table public.supplier_item_moves drop constraint supplier_item_moves_reason_check;
alter table public.supplier_item_moves
  add constraint supplier_item_moves_reason_check check (reason in ('purchase', 'production', 'count', 'received', 'scan'));

create sequence private.supplier_item_no_seq as integer start 1 maxvalue 99999;
alter table public.supplier_items
  add column item_no integer,
  add column piece_code text check (piece_code is null or piece_code ~ '^9[0-9]{7}$');

-- A piece code no supply has yet.
create function private.supplier_new_piece_code() returns text
language plpgsql volatile security definer set search_path = '' as $$
declare
  v text;
begin
  loop
    v := '9' || lpad(floor(random() * 10000000)::bigint::text, 7, '0');
    exit when not exists (select 1 from public.supplier_items where piece_code = v);
  end loop;
  return v;
end $$;

do $$
declare
  r record;
begin
  for r in select id from public.supplier_items order by created_at, id loop
    update public.supplier_items
       set item_no = nextval('private.supplier_item_no_seq'), piece_code = private.supplier_new_piece_code()
     where id = r.id;
  end loop;
end $$;

-- New supplies get both by themselves.
create function private.supplier_item_codes() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.item_no := coalesce(new.item_no, nextval('private.supplier_item_no_seq'));
  new.piece_code := coalesce(new.piece_code, private.supplier_new_piece_code());
  return new;
end $$;
create trigger supplier_items_codes before insert on public.supplier_items
  for each row execute function private.supplier_item_codes();

alter table public.supplier_items
  alter column item_no set not null,
  alter column piece_code set not null;
create unique index supplier_items_item_no_idx on public.supplier_items (item_no);
create unique index supplier_items_piece_code_idx on public.supplier_items (piece_code);

create table public.supplier_boxes (
  serial text primary key check (serial ~ '^201[0-9]{13}$'),
  supplier_id uuid not null references public.suppliers (id) on delete cascade,
  item_id uuid not null references public.supplier_items (id) on delete cascade,
  qty numeric(14, 3) not null check (qty > 0 and qty <= 1000000000),
  state text not null default 'printed' check (state in ('printed', 'in', 'used', 'gone', 'void')),
  printed_at timestamptz not null default now(),
  printed_by uuid references public.profiles (id) on delete set null,
  in_at timestamptz,
  out_at timestamptz,
  -- The goods-in move the box made; a reset that wipes the moves takes its label with it.
  in_move bigint references public.supplier_item_moves (id) on delete cascade,
  out_move bigint references public.supplier_item_moves (id) on delete set null
);
create index supplier_boxes_item_idx on public.supplier_boxes (item_id, printed_at desc);
create index supplier_boxes_supplier_idx on public.supplier_boxes (supplier_id, state);
create index supplier_boxes_printed_by_idx on public.supplier_boxes (printed_by);
create index supplier_boxes_in_move_idx on public.supplier_boxes (in_move);
create index supplier_boxes_out_move_idx on public.supplier_boxes (out_move);

create table public.supplier_barcode_scans (
  id bigint generated always as identity primary key,
  supplier_id uuid not null references public.suppliers (id) on delete cascade,
  item_id uuid not null references public.supplier_items (id) on delete cascade,
  serial text references public.supplier_boxes (serial) on delete cascade,
  action text not null check (action in ('box_in', 'box_used', 'box_gone', 'piece_in', 'piece_gone')),
  -- What it changed on the stock (0 for khatam: the recipe takes it off).
  qty numeric(14, 3) not null,
  move_id bigint references public.supplier_item_moves (id) on delete cascade,
  undone_at timestamptz,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index supplier_barcode_scans_supplier_idx on public.supplier_barcode_scans (supplier_id, created_at desc);
create index supplier_barcode_scans_item_idx on public.supplier_barcode_scans (item_id);
create index supplier_barcode_scans_serial_idx on public.supplier_barcode_scans (serial);
create index supplier_barcode_scans_move_idx on public.supplier_barcode_scans (move_id);
create index supplier_barcode_scans_created_by_idx on public.supplier_barcode_scans (created_by);

do $$
declare
  t text;
begin
  foreach t in array array['supplier_boxes', 'supplier_barcode_scans'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select private.can_see_supplier(supplier_id)))', t || '_select', t);
  end loop;
end $$;
revoke all on sequence public.supplier_barcode_scans_id_seq from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Labels
-- ---------------------------------------------------------------------------

-- p_count new box labels for a supply, each box holding p_qty (in the supply's unit); p_qty left out: what one box of
-- it usually holds. The supplier's owner or VRPRIME. Returns the serials, in order.
create function public.supplier_boxes_make(p_item uuid, p_count integer, p_qty numeric default null) returns text[]
language plpgsql security definer set search_path = '' as $$
declare
  i public.supplier_items%rowtype;
  v_qty numeric;
  v_serial text;
  v_out text[] := '{}';
begin
  select * into i from public.supplier_items where id = p_item;
  if not found then
    raise exception 'ye supply nahi mili' using errcode = '22023';
  end if;
  perform private.require_supplier_editor(i.supplier_id);
  if p_count is null or p_count < 1 or p_count > 500 then
    raise exception 'kitne labels: 1 se 500 tak' using errcode = '22023';
  end if;
  v_qty := round(coalesce(p_qty, i.box_qty), 3);
  if v_qty is null or v_qty <= 0 or v_qty > 1000000000 then
    raise exception '1 box mein kitna hai, wo likho' using errcode = '22023';
  end if;
  for n in 1 .. p_count loop
    loop
      v_serial := '201' || lpad(i.item_no::text, 5, '0') || lpad(floor(random() * 100000000)::bigint::text, 8, '0');
      exit when not exists (select 1 from public.supplier_boxes where serial = v_serial);
    end loop;
    insert into public.supplier_boxes (serial, supplier_id, item_id, qty, printed_by)
    values (v_serial, i.supplier_id, i.id, v_qty, (select auth.uid()));
    v_out := v_out || v_serial;
  end loop;
  return v_out;
end $$;

-- Cancels a label that was never scanned (torn, printed by mistake). The supplier's owner or VRPRIME.
create function public.supplier_box_void(p_serial text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  b public.supplier_boxes%rowtype;
begin
  select * into b from public.supplier_boxes where serial = p_serial for update;
  if not found then
    raise exception 'ye label nahi mila' using errcode = '22023';
  end if;
  perform private.require_supplier_editor(b.supplier_id);
  if b.state <> 'printed' then
    raise exception 'sirf bina scan kiya label cancel hota hai' using errcode = '22023';
  end if;
  update public.supplier_boxes set state = 'void', out_at = now() where serial = p_serial;
end $$;

-- ---------------------------------------------------------------------------
-- Scanning
-- ---------------------------------------------------------------------------

-- One scan at the supplier's godown. p_action: 'in' (maal aaya), 'used' (khatam: the box was used up for production;
-- the recipe takes the stock off) or 'gone' (bahar: returned, damaged; its pieces come off now). p_code: a box label
-- or a supply's piece barcode. The supplier's logins (the warehouse person too) and VRPRIME.
-- Answers {ok: true, kind: 'box'|'piece', scan, item, name, qty, stock} or {ok: false, reason[, at]}, so the phone can
-- say it in its own words; reasons: unknown, vrprime, void, already_in, not_in, already_out, piece_used.
create function public.supplier_barcode_scan(p_supplier uuid, p_code text, p_action text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_code text := regexp_replace(coalesce(p_code, ''), '\s', '', 'g');
  b public.supplier_boxes%rowtype;
  i public.supplier_items%rowtype;
  v_move bigint;
  v_scan bigint;
  v_action text;
  v_qty numeric;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_uid uuid := (select auth.uid());
begin
  perform private.require_supplier_editor(p_supplier, true);
  if p_action is null or p_action not in ('in', 'used', 'gone') then
    raise exception 'pick maal aaya, khatam or bahar' using errcode = '22023';
  end if;
  if length(v_code) not between 1 and 40 then
    return jsonb_build_object('ok', false, 'reason', 'unknown');
  end if;

  select * into b from public.supplier_boxes where serial = v_code and supplier_id = p_supplier for update;
  if found then
    select * into i from public.supplier_items where id = b.item_id;
    if b.state = 'void' then
      return jsonb_build_object('ok', false, 'reason', 'void', 'name', i.name);
    end if;
    if p_action = 'in' then
      if b.state = 'in' then
        return jsonb_build_object('ok', false, 'reason', 'already_in', 'name', i.name, 'at', b.in_at);
      elsif b.state <> 'printed' then
        return jsonb_build_object('ok', false, 'reason', 'already_out', 'name', i.name, 'at', b.out_at);
      end if;
      insert into public.supplier_item_moves (supplier_id, item_id, qty, reason, note, moved_on, created_by)
      values (p_supplier, i.id, b.qty, 'received', 'Box ' || b.serial, v_today, v_uid)
      returning id into v_move;
      update public.supplier_boxes set state = 'in', in_at = now(), in_move = v_move where serial = b.serial;
      v_action := 'box_in'; v_qty := b.qty;
    else
      if b.state = 'printed' then
        return jsonb_build_object('ok', false, 'reason', 'not_in', 'name', i.name);
      elsif b.state <> 'in' then
        return jsonb_build_object('ok', false, 'reason', 'already_out', 'name', i.name, 'at', b.out_at);
      end if;
      if p_action = 'gone' then
        insert into public.supplier_item_moves (supplier_id, item_id, qty, reason, note, moved_on, created_by)
        values (p_supplier, i.id, -b.qty, 'scan', 'Box ' || b.serial || ' bahar', v_today, v_uid)
        returning id into v_move;
      end if;
      update public.supplier_boxes set state = case when p_action = 'gone' then 'gone' else 'used' end, out_at = now(), out_move = v_move
       where serial = b.serial;
      v_action := case when p_action = 'gone' then 'box_gone' else 'box_used' end;
      v_qty := case when p_action = 'gone' then -b.qty else 0 end;
    end if;
    insert into public.supplier_barcode_scans (supplier_id, item_id, serial, action, qty, move_id, created_by)
    values (p_supplier, i.id, b.serial, v_action, v_qty, v_move, v_uid)
    returning id into v_scan;
    return jsonb_build_object('ok', true, 'kind', 'box', 'scan', v_scan, 'item', i.id, 'name', i.name, 'qty', b.qty, 'unit', i.unit,
      'stock', coalesce((select sum(m.qty) from public.supplier_item_moves m where m.item_id = i.id), 0));
  end if;

  select * into i from public.supplier_items where piece_code = v_code and supplier_id = p_supplier;
  if found then
    if p_action = 'used' then
      return jsonb_build_object('ok', false, 'reason', 'piece_used', 'name', i.name);
    end if;
    perform 1 from public.supplier_items where id = i.id for update;
    insert into public.supplier_item_moves (supplier_id, item_id, qty, reason, note, moved_on, created_by)
    values (p_supplier, i.id, case when p_action = 'in' then 1 else -1 end, case when p_action = 'in' then 'received' else 'scan' end,
            'Piece scan', v_today, v_uid)
    returning id into v_move;
    insert into public.supplier_barcode_scans (supplier_id, item_id, action, qty, move_id, created_by)
    values (p_supplier, i.id, case when p_action = 'in' then 'piece_in' else 'piece_gone' end, case when p_action = 'in' then 1 else -1 end, v_move, v_uid)
    returning id into v_scan;
    return jsonb_build_object('ok', true, 'kind', 'piece', 'scan', v_scan, 'item', i.id, 'name', i.name, 'qty', 1, 'unit', i.unit,
      'stock', coalesce((select sum(m.qty) from public.supplier_item_moves m where m.item_id = i.id), 0));
  end if;

  if v_code ~ '^1[0-9]{15}$' then
    return jsonb_build_object('ok', false, 'reason', 'vrprime');
  end if;
  return jsonb_build_object('ok', false, 'reason', 'unknown');
end $$;

-- Takes a scan back: the box is where it was before, and the stock it changed is put back. The warehouse person his
-- own scans of today; the supplier's owner and VRPRIME any. Only while nothing newer happened to that box.
create function public.supplier_barcode_undo(p_scan bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare
  s public.supplier_barcode_scans%rowtype;
  b public.supplier_boxes%rowtype;
begin
  select * into s from public.supplier_barcode_scans where id = p_scan for update;
  if not found then
    raise exception 'ye scan nahi mila' using errcode = '22023';
  end if;
  perform private.require_supplier_editor(s.supplier_id, true);
  if private.supplier_role() = 'supplier_scanner'
     and (s.created_by is distinct from (select auth.uid()) or (s.created_at at time zone 'Asia/Kolkata')::date <> (now() at time zone 'Asia/Kolkata')::date) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if s.undone_at is not null then
    raise exception 'ye scan pehle hi wapas ho chuka hai' using errcode = '22023';
  end if;
  if s.serial is not null then
    select * into b from public.supplier_boxes where serial = s.serial for update;
    if (s.action = 'box_in' and b.state <> 'in') or (s.action in ('box_used', 'box_gone') and b.state not in ('used', 'gone')) then
      raise exception 'is box ka baad mein dusra scan hua hai, pehle wo wapas karo' using errcode = '22023';
    end if;
    if s.action = 'box_in' then
      update public.supplier_boxes set state = 'printed', in_at = null, in_move = null where serial = b.serial;
    else
      update public.supplier_boxes set state = 'in', out_at = null, out_move = null where serial = b.serial;
    end if;
  end if;
  update public.supplier_barcode_scans set undone_at = now(), move_id = null where id = s.id;
  if s.move_id is not null then
    delete from public.supplier_item_moves where id = s.move_id;
  end if;
end $$;

-- The scans of the last p_days days (1: today), newest first, with who scanned: a supplier login cannot read other
-- people's names. The supplier's logins and VRPRIME.
create function public.supplier_barcode_log(p_supplier uuid, p_days integer default 1)
returns table (id bigint, at timestamptz, who text, mine boolean, item_id uuid, serial text, action text, qty numeric, undone boolean)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_since date := (now() at time zone 'Asia/Kolkata')::date - (greatest(1, least(coalesce(p_days, 1), 92)) - 1);
begin
  if not private.can_see_supplier(p_supplier) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return query
    select s.id, s.created_at, coalesce(pr.name, ''), s.created_by is not distinct from (select auth.uid()), s.item_id, s.serial, s.action,
           s.qty, s.undone_at is not null
    from public.supplier_barcode_scans s
    left join public.profiles pr on pr.id = s.created_by
    where s.supplier_id = p_supplier and (s.created_at at time zone 'Asia/Kolkata')::date >= v_since
    order by s.created_at desc, s.id desc
    limit 1000;
end $$;

revoke all on function public.supplier_boxes_make(uuid, integer, numeric), public.supplier_box_void(text),
  public.supplier_barcode_scan(uuid, text, text), public.supplier_barcode_undo(bigint), public.supplier_barcode_log(uuid, integer) from public, anon;
grant execute on function public.supplier_boxes_make(uuid, integer, numeric), public.supplier_box_void(text),
  public.supplier_barcode_scan(uuid, text, text), public.supplier_barcode_undo(bigint), public.supplier_barcode_log(uuid, integer) to authenticated, service_role;
revoke all on function private.supplier_new_piece_code(), private.supplier_item_codes() from public, anon, authenticated;
