-- Barcode check (20261221100000_barcode.sql): labels, scanning in, khatam and bahar, pieces, undo, who may do what, and
-- that one supplier never sees or scans another's labels.
--
-- Runs in one transaction that is rolled back, so it is safe on production and leaves nothing behind.
-- Any failed check raises an error.
--
--   psql "$DATABASE_URL" -f supabase/tests/barcode_check.sql

begin;

do $$
declare
  u_raj uuid := gen_random_uuid();   -- supplier A, owner
  u_scan uuid := gen_random_uuid();  -- supplier A, warehouse person
  u_oth uuid := gen_random_uuid();   -- supplier B, owner
  w uuid;
  s_a uuid;
  s_b uuid;
  i_bot uuid;
  i_b uuid;
  item public.supplier_items;
  serials text[];
  sb text[];
  r jsonb;
  n numeric;
  k int;
  blocked boolean;
  sc bigint;
  sc_in bigint;
begin
  insert into public.warehouses (name, vrprime_id) values ('BC Check', 'bcchk-1') returning id into w;
  insert into auth.users (id, instance_id, aud, role, email) values
    (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'bc-first@example.test');
  insert into auth.users (id, instance_id, aud, role, email) values
    (u_raj, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'bc-raj@example.test'),
    (u_scan, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'bc-scan@example.test'),
    (u_oth, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'bc-oth@example.test');
  insert into public.suppliers (name, warehouse_id) values ('BC Supplier A', w) returning id into s_a;
  insert into public.suppliers (name, warehouse_id) values ('BC Supplier B', w) returning id into s_b;
  insert into public.profiles (id, name, role, active, supplier_id) values
    (u_raj, 'BC Rajesh', 'supplier_owner', true, s_a),
    (u_scan, 'BC Mahesh', 'supplier_scanner', true, s_a),
    (u_oth, 'BC Other', 'supplier_owner', true, s_b)
  on conflict (id) do update set name = excluded.name, role = excluded.role, active = excluded.active, supplier_id = excluded.supplier_id;

  -- ---- New supplies get a number and a piece barcode by themselves ------------------------------
  perform set_config('request.jwt.claims', json_build_object('sub', u_raj, 'role', 'authenticated')::text, true);
  set local role authenticated;
  i_bot := public.supplier_item_save(s_a, jsonb_build_object('name', 'BC Bottle 250ml', 'kind', 'bottle'));
  perform public.supplier_item_set_box(i_bot, 300);
  reset role;
  select * into item from public.supplier_items where id = i_bot;
  assert item.piece_code ~ '^9[0-9]{7}$' and item.item_no > 0, 'a new supply has a piece barcode and a number';
  perform set_config('request.jwt.claims', json_build_object('sub', u_oth, 'role', 'authenticated')::text, true);
  set local role authenticated;
  i_b := public.supplier_item_save(s_b, jsonb_build_object('name', 'BC Other Trigger', 'kind', 'trigger'));
  sb := public.supplier_boxes_make(i_b, 1, 50);
  reset role;
  assert (select piece_code from public.supplier_items where id = i_b) <> item.piece_code, 'piece barcodes differ';

  -- ---- Labels: the owner makes them; the box holds the usual box unless told ---------------------
  perform set_config('request.jwt.claims', json_build_object('sub', u_raj, 'role', 'authenticated')::text, true);
  set local role authenticated;
  serials := public.supplier_boxes_make(i_bot, 4);
  assert array_length(serials, 1) = 4, 'four labels made';
  assert serials[1] ~ ('^201' || lpad(item.item_no::text, 5, '0') || '[0-9]{8}$'), 'serial: 2, place 01, the supply number, 8 digits';
  assert (select count(distinct serial) from public.supplier_boxes where serial = any(serials)) = 4, 'serials are all different';
  assert (select bool_and(qty = 300 and state = 'printed') from public.supplier_boxes where serial = any(serials)), 'each holds the usual box, printed';
  serials := serials || public.supplier_boxes_make(i_bot, 1, 120);
  assert (select qty from public.supplier_boxes where serial = serials[5]) = 120, 'a box can hold another amount';
  blocked := false;
  begin
    perform public.supplier_boxes_make(i_bot, 0);
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'at least one label';
  blocked := false;
  begin
    perform public.supplier_boxes_make(i_b, 1, 10);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'no labels for another supplier''s supply';
  select count(*) into k from public.supplier_boxes where supplier_id = s_b;
  assert k = 0, 'another supplier''s labels are not seen';
  reset role;

  -- ---- The warehouse person cannot make or cancel labels, but scans ------------------------------
  perform set_config('request.jwt.claims', json_build_object('sub', u_scan, 'role', 'authenticated')::text, true);
  set local role authenticated;
  blocked := false;
  begin
    perform public.supplier_boxes_make(i_bot, 1);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'the warehouse person does not make labels';
  blocked := false;
  begin
    perform public.supplier_box_void(serials[4]);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'the warehouse person does not cancel labels';

  r := public.supplier_barcode_scan(s_a, serials[1], 'used');
  assert r ->> 'reason' = 'not_in', 'khatam before it came in is refused';
  r := public.supplier_barcode_scan(s_a, ' ' || serials[1] || ' ', 'in');
  assert (r ->> 'ok')::boolean and r ->> 'kind' = 'box' and (r ->> 'stock')::numeric = 300, 'box in: +300 (spaces ignored)';
  sc_in := (r ->> 'scan')::bigint;
  r := public.supplier_barcode_scan(s_a, serials[1], 'in');
  assert r ->> 'reason' = 'already_in', 'the same box twice is refused';
  r := public.supplier_barcode_scan(s_a, serials[2], 'in');
  r := public.supplier_barcode_scan(s_a, serials[5], 'in');
  assert (r ->> 'stock')::numeric = 720, '300 + 300 + 120';
  r := public.supplier_barcode_scan(s_a, sb[1], 'in');
  assert r ->> 'reason' = 'unknown', 'another supplier''s label is unknown here';
  r := public.supplier_barcode_scan(s_a, '1010001081005768', 'in');
  assert r ->> 'reason' = 'vrprime', 'a VRPRIME label is recognised';
  r := public.supplier_barcode_scan(s_a, 'nonsense', 'in');
  assert r ->> 'reason' = 'unknown', 'nonsense is unknown';

  -- Khatam: the label is done, the stock stays (the recipe takes it off). Bahar: the pieces come off.
  r := public.supplier_barcode_scan(s_a, serials[1], 'used');
  assert (r ->> 'ok')::boolean and (r ->> 'stock')::numeric = 720, 'khatam leaves the stock to the recipe';
  r := public.supplier_barcode_scan(s_a, serials[1], 'gone');
  assert r ->> 'reason' = 'already_out', 'a finished box cannot go out again';
  r := public.supplier_barcode_scan(s_a, serials[1], 'in');
  assert r ->> 'reason' = 'already_out', 'a finished box cannot come back in';
  r := public.supplier_barcode_scan(s_a, serials[5], 'gone');
  assert (r ->> 'stock')::numeric = 600, 'bahar takes the 120 off';
  sc := (r ->> 'scan')::bigint;

  -- Pieces: +1 in, -1 bahar, khatam refused.
  r := public.supplier_barcode_scan(s_a, item.piece_code, 'in');
  assert r ->> 'kind' = 'piece' and (r ->> 'stock')::numeric = 601, 'a piece in';
  r := public.supplier_barcode_scan(s_a, item.piece_code, 'gone');
  assert (r ->> 'stock')::numeric = 600, 'a piece bahar';
  r := public.supplier_barcode_scan(s_a, item.piece_code, 'used');
  assert r ->> 'reason' = 'piece_used', 'khatam is for boxes';

  -- Undo: bahar comes back, and the stock with it.
  perform public.supplier_barcode_undo(sc);
  assert (select state from public.supplier_boxes where serial = serials[5]) = 'in', 'undo bahar: the box is in again';
  assert (select sum(qty) from public.supplier_item_moves where item_id = i_bot) = 720, 'undo bahar: the 120 is back';
  blocked := false;
  begin
    perform public.supplier_barcode_undo(sc);
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'an undo cannot be undone twice';
  -- Undo of box 1 coming in is refused: it was finished since.
  blocked := false;
  begin
    perform public.supplier_barcode_undo(sc_in);
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'undo of an older scan waits for the newer one';
  reset role;

  -- The warehouse person undoes only his own scans; the owner any.
  perform set_config('request.jwt.claims', json_build_object('sub', u_raj, 'role', 'authenticated')::text, true);
  set local role authenticated;
  r := public.supplier_barcode_scan(s_a, serials[3], 'in');
  sc := (r ->> 'scan')::bigint;
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', u_scan, 'role', 'authenticated')::text, true);
  set local role authenticated;
  blocked := false;
  begin
    perform public.supplier_barcode_undo(sc);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'the warehouse person undoes only his own scans';
  select count(*) into k from public.supplier_barcode_log(s_a, 1);
  assert k = 8, 'the log has today''s scans: ' || k;
  assert (select who from public.supplier_barcode_log(s_a, 1) where id = sc) = 'BC Rajesh', 'the log says who scanned';
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', u_raj, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.supplier_barcode_undo(sc);
  assert (select state from public.supplier_boxes where serial = serials[3]) = 'printed', 'undo in: the label is unscanned again';
  assert (select sum(qty) from public.supplier_item_moves where item_id = i_bot) = 720, 'undo in: its 300 is gone';

  -- Cancel: only a label never scanned; a cancelled label does not scan.
  perform public.supplier_box_void(serials[4]);
  r := public.supplier_barcode_scan(s_a, serials[4], 'in');
  assert r ->> 'reason' = 'void', 'a cancelled label does not scan';
  blocked := false;
  begin
    perform public.supplier_box_void(serials[2]);
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'a box in stock cannot be cancelled';

  -- Goods in by scanning shows in the day book as goods in.
  select count(*) into k from jsonb_array_elements(public.supplier_day_book(s_a, (now() at time zone 'Asia/Kolkata')::date, (now() at time zone 'Asia/Kolkata')::date) -> 'in');
  assert k >= 1, 'scanned goods in is in the day book';
  reset role;

  -- Another supplier scans nothing of A's, and a signed-out visitor nothing at all.
  perform set_config('request.jwt.claims', json_build_object('sub', u_oth, 'role', 'authenticated')::text, true);
  set local role authenticated;
  blocked := false;
  begin
    perform public.supplier_barcode_scan(s_a, serials[2], 'gone');
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'another supplier cannot scan A''s boxes';
  select count(*) into k from public.supplier_barcode_scans where supplier_id = s_a;
  assert k = 0, 'another supplier sees none of A''s scans';
  reset role;
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  set local role anon;
  blocked := false;
  begin
    perform public.supplier_barcode_scan(s_a, serials[2], 'gone');
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'a signed-out visitor cannot scan';
  reset role;
end $$;

select 'All barcode checks passed' as result;

rollback;
