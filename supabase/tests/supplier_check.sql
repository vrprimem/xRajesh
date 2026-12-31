-- Supplier portal check: a supplier login sees its own supplier and nothing else; one supplier never sees another's data;
-- labels (printed by the inventory software), scanning, closing, arrivals, thresholds and "Produce now" behave as planned;
-- supplies, production and ready stock are the supplier's and VRPRIME's to see, the money the supplier's owner's alone.
--
-- Runs in one transaction that is rolled back, so it is safe on production and leaves nothing behind.
-- Any failed check raises an error.
--
--   psql "$DATABASE_URL" -f supabase/tests/supplier_check.sql

begin;

do $$
declare
  u_adm uuid := gen_random_uuid();   -- VRPRIME admin
  u_raj uuid := gen_random_uuid();   -- supplier A, owner
  u_scan uuid := gen_random_uuid();  -- supplier A, warehouse person
  u_oth uuid := gen_random_uuid();   -- supplier B, owner
  u_pick uuid;
  u_off uuid := gen_random_uuid();   -- supplier A, owner, deactivated
  w_main uuid;
  w_other uuid;
  s_a uuid;
  s_b uuid;
  m_a uuid;
  m_x uuid;
  p_a uuid;
  p_a2 uuid;
  p_b uuid;
  d_a uuid;
  d_b uuid;
  d_c uuid;
  c1 public.supplier_cartons;
  c2 public.supplier_cartons;
  c3 public.supplier_cartons;
  cb public.supplier_cartons;
  q uuid;
  dd uuid;
  pl uuid;
  pl2 uuid;
  dp uuid;
  res jsonb;
  lab jsonb;
  n int;
  blocked boolean;
  ln_own uuid;
  t text;
  path text;
  i_bottle uuid;
  i_trig uuid;
  i_chem uuid;
  i_box uuid;
  i_stk uuid;
  litres numeric;
  v_a uuid;
  v_b uuid;
  pu uuid;
  co uuid;
  pr1 uuid;
  num numeric;
  ph1 text;
  d_inv uuid;
  d_inv2 uuid;
  g_bill uuid;
  ph2 text;
  gp text;
  stored boolean;
  d_r uuid;
  d_w uuid;
  ids uuid[];
  d_x uuid;
  pl3 uuid;
  i_spare uuid;
  gone text[];
  book jsonb;
  dday date;
  ck public.supplier_cartons;
  ckb public.supplier_cartons;
  db_b public.supplier_dispatches;
  i_b uuid;
  fday date;
  fc jsonb;
  fcp jsonb;
  ln_a uuid;
  ln_b uuid;
begin
  insert into public.warehouses (name, vrprime_id) values ('SP Check Main', 'spchk-1') returning id into w_main;
  insert into public.warehouses (name, vrprime_id) values ('SP Check Other', 'spchk-2') returning id into w_other;

  -- On a database with no login yet, the first login made becomes the owner by itself. Make that a throwaway one, so
  -- the check also runs before the real owner exists (it is rolled back with everything else).
  insert into auth.users (id, instance_id, aud, role, email) values
    (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'sp-first@example.test');

  insert into auth.users (id, instance_id, aud, role, email) values
    (u_adm, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'sp-adm@example.test'),
    (u_raj, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'sp-raj@example.test'),
    (u_scan, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'sp-scan@example.test'),
    (u_oth, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'sp-oth@example.test'),
    (u_off, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'sp-off@example.test');

  insert into public.suppliers (name, warehouse_id) values ('SP Check Supplier A', w_main) returning id into s_a;
  insert into public.suppliers (name, warehouse_id) values ('SP Check Supplier B', w_main) returning id into s_b;

  insert into public.profiles (id, name, role, active, supplier_id) values
    (u_adm, 'SP Admin', 'admin', true, null),
    (u_raj, 'SP Rajesh', 'supplier_owner', true, s_a),
    (u_scan, 'SP Scanner', 'supplier_scanner', true, s_a),
    (u_oth, 'SP Other', 'supplier_owner', true, s_b),
    (u_off, 'SP Off', 'supplier_owner', false, s_a)
  on conflict (id) do update set name = excluded.name, role = excluded.role, active = excluded.active, supplier_id = excluded.supplier_id;

  -- ---- A supplier login always has a supplier; VRPRIME's own people never do ------------------
  blocked := false;
  begin
    update public.profiles set supplier_id = null where id = u_raj;
  exception when check_violation then blocked := true;
  end;
  assert blocked, 'a supplier login cannot be left without a supplier';
  blocked := false;
  begin
    update public.profiles set supplier_id = s_a where id = u_adm;
  exception when check_violation then blocked := true;
  end;
  assert blocked, 'a VRPRIME user cannot be given a supplier';

  -- Master SKUs and stock: one supplied by A, one that has nothing to do with A.
  insert into public.master_products (name, code) values ('SP Check Product', 'SPCHK-1') returning id into m_a;
  insert into public.master_products (name, code) values ('SP Check Second', 'SPCHK-2'), ('SP Check B', 'SPCHK-B');
  insert into public.master_products (name, code) values ('SP Check Secret', 'SPCHK-X') returning id into m_x;
  insert into public.inventory_stock (code, warehouse_id, pieces)
  select v.code, v.wid, v.pieces
  from (values ('SPCHK-1', w_main, 40), ('SPCHK-1', w_other, 9000), ('SPCHK-X', w_main, 777)) as v(code, wid, pieces);
  update public.inventory_sync_state set last_ok_at = now() where id;

  insert into public.notifications (user_id, kind, title) values (u_adm, 'sp_check', 'for the admin'), (u_raj, 'sp_check', 'for Rajesh');

  -- =====================================================================================
  -- 1. The rest of the app is shut to a supplier login
  -- =====================================================================================
  perform set_config('request.jwt.claims', json_build_object('sub', u_raj, 'role', 'authenticated')::text, true);
  set local role authenticated;

  assert private.user_role() is null, 'a supplier login has no VRPRIME role';
  assert not coalesce(private.is_staff(), false), 'a supplier login is not staff';
  assert private.supplier_role() = 'supplier_owner', 'a supplier owner is known as one';
  assert private.my_supplier() = s_a, 'a supplier login knows its supplier';

  -- Every table in the app except the portal's own, the two shared ones and its own profile row: no rows at all.
  for t in
    select c.relname from pg_class c join pg_namespace ns on ns.oid = c.relnamespace
    where ns.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm')
      and c.relname not like 'supplier\_%' and c.relname not in ('suppliers', 'profiles', 'notifications', 'push_subscriptions')
    order by 1
  loop
    begin
      execute format('select count(*) from (select 1 from public.%I limit 1) x', t) into n;
    exception when insufficient_privilege then n := 0;
    end;
    assert n = 0, format('a supplier login must not read %s', t);
  end loop;

  select count(*) into n from public.profiles;
  assert n = 1, 'a supplier login reads its own profile and nobody else''s';
  select count(*) into n from public.notifications;
  assert n = 1, 'a supplier login reads its own notifications only';
  select count(*) into n from public.suppliers;
  assert n = 1, 'a supplier login reads its own supplier only';

  -- It cannot make itself staff, or move to another supplier.
  blocked := false;
  begin
    update public.profiles set role = 'owner', supplier_id = null where id = u_raj;
    get diagnostics n = row_count;
    blocked := n = 0;
  exception when others then blocked := true;
  end;
  assert blocked, 'a supplier login cannot change its own role';
  blocked := false;
  begin
    update public.profiles set supplier_id = s_b where id = u_raj;
    get diagnostics n = row_count;
    blocked := n = 0;
  exception when others then blocked := true;
  end;
  assert blocked, 'a supplier login cannot move to another supplier';

  -- Staff-only buttons refuse it.
  blocked := false;
  begin
    perform public.request_inventory_sync();
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'a supplier login cannot start a stock sync';
  blocked := false;
  begin
    perform public.supplier_threshold_set(gen_random_uuid(), 10);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'a supplier login cannot set a minimum';

  -- No direct writes to the portal's tables.
  blocked := false;
  begin
    insert into public.supplier_products (supplier_id, name, units_per_carton) values (s_a, 'direct', 10);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'portal tables are not written directly';

  -- =====================================================================================
  -- 2. Products
  -- =====================================================================================
  blocked := false;
  begin
    perform public.supplier_products_save(s_b, '[{"name":"X","units_per_carton":10}]'::jsonb);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'a supplier cannot add products to another supplier';

  blocked := false;
  begin
    perform public.supplier_products_save(s_a, '[{"name":"X","master_code":"NO-SUCH-CODE","units_per_carton":10}]'::jsonb);
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'an unknown master SKU refuses the whole list';

  res := public.supplier_products_save(s_a, '[{"name":"SP Kitchen Cleaner","master_code":"spchk-1","category":"kitchen_cleaner","units_per_carton":24,"carton_type":"H","weight_per_carton":8.456},
                                              {"name":"SP Second","master_code":"SPCHK-2","units_per_carton":12,"carton_type":"T"},
                                              {"name":"SP Unlinked","units_per_carton":12,"carton_type":"T"}]'::jsonb);
  assert (res->>'added')::int = 3, 'three products added';
  res := public.supplier_products_save(s_a, '[{"name":"sp kitchen cleaner","master_code":"SPCHK-1","category":"kitchen_cleaner","units_per_carton":20}]'::jsonb);
  assert (res->>'changed')::int = 1 and (res->>'added')::int = 0, 'the same name again updates, never duplicates';
  select id into strict p_a from public.supplier_products where supplier_id = s_a and master_id = m_a;
  select id into strict p_a2 from public.supplier_products where supplier_id = s_a and name = 'SP Second';
  assert (select units_per_carton from public.supplier_products where id = p_a) = 20, 'units per carton updated';
  assert (select weight_per_carton from public.supplier_products where id = p_a) is null, 'saving without a weight clears it';
  perform public.supplier_products_save(s_a, '[{"name":"SP Kitchen Cleaner","master_code":"SPCHK-1","category":"kitchen_cleaner","units_per_carton":20,"weight_per_carton":8.456}]'::jsonb);
  assert (select weight_per_carton from public.supplier_products where id = p_a) = 8.46, 'carton weight is kept in kg, to 2 places';
  blocked := false;
  begin
    perform public.supplier_products_save(s_a, '[{"name":"SP Kitchen Cleaner","units_per_carton":20,"weight_per_carton":-1}]'::jsonb);
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'a carton weight of 0 or less is refused';

  -- The scanner cannot change products.
  perform set_config('request.jwt.claims', json_build_object('sub', u_scan, 'role', 'authenticated')::text, true);
  blocked := false;
  begin
    perform public.supplier_products_save(s_a, '[{"name":"By scanner","units_per_carton":10}]'::jsonb);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'the warehouse person cannot change products';
  blocked := false;
  begin
    perform public.supplier_dispatch_create(s_a, current_date + 1, null, jsonb_build_array(jsonb_build_object('product_id', p_a, 'cartons', 1)));
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'the warehouse person cannot create a dispatch plan';

  -- =====================================================================================
  -- 3. The stock view: own products, the supplier's warehouse only
  -- =====================================================================================
  perform set_config('request.jwt.claims', json_build_object('sub', u_raj, 'role', 'authenticated')::text, true);
  select count(*) into n from public.supplier_stock(s_a);
  assert n = 3, 'the stock view lists the supplier''s own products only';
  assert (select stock_units from public.supplier_stock(s_a) where product_id = p_a) = 40,
    'stock is the supplier''s warehouse only, never another warehouse';
  assert (select stock_units from public.supplier_stock(s_a) where name = 'SP Unlinked') is null, 'no stock is shown for an unlinked product';
  blocked := false;
  begin
    perform * from public.supplier_stock(s_b);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'a supplier cannot open another supplier''s stock view';

  -- =====================================================================================
  -- 4. A dispatch: labels, scanning, void, reprint, photo, close
  -- =====================================================================================
  blocked := false;
  begin
    perform public.supplier_dispatch_create(s_a, current_date + 1, null, jsonb_build_array(jsonb_build_object(
      'product_id', (select id from public.supplier_products where supplier_id = s_a and name = 'SP Unlinked'), 'cartons', 1)));
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'a product with no master SKU cannot go on a plan (the inventory software prints its labels)';

  d_a := public.supplier_dispatch_create(s_a, current_date + 1, 'check',
    jsonb_build_array(jsonb_build_object('product_id', p_a, 'cartons', 3), jsonb_build_object('product_id', p_a2, 'cartons', 2)));
  assert (select number from public.supplier_dispatches where id = d_a) = 1, 'the first dispatch is number 1';
  select count(*) into n from public.supplier_cartons where dispatch_id = d_a;
  assert n = 0, 'a new plan has no labels until the inventory software prints them';
  blocked := false;
  begin
    perform public.supplier_labels_save(d_a, '[]'::jsonb);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'nobody signed in can add labels by hand';
  blocked := false;
  begin
    perform public.supplier_labels_claim(d_a);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'nobody signed in can take a label run';

  -- The Edge Function's part, done here by hand: claim, save what the inventory software printed, finish.
  reset role;
  res := public.supplier_labels_claim(d_a);
  assert res->>'warehouse_vid' = 'spchk-1', 'labels are asked for at the supplier''s warehouse';
  assert jsonb_array_length(res->'lines') = 2 and (select sum((l->>'need')::int) from jsonb_array_elements(res->'lines') l) = 5,
    'one label is owed per planned carton';
  assert (select count(*) from jsonb_array_elements(res->'lines') l where l->>'sku' in ('SPCHK-1', 'SPCHK-2')) = 2, 'each line names the inventory software''s product';
  assert (select (l->>'weight')::numeric from jsonb_array_elements(res->'lines') l where l->>'sku' = 'SPCHK-1') = 8.46, 'the carton weight goes to the inventory software with the labels';
  assert (select l->'weight' from jsonb_array_elements(res->'lines') l where l->>'sku' = 'SPCHK-2') = 'null'::jsonb, 'a product with no weight sends none';
  assert public.supplier_labels_claim(d_a) is null, 'a second run cannot take the dispatch while the first is working';
  select jsonb_agg(to_jsonb(x)) into lab from (
    select l.product_id, l.carton_type, l.units_per_carton as units,
           '101' || lpad((1000 + row_number() over ())::text, 13, '0') as serial, '<svg/>' as svg
    from public.supplier_dispatch_lines l, generate_series(1, l.cartons) g where l.dispatch_id = d_a) x;
  n := public.supplier_labels_save(d_a, lab);
  assert n = 5, 'the five printed labels are saved';
  assert (select count(*) from public.supplier_cartons where dispatch_id = d_a and product_id = p_a and weight_per_carton = 8.46) = 3, 'each label carries its carton weight';
  n := public.supplier_labels_save(d_a, lab);
  assert n = 0, 'the same labels sent twice are saved once';
  n := public.supplier_labels_save(d_a, jsonb_build_array(jsonb_build_object('product_id', p_a, 'carton_type', 'H', 'units', 20, 'serial', '1010000000009999', 'svg', null)));
  assert n = 0, 'never more labels than the plan needs';
  perform public.supplier_labels_done(d_a, null);
  assert public.supplier_labels_claim(d_a) is null, 'nothing more is asked for once every carton has its label';
  set local role authenticated;
  select count(*) into n from public.supplier_cartons where dispatch_id = d_a;
  assert n = 5, 'exactly one label per planned carton';
  assert (select count(distinct barcode) from public.supplier_cartons where dispatch_id = d_a) = 5, 'every label has its own barcode';
  assert not exists (select 1 from public.supplier_cartons where dispatch_id = d_a and barcode !~ '^1[0-9]{15}$'), 'barcodes are the inventory software''s 16-digit numbers';
  assert (select array_agg(carton_no order by carton_no) from public.supplier_cartons where dispatch_id = d_a) = array[1, 2, 3, 4, 5], 'cartons are numbered 1 to 5';
  assert (select count(*) from public.supplier_cartons where dispatch_id = d_a and carton_type = 'T' and units = 12) = 2, 'type and units come from the product';

  blocked := false;
  begin
    perform public.supplier_dispatch_create(s_a, current_date + 1, null, jsonb_build_array(jsonb_build_object('product_id', gen_random_uuid(), 'cartons', 1)));
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'a plan with someone else''s product is refused';

  -- Supplier B makes its own dispatch (as B), to try cross-supplier scans.
  perform set_config('request.jwt.claims', json_build_object('sub', u_oth, 'role', 'authenticated')::text, true);
  perform public.supplier_products_save(s_b, '[{"name":"B Product","master_code":"SPCHK-B","units_per_carton":6}]'::jsonb);
  select id into strict p_b from public.supplier_products where supplier_id = s_b;
  d_b := public.supplier_dispatch_create(s_b, current_date + 1, null, jsonb_build_array(jsonb_build_object('product_id', p_b, 'cartons', 1)));
  reset role;
  n := public.supplier_labels_save(d_b, jsonb_build_array(jsonb_build_object('product_id', p_b, 'carton_type', 'H', 'units', 6, 'serial', '1019999999999991', 'svg', null)));
  set local role authenticated;
  select * into strict cb from public.supplier_cartons where dispatch_id = d_b;
  select count(*) into n from public.supplier_cartons where dispatch_id = d_a;
  assert n = 0, 'supplier B sees none of supplier A''s cartons';
  select count(*) into n from public.supplier_dispatches where id = d_a;
  assert n = 0, 'supplier B sees none of supplier A''s dispatches';
  select count(*) into n from public.supplier_dispatch_lines where dispatch_id = d_a;
  assert n = 0, 'supplier B sees none of supplier A''s dispatch lines';
  select count(*) into n from public.supplier_products where supplier_id = s_a;
  assert n = 0, 'supplier B sees none of supplier A''s products';
  blocked := false;
  begin
    perform public.supplier_scan(d_a, '[]'::jsonb);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'supplier B cannot scan on supplier A''s dispatch';

  -- The warehouse person scans.
  perform set_config('request.jwt.claims', json_build_object('sub', u_scan, 'role', 'authenticated')::text, true);
  -- The three cartons of the linked product, in label order.
  select * into strict c1 from public.supplier_cartons where dispatch_id = d_a and product_id = p_a order by carton_no limit 1;
  select * into strict c2 from public.supplier_cartons where dispatch_id = d_a and product_id = p_a order by carton_no offset 1 limit 1;
  select * into strict c3 from public.supplier_cartons where dispatch_id = d_a and product_id = p_a order by carton_no offset 2 limit 1;

  res := public.supplier_scan(d_a, jsonb_build_array(
    jsonb_build_object('barcode', c1.barcode, 'at', now() - interval '5 minutes'),
    jsonb_build_object('barcode', c1.barcode, 'at', now()),
    jsonb_build_object('barcode', '1234567890123456', 'at', now()),
    jsonb_build_object('barcode', cb.barcode, 'at', now())));
  assert res->0->>'result' = 'loaded', 'a first scan loads the carton';
  assert res->1->>'result' = 'already', 'the same carton twice counts once';
  assert res->2->>'result' = 'unknown', 'an unknown barcode is refused';
  assert res->3->>'result' = 'unknown' and res->3->>'carton_no' is null, 'another supplier''s label is unknown and tells nothing';
  assert (select status from public.supplier_dispatches where id = d_a) = 'loading', 'the first scan starts loading';
  assert (select loaded_by from public.supplier_cartons where id = c1.id) = u_scan, 'who scanned is kept';
  assert (select count(*) from public.supplier_scan_events where dispatch_id = d_a and kind = 'load') = 1, 'one load event';
  assert (select count(*) from public.supplier_scan_events where dispatch_id = d_a and kind = 'refused') = 2, 'refused scans are logged';

  -- Printing, voiding and closing are the owner's: the warehouse person only scans (and adds the vehicle photo).
  blocked := false;
  begin
    perform public.supplier_carton_reprint(c2.id);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'the warehouse person cannot reprint a label';
  blocked := false;
  begin
    perform public.supplier_carton_void(c2.id, 'not needed');
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'nor void one';
  blocked := false;
  begin
    perform public.supplier_dispatch_void_unused(d_a);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'nor void the unused labels';
  assert not exists (select 1 from public.supplier_cartons where dispatch_id = d_a and status = 'void'), 'nothing was voided';
  perform set_config('request.jwt.claims', json_build_object('sub', u_raj, 'role', 'authenticated')::text, true);

  -- Closing is refused until everything is accounted for and the photo is there.
  blocked := false;
  begin
    perform public.supplier_dispatch_close(d_a);
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'a dispatch with unscanned labels cannot be closed';

  -- A damaged label is reprinted: the old one is void, and one new label is asked for; it gets the next number.
  perform public.supplier_carton_reprint(c2.id);
  assert (select status from public.supplier_cartons where id = c2.id) = 'void', 'the reprinted label is void';
  reset role;
  res := public.supplier_labels_claim(d_a);
  assert jsonb_array_length(res->'lines') = 1 and (res->'lines'->0->>'need')::int = 1 and res->'lines'->0->>'sku' = 'SPCHK-1',
    'one new label is owed for the reprint';
  n := public.supplier_labels_save(d_a, jsonb_build_array(jsonb_build_object('product_id', p_a, 'carton_type', c2.carton_type, 'units', c2.units, 'serial', '1010000000002001', 'svg', null)));
  perform public.supplier_labels_done(d_a, null);
  set local role authenticated;
  assert (select count(*) from public.supplier_cartons where dispatch_id = d_a and carton_no = 6 and barcode = '1010000000002001' and status = 'issued') = 1, 'the new label is number 6';
  res := public.supplier_scan(d_a, jsonb_build_array(jsonb_build_object('barcode', c2.barcode, 'at', now())));
  assert res->0->>'result' = 'void', 'a void label is refused';
  blocked := false;
  begin
    perform public.supplier_carton_void(c1.id, 'oops');
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'a loaded carton cannot be voided';

  res := public.supplier_scan(d_a, (select jsonb_agg(jsonb_build_object('barcode', barcode, 'at', now()))
                                    from public.supplier_cartons where dispatch_id = d_a and (id = c3.id or barcode = '1010000000002001')));
  n := public.supplier_dispatch_void_unused(d_a);
  assert n = 2, 'the two unused labels are voided';
  assert not exists (select 1 from public.supplier_cartons where dispatch_id = d_a and status = 'issued'), 'every label is loaded or void';

  blocked := false;
  begin
    perform public.supplier_dispatch_close(d_a);
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'a dispatch without the vehicle photo cannot be closed';

  blocked := false;
  begin
    perform public.supplier_dispatch_set_photo(d_a, s_b::text || '/' || d_a::text || '/' || gen_random_uuid()::text || '.jpg');
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'a photo from another supplier''s folder is refused';
  path := s_a::text || '/' || d_a::text || '/' || gen_random_uuid()::text || '.jpg';
  perform public.supplier_dispatch_set_photo(d_a, path);
  assert private.can_see_supplier_path(path), 'the supplier can open its own photo';
  assert not private.can_see_supplier_path(s_b::text || '/x/y.jpg'), 'and not another supplier''s';
  assert not private.can_see_supplier_path('not-a-uuid/x.jpg'), 'a path that is not a supplier folder is refused';

  perform set_config('request.jwt.claims', json_build_object('sub', u_scan, 'role', 'authenticated')::text, true);
  blocked := false;
  begin
    perform public.supplier_dispatch_close(d_a);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'the warehouse person cannot close the dispatch, even when it is ready';
  perform set_config('request.jwt.claims', json_build_object('sub', u_raj, 'role', 'authenticated')::text, true);
  perform public.supplier_dispatch_close(d_a);
  assert (select status from public.supplier_dispatches where id = d_a) = 'closed', 'the owner closes it';
  res := public.supplier_scan(d_a, jsonb_build_array(jsonb_build_object('barcode', c1.barcode, 'at', now())));
  assert res->0->>'result' = 'closed', 'a closed dispatch takes no more scans';
  blocked := false;
  begin
    perform public.supplier_carton_reprint(c1.id);
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'a closed dispatch is locked';
  blocked := false;
  begin
    perform public.supplier_dispatch_receive(d_a);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'only VRPRIME marks a dispatch received';

  -- In transit: the 3 loaded cartons of the linked product (two originals and the reprint), 20 units each.
  perform set_config('request.jwt.claims', json_build_object('sub', u_raj, 'role', 'authenticated')::text, true);
  assert (select in_transit_units from public.supplier_stock(s_a) where product_id = p_a) = 60, 'loaded cartons of a closed dispatch are in transit';

  -- Cancelling: only a plan with nothing loaded.
  d_c := public.supplier_dispatch_create(s_a, current_date + 2, null, jsonb_build_array(jsonb_build_object('product_id', p_a, 'cartons', 2)));
  assert (select number from public.supplier_dispatches where id = d_c) = 2, 'the next dispatch is number 2';
  perform public.supplier_dispatch_cancel(d_c);
  assert (select status from public.supplier_dispatches where id = d_c) = 'cancelled', 'a plan with nothing loaded can be cancelled';

  -- =====================================================================================
  -- 5. Thresholds and "Produce now"
  -- =====================================================================================
  perform set_config('request.jwt.claims', json_build_object('sub', u_adm, 'role', 'authenticated')::text, true);
  select count(*) into n from public.supplier_products where supplier_id in (s_a, s_b);
  assert n = 4, 'a VRPRIME admin reads every supplier''s products';
  perform public.supplier_threshold_set(p_a, 150);
  reset role;

  -- Stock 40 + in transit 60 = 100, under 150: raised once, with a quantity up to 2 x 150 in full cartons of 20.
  n := private.supplier_produce_check();
  assert n = 1, 'one product is raised';
  n := private.supplier_produce_check();
  assert n = 0, 'it is not raised twice';
  select id into strict q from public.supplier_produce_requests where product_id = p_a and status = 'open';
  assert (select suggested_units from public.supplier_produce_requests where id = q) = 10000, 'a target is at least 10,000 units, in full cartons';
  assert (select count(*) from public.notifications where user_id = u_raj and kind = 'supplier_produce') = 1, 'the supplier owner is told once';
  assert (select count(*) from public.notifications where user_id in (u_scan, u_off, u_oth) and kind = 'supplier_produce') = 0,
    'nobody else is told: not the scanner, not a deactivated login, not another supplier';

  perform set_config('request.jwt.claims', json_build_object('sub', u_oth, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into n from public.supplier_produce_requests;
  assert n = 0, 'supplier B sees none of supplier A''s requests';
  blocked := false;
  begin
    perform public.supplier_produce_respond(q, 'accepted');
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'supplier B cannot answer supplier A''s request';

  perform set_config('request.jwt.claims', json_build_object('sub', u_raj, 'role', 'authenticated')::text, true);
  perform public.supplier_produce_respond(q, 'in_production');
  assert (select status from public.supplier_produce_requests where id = q) = 'in_production', 'the supplier''s answer is saved';

  -- The warehouse scans the cartons in with the inventory software; the sync sees it and marks them arrived here.
  perform set_config('request.jwt.claims', json_build_object('sub', u_adm, 'role', 'authenticated')::text, true);
  blocked := false;
  begin
    perform public.supplier_receive_save('[]'::jsonb);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'nobody signed in can mark cartons as arrived through the sync''s door';
  reset role;
  res := public.supplier_receive_plan();
  assert jsonb_array_length(res) = 1 and res->0->>'sku' = 'SPCHK-1' and jsonb_array_length(res->0->'serials') = 3,
    'the three loaded cartons of the closed dispatch are waited for';
  res := public.supplier_receive_save(jsonb_build_array(c1.barcode, cb.barcode, '1010000000000000'));
  assert (res->>'marked')::int = 1 and (res->>'dispatches_received')::int = 0, 'one carton has arrived; a label that was never loaded changes nothing';
  assert (select in_transit_units from public.supplier_stock(s_a) where product_id = p_a) = 40, 'an arrived carton is no longer in transit';
  res := public.supplier_receive_save((select jsonb_agg(barcode) from public.supplier_cartons where dispatch_id = d_a and status = 'loaded'));
  assert (res->>'marked')::int = 2 and (res->>'dispatches_received')::int = 1, 'the rest arrive and the dispatch completes by itself';
  assert (select status from public.supplier_dispatches where id = d_a) = 'received', 'the dispatch is received';
  set local role authenticated;
  assert (select in_transit_units from public.supplier_stock(s_a) where product_id = p_a) = 0, 'a received dispatch is no longer in transit';
  reset role;
  update public.inventory_stock set pieces = 500 where code = 'SPCHK-1' and warehouse_id = w_main;
  perform private.supplier_produce_check();
  assert (select status from public.supplier_produce_requests where id = q) = 'cleared', 'stock back above the minimum clears the request';

  -- Selling speed, days of stock and targets (since 2026-12-07).
  -- Every stock save adds the day's drops; an arrival does not offset them. Only the supplier's products are kept.
  fday := (now() at time zone 'Asia/Kolkata')::date;
  delete from public.inventory_daily where code = 'SPCHK-1';
  update public.inventory_stock set pieces = 470 where code = 'SPCHK-1' and warehouse_id = w_main;
  update public.inventory_stock set pieces = 520 where code = 'SPCHK-1' and warehouse_id = w_main;
  update public.inventory_stock set pieces = 500 where code = 'SPCHK-1' and warehouse_id = w_main;
  assert (select sold from public.inventory_daily where code = 'SPCHK-1' and warehouse_id = w_main and day = fday) = 50,
    'the drops of the day add up (30 + 20); the 50 that arrived in between do not offset them';
  assert (select closing from public.inventory_daily where code = 'SPCHK-1' and warehouse_id = w_main and day = fday) = 500, 'the day keeps its last count';
  update public.inventory_stock set pieces = 700 where code = 'SPCHK-X' and warehouse_id = w_main;
  update public.inventory_stock set pieces = 8000 where code = 'SPCHK-1' and warehouse_id = w_other;
  assert not exists (select 1 from public.inventory_daily where code = 'SPCHK-X'), 'a product no supplier makes is not recorded';
  assert not exists (select 1 from public.inventory_daily where code = 'SPCHK-1' and warehouse_id = w_other), 'nor another warehouse than the supplier''s';

  -- The speed: from 3 full recorded days on, over the last 14; today does not count.
  insert into public.inventory_daily (code, warehouse_id, day, sold, closing) values
    ('SPCHK-1', w_main, fday - 1, 100, 500), ('SPCHK-1', w_main, fday - 2, 80, 600), ('SPCHK-1', w_main, fday - 20, 9999, 9999);
  assert (select per_day is null and days = 2 from private.supplier_sold_per_day('SPCHK-1', w_main)), 'two days: not known yet';
  insert into public.inventory_daily (code, warehouse_id, day, sold, closing) values ('SPCHK-1', w_main, fday - 3, 120, 700);
  assert (select per_day = 100 and days = 3 from private.supplier_sold_per_day('SPCHK-1', w_main)), 'three days: 300 / 3 = 100 a day; today and older than 14 days left out';

  -- The plan for one product.
  assert (select days_left = 5 and runs_out_on = fday + 5 and below_min_on = fday + 3 and target is null and urgency = 'soon'
          from private.supplier_plan(500, 150, 20, 100)), '500 at 100 a day: 5 days, under 150 in 3 days, no target yet, soon';
  assert (select days_left = 0.9 and runs_out_on = fday and below_min_on is null and target = 10000 and urgency = 'urgent'
          from private.supplier_plan(90, 150, 20, 100)), 'under the minimum: a target of at least 10,000, to fulfil today, urgent';
  assert (select target from private.supplier_plan(90, 9000, 20, 100)) = 17920, 'a big minimum asks more: up to twice the minimum, in full cartons of 20';
  assert (select target from private.supplier_plan(90, 150, 24, 100)) = 10008, 'rounded up to full cartons';
  assert (select days_left is null and runs_out_on is null and target = 10000 and urgency = 'unknown' from private.supplier_plan(90, 150, 20, null)),
    'speed not known: no date, urgency unknown';
  assert (select urgency from private.supplier_plan(0, 150, 20, null)) = 'urgent', 'nothing left is urgent';
  assert (select urgency from private.supplier_plan(700, 150, 20, 100)) = 'soon' and (select urgency from private.supplier_plan(800, 150, 20, 100)) = 'planned'
    and (select urgency from private.supplier_plan(300, 150, 20, 100)) = 'urgent', 'urgent up to 3 days, soon up to 7, then planned';

  -- Rajesh's dashboard.
  perform set_config('request.jwt.claims', json_build_object('sub', u_raj, 'role', 'authenticated')::text, true);
  set local role authenticated;
  fc := public.supplier_forecast(s_a);
  reset role;
  select e into fcp from jsonb_array_elements(fc->'products') e where e->>'product_id' = p_a::text;
  assert (fc->>'today')::date = fday and (fcp->>'stock')::int = 500 and (fcp->>'transit')::int = 0 and (fcp->>'min_units')::int = 150,
    'the dashboard has the stock, on the way and minimum';
  assert (fcp->>'sold_per_day')::numeric = 100 and (fcp->>'sold_days')::int = 3 and (fcp->>'days_left')::numeric = 5
    and (fcp->>'runs_out_on')::date = fday + 5 and (fcp->>'below_min_on')::date = fday + 3 and fcp->>'urgency' = 'soon'
    and fcp->'request' = 'null'::jsonb, 'and the selling speed, days left, dates and urgency';
  assert not exists (select 1 from jsonb_array_elements(fc->'products') e where e->>'product_id' = p_b::text), 'only this supplier''s products';
  -- Goods on the way count: one carton of 20 back on the road.
  update public.supplier_dispatches set status = 'closed' where id = d_a;
  update public.supplier_cartons set inbound_status = null where id = c1.id;
  perform set_config('request.jwt.claims', json_build_object('sub', u_raj, 'role', 'authenticated')::text, true);
  set local role authenticated;
  fc := public.supplier_forecast(s_a);
  reset role;
  select e into fcp from jsonb_array_elements(fc->'products') e where e->>'product_id' = p_a::text;
  assert (fcp->>'transit')::int = 20 and (fcp->>'days_left')::numeric = 5.2, 'what is on the way counts towards the days of stock';
  update public.supplier_cartons set inbound_status = 'received' where id = c1.id;
  update public.supplier_dispatches set status = 'received' where id = d_a;

  -- Under the minimum: a target with its date and urgency, one notification each.
  delete from public.notifications where user_id = u_raj and kind = 'supplier_produce';
  update public.inventory_stock set pieces = 90 where code = 'SPCHK-1' and warehouse_id = w_main;
  n := private.supplier_produce_check();
  assert n = 1, 'the product is raised';
  select id into strict q from public.supplier_produce_requests where product_id = p_a and status = 'open';
  assert (select suggested_units = 10000 and make_by = fday and urgency = 'urgent' and days_left = 0.9 and sold_per_day = 100
          from public.supplier_produce_requests where id = q), 'the target keeps its quantity, date to fulfil, urgency, days left and speed';
  select title || ' | ' || body into t from public.notifications where user_id = u_raj and kind = 'supplier_produce' and title like '% banao: %';
  assert t = (select name from public.supplier_products where id = p_a) || ' banao: 10,000 pcs, ' || to_char(fday, 'FMDD Mon')
             || ' tak | Urgent. VRPRIME mein 1 din se kam ka stock bacha hai.', 'the notification says what, how much, by when and how urgent: ' || coalesce(t, 'none');
  perform set_config('request.jwt.claims', json_build_object('sub', u_raj, 'role', 'authenticated')::text, true);
  set local role authenticated;
  fc := public.supplier_forecast(s_a);
  reset role;
  select e into fcp from jsonb_array_elements(fc->'products') e where e->>'product_id' = p_a::text;
  assert fcp->'request'->>'id' = q::text and (fcp->'request'->>'target')::int = 10000 and (fcp->'request'->>'make_by')::date = fday
    and fcp->'request'->>'status' = 'open', 'the dashboard shows the live target';

  -- Holding a target until a date (since 2026-12-07): Rajesh says when he can make it; VRPRIME is told.
  delete from public.notifications where user_id = u_adm and kind = 'supplier_produce';
  perform set_config('request.jwt.claims', json_build_object('sub', u_raj, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.supplier_target_hold(q, ((now() at time zone 'Asia/Kolkata')::date + 5), 'material', '  28MM cap  ');
  fc := public.supplier_forecast(s_a);
  reset role;
  assert (select hold_until = (now() at time zone 'Asia/Kolkata')::date + 5 and hold_reason = 'material' and hold_note = '28MM cap'
            and held_by = u_raj and status = 'open' from public.supplier_produce_requests where id = q), 'a target is held until a date, with the reason and note';
  select e into fcp from jsonb_array_elements(fc->'products') e where e->>'product_id' = p_a::text;
  assert (fcp->'request'->>'hold_until')::date = (now() at time zone 'Asia/Kolkata')::date + 5 and fcp->'request'->>'hold_reason' = 'material'
    and fcp->'request'->>'hold_note' = '28MM cap', 'the dashboard shows the hold';
  select title || ' | ' || body into t from public.notifications where user_id = u_adm and kind = 'supplier_produce';
  assert t like '% cannot make % until % | No raw material: 28MM cap. Target 10,000 pcs; VRPRIME stock runs out %', 'VRPRIME is told why and until when: ' || coalesce(t, 'none');
  set local role authenticated;
  blocked := false;
  begin
    perform public.supplier_target_hold(q, (now() at time zone 'Asia/Kolkata')::date, 'material', null);
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'a hold must end tomorrow or later';
  blocked := false;
  begin
    perform public.supplier_target_hold(q, (now() at time zone 'Asia/Kolkata')::date + 181, 'material', null);
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'a hold is at most 6 months';
  blocked := false;
  begin
    perform public.supplier_target_hold(q, (now() at time zone 'Asia/Kolkata')::date + 3, 'holiday', null);
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'a hold needs a known reason';
  blocked := false;
  begin
    perform public.supplier_target_hold(q, (now() at time zone 'Asia/Kolkata')::date + 3, 'other', '   ');
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, '"other" needs a few words';
  perform set_config('request.jwt.claims', json_build_object('sub', u_scan, 'role', 'authenticated')::text, true);
  blocked := false;
  begin
    perform public.supplier_target_hold(q, null, null, null);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'the warehouse person cannot hold or release a target';
  perform set_config('request.jwt.claims', json_build_object('sub', u_oth, 'role', 'authenticated')::text, true);
  blocked := false;
  begin
    perform public.supplier_target_hold(q, null, null, null);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'another supplier cannot touch the target';
  perform set_config('request.jwt.claims', json_build_object('sub', u_raj, 'role', 'authenticated')::text, true);
  perform public.supplier_target_hold(q, null, null, null);
  reset role;
  assert (select hold_until is null and hold_reason is null and hold_note is null from public.supplier_produce_requests where id = q), 'put back in production';
  assert exists (select 1 from public.notifications where user_id = u_adm and kind = 'supplier_produce' and title like '% can make % again'),
    'VRPRIME is told it is back';
  delete from public.notifications where user_id = u_adm and kind = 'supplier_produce';
  update public.inventory_stock set pieces = 500 where code = 'SPCHK-1' and warehouse_id = w_main;
  perform private.supplier_produce_check();
  assert (select status from public.supplier_produce_requests where id = q) = 'cleared', 'back above the minimum clears it';
  delete from public.notifications where user_id = u_raj and kind = 'supplier_produce' and title like '% banao: %';

  -- Lines: VRPRIME sets them and puts products on them.
  perform set_config('request.jwt.claims', json_build_object('sub', u_adm, 'role', 'authenticated')::text, true);
  set local role authenticated;
  ln_a := public.supplier_line_save(s_a, null, '  Rat Balls ', 5000);
  assert (select name = 'Rat Balls' and daily_units = 5000 and position = 1 from public.supplier_lines where id = ln_a), 'a line is added, its name trimmed';
  assert public.supplier_line_save(s_a, ln_a, 'Rat Balls', 4500) = ln_a, 'a change returns the same line';
  assert (select daily_units from public.supplier_lines where id = ln_a) = 4500, 'and changes it';
  ln_b := public.supplier_line_save(s_b, null, 'rat balls', 1000);
  assert ln_b <> ln_a, 'another supplier may use the same name';
  blocked := false;
  begin
    perform public.supplier_line_save(s_a, null, 'RAT BALLS', 100);
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'not the same name twice for one supplier';
  blocked := false;
  begin
    perform public.supplier_line_save(s_a, null, 'Zero line', 0);
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'pieces a day from 1';
  blocked := false;
  begin
    perform public.supplier_line_save(s_b, ln_a, 'Moved', 10);
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'a line cannot be changed through another supplier';
  perform public.supplier_product_set_line(p_a, ln_a);
  assert (select line_id from public.supplier_products where id = p_a) = ln_a, 'a product is put on a line';
  blocked := false;
  begin
    perform public.supplier_product_set_line(p_a, ln_b);
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'not on another supplier''s line';
  fc := public.supplier_forecast(s_a);
  assert jsonb_array_length(fc->'lines') = 1 and fc->'lines'->0->>'name' = 'Rat Balls' and (fc->'lines'->0->>'daily_units')::int = 4500,
    'VRPRIME sees the lines too';
  select e into fcp from jsonb_array_elements(fc->'products') e where e->>'product_id' = p_a::text;
  assert fcp->>'line_id' = ln_a::text, 'with the product''s line';

  -- VRPRIME and the supplier's own owner set lines (2026-12-08); a deactivated login cannot. Rajesh and VRPRIME see the
  -- forecast; nobody else.
  perform set_config('request.jwt.claims', json_build_object('sub', u_raj, 'role', 'authenticated')::text, true);
  assert public.supplier_line_save(s_a, ln_a, 'Rat Balls', 4500) = ln_a, 'the supplier''s owner changes his own line';
  perform public.supplier_product_set_line(p_a, ln_a);
  perform set_config('request.jwt.claims', json_build_object('sub', u_off, 'role', 'authenticated')::text, true);
  blocked := false;
  begin
    perform public.supplier_line_save(s_a, ln_a, 'Rat Balls', 99999);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'a deactivated owner cannot change a line';
  blocked := false;
  begin
    perform public.supplier_line_delete(ln_a);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'nor remove a line';
  perform set_config('request.jwt.claims', json_build_object('sub', u_raj, 'role', 'authenticated')::text, true);
  select count(*) into n from public.supplier_lines;
  assert n = 1, 'the supplier reads its own lines only';
  foreach t in array array[u_scan::text, u_oth::text, u_off::text] loop
    perform set_config('request.jwt.claims', json_build_object('sub', t, 'role', 'authenticated')::text, true);
    blocked := false;
    begin
      perform public.supplier_forecast(s_a);
    exception when insufficient_privilege then blocked := true;
    end;
    assert blocked, 'the forecast is refused to the warehouse person, another supplier and a deactivated login';
  end loop;
  reset role;
  assert not has_function_privilege('anon', 'public.supplier_forecast(uuid)', 'execute'), 'and to anyone signed out';
  assert not has_function_privilege('authenticated', 'private.supplier_plan(integer, integer, integer, numeric)', 'execute'), 'the workings are not for signed-in users';

  perform set_config('request.jwt.claims', json_build_object('sub', u_adm, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.supplier_line_delete(ln_a);
  assert (select line_id from public.supplier_products where id = p_a) is null, 'removing a line leaves its products without one';
  perform public.supplier_line_delete(ln_b);
  reset role;

  -- Send plans: VRPRIME says what to send next; the supplier answers and turns it into a dispatch.
  perform set_config('request.jwt.claims', json_build_object('sub', u_adm, 'role', 'authenticated')::text, true);
  set local role authenticated;
  pl := public.supplier_plan_create(s_a, (now() at time zone 'Asia/Kolkata')::date + 3, 'week 48',
    jsonb_build_array(jsonb_build_object('product_id', p_a, 'cartons', 4), jsonb_build_object('product_id', p_a, 'cartons', 2)));
  assert (select count(*) from public.supplier_send_plan_lines where plan_id = pl) = 1, 'the same product twice is one line';
  assert (select cartons from public.supplier_send_plan_lines where plan_id = pl) = 6 and (select units_per_carton from public.supplier_send_plan_lines where plan_id = pl) = 20, 'cartons add up; units per carton from the product';
  assert (select number from public.supplier_send_plans where id = pl) = 1, 'the first plan is number 1';
  blocked := false;
  begin
    perform public.supplier_plan_create(s_a, current_date - 3, null, jsonb_build_array(jsonb_build_object('product_id', p_a, 'cartons', 1)));
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'a plan cannot be due in the past';
  reset role;
  assert (select count(*) from public.notifications where kind = 'supplier_plan' and user_id = u_raj) = 1, 'the supplier owner is told of the plan';
  assert (select count(*) from public.notifications where kind = 'supplier_plan' and user_id in (u_scan, u_oth, u_off)) = 0, 'nobody else is';

  perform set_config('request.jwt.claims', json_build_object('sub', u_raj, 'role', 'authenticated')::text, true);
  set local role authenticated;
  blocked := false;
  begin
    perform public.supplier_plan_create(s_a, current_date + 3, null, jsonb_build_array(jsonb_build_object('product_id', p_a, 'cartons', 1)));
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'only VRPRIME makes a send plan';
  select count(*) into n from public.supplier_send_plan_lines where plan_id = pl;
  assert n = 1, 'the supplier reads its plan''s lines';
  perform public.supplier_plan_respond(pl, 'accepted');
  assert (select status from public.supplier_send_plans where id = pl) = 'accepted', 'the supplier accepts';
  blocked := false;
  begin
    perform public.supplier_plan_respond(pl, 'shipped');
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'an unknown answer is refused';
  blocked := false;
  begin
    perform public.supplier_plan_cancel(pl);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'only VRPRIME cancels a plan';

  perform set_config('request.jwt.claims', json_build_object('sub', u_scan, 'role', 'authenticated')::text, true);
  blocked := false;
  begin
    perform public.supplier_plan_respond(pl, 'ready');
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'the warehouse person does not answer plans';

  perform set_config('request.jwt.claims', json_build_object('sub', u_oth, 'role', 'authenticated')::text, true);
  select count(*) into n from public.supplier_send_plans;
  assert n = 0, 'another supplier sees none of these plans';
  blocked := false;
  begin
    perform public.supplier_plan_to_dispatch(pl);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'another supplier cannot turn it into a dispatch';

  perform set_config('request.jwt.claims', json_build_object('sub', u_raj, 'role', 'authenticated')::text, true);
  dp := public.supplier_plan_to_dispatch(pl);
  assert (select status from public.supplier_send_plans where id = pl) = 'dispatched' and (select dispatch_id from public.supplier_send_plans where id = pl) = dp, 'the plan becomes a dispatch';
  assert (select cartons from public.supplier_dispatch_lines where dispatch_id = dp and product_id = p_a) = 6, 'with exactly the plan''s cartons';
  assert (select note from public.supplier_dispatches where id = dp) like 'From VRPRIME send plan 1%', 'and says where it came from';
  blocked := false;
  begin
    perform public.supplier_plan_to_dispatch(pl);
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'a plan becomes a dispatch once';
  reset role;
  assert (select count(*) from public.notifications where kind = 'supplier_plan_answer' and user_id = u_adm) = 2, 'VRPRIME hears the answer and the dispatch';

  perform set_config('request.jwt.claims', json_build_object('sub', u_adm, 'role', 'authenticated')::text, true);
  set local role authenticated;
  pl2 := public.supplier_plan_create(s_a, (now() at time zone 'Asia/Kolkata')::date + 5, null, jsonb_build_array(jsonb_build_object('product_id', p_a2, 'cartons', 3)));
  assert (select number from public.supplier_send_plans where id = pl2) = 2, 'the next plan is number 2';
  perform public.supplier_plan_cancel(pl2);
  assert (select status from public.supplier_send_plans where id = pl2) = 'cancelled', 'VRPRIME cancels a plan';
  reset role;
  assert (select count(*) from public.notifications where kind = 'supplier_plan' and user_id = u_raj and title like '%cancelled%') = 1, 'and the supplier is told';

  -- Dispatch due: the supplier's owner and warehouse person hear about an open dispatch due tomorrow, once a day.
  perform set_config('request.jwt.claims', json_build_object('sub', u_raj, 'role', 'authenticated')::text, true);
  set local role authenticated;
  dd := public.supplier_dispatch_create(s_a, (now() at time zone 'Asia/Kolkata')::date + 1, null, jsonb_build_array(jsonb_build_object('product_id', p_a, 'cartons', 1)));
  reset role;
  update public.supplier_dispatches set due_on = (now() at time zone 'Asia/Kolkata')::date + 1 where id = d_b;
  n := private.supplier_dispatch_due();
  assert n >= 2, 'both open dispatches due tomorrow are told about (one of each supplier; real ones may be due too)';
  assert (select count(*) from public.notifications where kind = 'supplier_due' and user_id = u_raj and title like '%due tomorrow') = 1, 'the supplier owner hears';
  assert (select count(*) from public.notifications where kind = 'supplier_due' and user_id = u_scan) = 1, 'the warehouse person hears';
  assert (select count(*) from public.notifications where kind = 'supplier_due' and user_id = u_oth) = 1, 'the other supplier hears only of its own';
  assert (select count(*) from public.notifications where kind = 'supplier_due' and user_id in (u_off, u_adm)) = 0, 'not a deactivated login, not VRPRIME';
  n := private.supplier_dispatch_due();
  assert n = 0, 'once a day';
  update public.supplier_dispatches set due_on = due_on - 5, due_alerted_on = null where id = dd;
  n := private.supplier_dispatch_due();
  assert n = 1 and (select count(*) from public.notifications where kind = 'supplier_due' and user_id = u_raj and title like '%overdue%') = 1, 'an overdue dispatch is told as overdue';
  blocked := false;
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', u_raj, 'role', 'authenticated')::text, true);
    set local role authenticated;
    perform private.supplier_dispatch_due();
  exception when insufficient_privilege then blocked := true;
  end;
  reset role;
  assert blocked, 'nobody signed in can run the job';

  -- Old stock numbers raise nothing.
  update public.inventory_stock set pieces = 0 where code = 'SPCHK-1' and warehouse_id = w_main;
  update public.inventory_sync_state set last_ok_at = now() - interval '2 days' where id;
  n := private.supplier_produce_check();
  assert n = 0, 'nothing is raised while the stock sync is a day old';

  -- =====================================================================================
  -- 6. Master SKU search: by any words of the name or code; VRPRIME and a supplier's owner only
  -- =====================================================================================
  insert into public.master_products (code, name) values
    ('SPCHK-KC-500', 'SP Check Kitchen Cleaner Spray 500ml'),
    ('SPCHK-GC-500', 'SP Check Glass Cleaner 500ml'),
    ('SPCHK-RR-300', 'SP Check Rat Repellent 300ml');
  insert into public.master_products (code, name) select 'SPCHK-BULK-' || g, 'SP Check Bulk Item ' || g from generate_series(1, 30) g;

  perform set_config('request.jwt.claims', json_build_object('sub', u_raj, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into n from public.master_products;
  assert n = 0, 'a supplier login still cannot read the master SKU list itself';
  select count(*) into n from public.master_sku_search('sp check cleaner');
  assert n = 2, 'a word finds every master SKU that has it: ' || n;
  select count(*) into n from public.master_sku_search('SP CHECK   clean kitchen');
  assert n = 1, 'every word must match, in any order, case ignored';
  select code into t from public.master_sku_search('sp check glass');
  assert t = 'SPCHK-GC-500', 'the right master SKU comes back';
  select count(*) into n from public.master_sku_search('spchk-rr');
  assert n = 1, 'codes match too';
  select count(*) into n from public.master_sku_search('c');
  assert n = 0, 'one letter is too short to search';
  select count(*) into n from public.master_sku_search('sp check %');
  assert n = 0, 'a typed % is plain text, not a wildcard';
  select count(*) into n from public.master_sku_search('sp check bulk');
  assert n = 25, 'at most 25 matches';

  perform set_config('request.jwt.claims', json_build_object('sub', u_scan, 'role', 'authenticated')::text, true);
  blocked := false;
  begin
    select count(*) into n from public.master_sku_search('sp check cleaner');
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'the warehouse person cannot search master SKUs';

  perform set_config('request.jwt.claims', json_build_object('sub', u_adm, 'role', 'authenticated')::text, true);
  select count(*) into n from public.master_sku_search('sp check cleaner');
  assert n = 2, 'VRPRIME can search too';
  reset role;

  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  set local role anon;
  blocked := false;
  begin
    select count(*) into n from public.master_sku_search('sp check cleaner');
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'a signed-out visitor cannot search master SKUs';
  reset role;

  -- =====================================================================================
  -- 7. Supplies, money, production and ready stock
  -- =====================================================================================
  perform set_config('request.jwt.claims', json_build_object('sub', u_raj, 'role', 'authenticated')::text, true);
  set local role authenticated;
  blocked := false;
  begin
    perform public.supplier_item_save(s_b, jsonb_build_object('name', 'SP Sneaky', 'kind', 'bottle'));
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'a supplier cannot add supplies to another supplier';
  i_bottle := public.supplier_item_save(s_a, jsonb_build_object('name', 'SP Bottle 500ml', 'kind', 'bottle', 'unit', 'pcs', 'low_level', 100,
                                                                'simple_name', '500ml Bottle', 'simple_name_hi', '500ml बोतल'));
  i_trig := public.supplier_item_save(s_a, jsonb_build_object('name', 'SP Trigger', 'kind', 'trigger'));
  i_chem := public.supplier_item_save(s_a, jsonb_build_object('name', 'SP Kitchen chemical', 'kind', 'chemical', 'unit', 'litre'));
  i_box := public.supplier_item_save(s_a, jsonb_build_object('name', 'SP Hard carton', 'kind', 'carton_hard'));
  blocked := false;
  begin
    perform public.supplier_item_save(s_a, jsonb_build_object('name', ' sp bottle 500ML ', 'kind', 'bottle'));
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'two supplies cannot share a name';
  blocked := false;
  begin
    perform public.supplier_item_save(s_a, jsonb_build_object('name', 'SP Odd', 'kind', 'bottle', 'unit', 'dozen'));
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'an unknown unit is refused';

  -- Vendors, purchases, payments and costs: the supplier's owner's.
  v_a := public.supplier_vendor_save(s_a, jsonb_build_object('name', 'SP Plastics', 'phone', '98200 00000'));
  v_b := public.supplier_vendor_save(s_a, jsonb_build_object('name', 'SP Chemicals'));
  -- 1,000 bottles at 4.50 + 18% GST = 5,310, received today.
  pu := public.supplier_purchase_save(s_a, jsonb_build_object('vendor_id', v_a, 'item_id', i_bottle, 'bought_on', current_date, 'qty', 1000, 'rate', 4.5, 'gst_pct', 18, 'received_on', current_date));
  assert (select amount from public.supplier_purchases where id = pu) = 5310, 'a purchase''s amount is quantity x rate + GST';
  -- 1,000 triggers at 3, ordered but not received yet.
  perform public.supplier_purchase_save(s_a, jsonb_build_object('vendor_id', v_a, 'item_id', i_trig, 'bought_on', current_date, 'qty', 1000, 'rate', 3));
  perform public.supplier_purchase_save(s_a, jsonb_build_object('vendor_id', v_b, 'item_id', i_chem, 'bought_on', current_date, 'qty', 200, 'rate', 50, 'received_on', current_date));
  perform public.supplier_purchase_save(s_a, jsonb_build_object('vendor_id', v_b, 'item_id', i_box, 'bought_on', current_date, 'qty', 100, 'rate', 20, 'received_on', current_date));
  perform public.supplier_payment_save(s_a, jsonb_build_object('vendor_id', v_a, 'paid_on', current_date, 'amount', 2000, 'mode', 'upi'));
  co := public.supplier_cost_save(s_a, jsonb_build_object('spent_on', current_date, 'kind', 'labour', 'qty', 4, 'rate', 500));
  assert (select amount from public.supplier_costs where id = co) = 2000, 'labour: 4 workers at 500 is 2,000';
  perform public.supplier_cost_save(s_a, jsonb_build_object('spent_on', current_date, 'kind', 'hamali', 'amount', 350.5));
  blocked := false;
  begin
    perform public.supplier_cost_save(s_a, jsonb_build_object('spent_on', current_date, 'kind', 'labour', 'qty', 4));
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'a count needs its rate';
  blocked := false;
  begin
    perform public.supplier_purchase_save(s_a, jsonb_build_object('vendor_id', v_a, 'item_id', i_bottle, 'bought_on', current_date, 'qty', 10, 'rate', 1, 'received_on', current_date - 1));
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'goods cannot arrive before they were bought';
  blocked := false;
  begin
    perform public.supplier_payment_save(s_a, jsonb_build_object('vendor_id', v_a, 'paid_on', current_date + 60, 'amount', 1));
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'a payment two months ahead is refused';

  select due into num from public.supplier_vendor_balances(s_a) where id = v_a;
  assert num = 5310 + 3000 - 2000, 'a vendor''s dues are what was bought minus what was paid: ' || num;
  select count(*) into n from public.supplier_vendor_balances(s_a);
  assert n = 2, 'both vendors are listed';

  -- Purchases are money only: goods come into stock when the godown enters them (goods in), the warehouse person too.
  select on_hand into num from public.supplier_item_stock(s_a) where id = i_bottle;
  assert num = 0, 'a purchase alone puts nothing in stock';
  perform set_config('request.jwt.claims', json_build_object('sub', u_scan, 'role', 'authenticated')::text, true);
  num := public.supplier_item_receive(i_bottle, 1000);
  assert num = 1000, 'goods in: the bottles are in stock';
  perform public.supplier_item_receive(i_chem, 200);
  perform public.supplier_item_receive(i_box, 100);
  select on_hand into num from public.supplier_item_stock(s_a) where id = i_trig;
  assert num = 0, 'triggers not in yet are not in stock';
  gp := s_a::text || '/goods-in/' || gen_random_uuid()::text || '.jpg';
  num := public.supplier_item_receive(i_trig, 1000, gp);
  assert num = 1000, 'triggers are in stock once they come in';
  assert (select count(*) = 1 and bool_and(reason = 'received' and created_by = u_scan and photo_path = gp) from public.supplier_item_moves where item_id = i_trig),
    'goods in is one move, by the warehouse person, with the bill photo';
  blocked := false;
  begin
    perform public.supplier_item_receive(i_trig, 0);
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'goods in needs a quantity above 0';
  blocked := false;
  begin
    perform public.supplier_item_receive(i_trig, 5, s_b::text || '/goods-in/' || gen_random_uuid()::text || '.jpg');
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'a bill photo must be in the supplier''s own folder';
  -- Marking a purchase received leaves the stock alone.
  perform set_config('request.jwt.claims', json_build_object('sub', u_raj, 'role', 'authenticated')::text, true);
  perform public.supplier_purchase_save(s_a, (select jsonb_build_object('id', id, 'vendor_id', vendor_id, 'item_id', item_id, 'bought_on', bought_on, 'qty', qty, 'rate', rate, 'received_on', current_date)
                                              from public.supplier_purchases where item_id = i_trig));
  select on_hand into num from public.supplier_item_stock(s_a) where id = i_trig;
  assert num = 1000, 'a purchase marked received does not add the goods again';
  assert not exists (select 1 from public.supplier_item_moves where purchase_id is not null), 'purchases make no stock moves';

  -- How much a box holds (said at the godown, supplier_item_set_box; the owner's supplies form leaves it alone), a
  -- material's photo, and what the godown shows was entered today.
  perform public.supplier_item_set_box(i_chem, 1.5);
  assert (select box_qty = 1.5 from public.supplier_items where id = i_chem), 'a box of the chemical holds 1.5';
  perform public.supplier_item_set_box(i_trig, 1000);
  assert (select box_qty = 1000 from public.supplier_items where id = i_trig), 'triggers come in boxes of 1,000';
  perform public.supplier_item_save(s_a, jsonb_build_object('id', i_trig, 'name', 'SP Trigger', 'kind', 'trigger', 'box_qty', 5));
  assert (select box_qty = 1000 from public.supplier_items where id = i_trig), 'the supplies form does not change the box';
  perform public.supplier_item_set_box(i_chem, null);
  assert (select box_qty is null from public.supplier_items where id = i_chem), 'no box: counted one by one';
  -- What the godown staff call a material, in English, Hindi and Marathi: each kept when left out, cleared when empty.
  assert (select simple_name = '500ml Bottle' and simple_name_hi = '500ml बोतल' and simple_name_mr is null from public.supplier_items where id = i_bottle),
    'a new material gets its simple names';
  perform public.supplier_item_save(s_a, jsonb_build_object('id', i_trig, 'name', 'SP Trigger', 'kind', 'trigger',
                                                            'simple_name', ' Trigger 500ml ', 'simple_name_hi', '500ml ट्रिगर', 'simple_name_mr', '500ml ट्रिगर'));
  assert (select simple_name = 'Trigger 500ml' and simple_name_hi = '500ml ट्रिगर' and simple_name_mr = '500ml ट्रिगर' from public.supplier_items where id = i_trig),
    'a material''s simple names are saved, trimmed';
  perform public.supplier_item_save(s_a, jsonb_build_object('id', i_trig, 'name', 'SP Trigger', 'kind', 'trigger', 'simple_name_mr', ''));
  assert (select simple_name = 'Trigger 500ml' and simple_name_hi = '500ml ट्रिगर' and simple_name_mr is null and box_qty = 1000 from public.supplier_items where id = i_trig),
    'each simple name is kept when left out, and cleared when empty';
  blocked := false;
  begin
    perform public.supplier_item_save(s_a, jsonb_build_object('id', i_trig, 'name', 'SP Trigger', 'kind', 'trigger', 'simple_name_hi', repeat('ट', 121)));
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'a simple name is at most 120 letters';
  gp := s_a::text || '/items/' || gen_random_uuid()::text || '.jpg';
  t := public.supplier_item_set_photo(i_trig, gp);
  assert t is null and (select photo_path from public.supplier_items where id = i_trig) = gp, 'a material gets its photo';
  t := public.supplier_item_set_photo(i_trig, null);
  assert t = gp, 'taking it off hands back the old file to remove';
  blocked := false;
  begin
    perform public.supplier_item_set_photo(i_trig, s_a::text || '/elsewhere/' || gen_random_uuid()::text || '.jpg');
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'a material photo must be in the materials folder';
  gp := s_a::text || '/products/' || gen_random_uuid()::text || '.jpg';
  t := public.supplier_product_set_photo(p_a, gp);
  assert t is null and (select photo_path from public.supplier_products where id = p_a) = gp, 'a product gets the supplier''s own photo';
  t := public.supplier_product_set_photo(p_a, null);
  assert t = gp and (select photo_path from public.supplier_products where id = p_a) is null, 'taking a product''s photo off hands back the old file to remove';
  blocked := false;
  begin
    perform public.supplier_product_set_photo(p_a, s_a::text || '/items/' || gen_random_uuid()::text || '.jpg');
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'a product photo must be in the products folder';
  select count(*) into n from public.supplier_godown_events(s_a) where kind = 'in' and who = 'SP Scanner';
  assert n = 4, 'the godown shows today''s goods in, with who entered them';
  perform set_config('request.jwt.claims', json_build_object('sub', u_scan, 'role', 'authenticated')::text, true);
  blocked := false;
  begin
    perform public.supplier_item_set_photo(i_trig, null);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'the warehouse person does not change materials';
  blocked := false;
  begin
    perform public.supplier_product_set_photo(p_a, null);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'the warehouse person does not change product photos';
  perform set_config('request.jwt.claims', json_build_object('sub', u_oth, 'role', 'authenticated')::text, true);
  blocked := false;
  begin
    perform public.supplier_item_receive(i_trig, 1);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'another supplier cannot enter goods in here';
  blocked := false;
  begin
    perform public.supplier_product_set_photo(p_a, null);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'another supplier cannot change this supplier''s product photos';
  blocked := false;
  begin
    perform public.supplier_godown_events(s_a);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'nor read this godown';
  perform set_config('request.jwt.claims', json_build_object('sub', u_raj, 'role', 'authenticated')::text, true);

  -- The warehouse person: supplies and their stock, no money.
  perform set_config('request.jwt.claims', json_build_object('sub', u_scan, 'role', 'authenticated')::text, true);
  select count(*) into n from public.supplier_items;
  assert n = 4, 'the warehouse person sees the supplies';
  select (select count(*) from public.supplier_purchases) + (select count(*) from public.supplier_payments)
       + (select count(*) from public.supplier_costs) + (select count(*) from public.supplier_vendors) into n;
  assert n = 0, 'the warehouse person sees no purchases, payments, costs or vendors';
  blocked := false;
  begin
    perform public.supplier_vendor_balances(s_a);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'the warehouse person cannot see what is owed';
  blocked := false;
  begin
    perform public.supplier_cost_save(s_a, jsonb_build_object('spent_on', current_date, 'kind', 'hamali', 'amount', 10));
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'the warehouse person cannot enter costs';
  blocked := false;
  begin
    perform public.supplier_item_save(s_a, jsonb_build_object('name', 'SP Scanner item'));
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'the warehouse person cannot add supplies';
  num := public.supplier_item_count(i_box, 90, 'counted');
  assert num = -10, 'a count sets the stock: 100 counted as 90';
  select on_hand into num from public.supplier_item_stock(s_a) where id = i_box;
  assert num = 90, 'the count stands';

  -- VRPRIME: the supplies and their stock (no prices), none of the money.
  perform set_config('request.jwt.claims', json_build_object('sub', u_adm, 'role', 'authenticated')::text, true);
  select count(*) into n from public.supplier_items where supplier_id = s_a;
  assert n = 4, 'VRPRIME sees the supplies';
  select (select count(*) from public.supplier_purchases) + (select count(*) from public.supplier_payments)
       + (select count(*) from public.supplier_costs) + (select count(*) from public.supplier_vendors) into n;
  assert n = 0, 'VRPRIME sees none of the supplier''s purchases, payments, costs or vendors';
  blocked := false;
  begin
    perform public.supplier_vendor_balances(s_a);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'VRPRIME cannot see what the supplier owes';
  blocked := false;
  begin
    perform public.supplier_payment_save(s_a, jsonb_build_object('vendor_id', v_a, 'paid_on', current_date, 'amount', 1));
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'VRPRIME cannot enter the supplier''s payments';

  -- Another supplier: nothing.
  perform set_config('request.jwt.claims', json_build_object('sub', u_oth, 'role', 'authenticated')::text, true);
  select (select count(*) from public.supplier_items) + (select count(*) from public.supplier_item_moves) into n;
  assert n = 0, 'another supplier sees none of these supplies';
  blocked := false;
  begin
    perform public.supplier_item_count(i_box, 1);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'another supplier cannot count these supplies';
  blocked := false;
  begin
    perform public.supplier_purchase_delete(pu);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'another supplier cannot remove these purchases';

  -- Recipes and production: 1 bottle, 1 trigger and 0.5 litre a unit; 1 hard carton per carton of 20.
  perform set_config('request.jwt.claims', json_build_object('sub', u_raj, 'role', 'authenticated')::text, true);
  n := public.supplier_recipe_save(p_a, jsonb_build_array(
    jsonb_build_object('item_id', i_bottle, 'qty', 1, 'per', 'unit'),
    jsonb_build_object('item_id', i_trig, 'qty', 1),
    jsonb_build_object('item_id', i_chem, 'qty', 0.5),
    jsonb_build_object('item_id', i_box, 'qty', 1, 'per', 'carton')));
  assert n = 4, 'the recipe has four supplies';
  blocked := false;
  begin
    perform public.supplier_recipe_save(p_a, jsonb_build_array(jsonb_build_object('item_id', i_bottle, 'qty', 1), jsonb_build_object('item_id', i_bottle, 'qty', 2)));
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'a supply cannot be in a recipe twice';
  assert (select count(*) from public.supplier_recipes where product_id = p_a) = 4, 'a refused recipe leaves the old one';

  -- Closing a dispatch entered what it loaded as made (no production had been entered), with no recipe then: nothing
  -- came off. Cleared here, so the production checks below start from none.
  select coalesce(sum(k.units), 0) into n from public.supplier_cartons k where k.dispatch_id = d_a and k.status = 'loaded';
  assert n > 0 and (select sum(units) from public.supplier_production where dispatch_id = d_a) = n
     and (select count(*) from public.supplier_production where product_id = p_a) = 1,
    'closing a dispatch enters its loaded pieces as made';
  assert not exists (select 1 from public.supplier_item_moves m join public.supplier_production x on x.id = m.production_id where x.dispatch_id = d_a),
    'with no recipe, nothing came off';
  reset role;
  delete from public.supplier_production where product_id = p_a;
  set local role authenticated;
  -- With production entered first, the dispatch takes only what that did not cover, by the recipe, once.
  perform public.supplier_production_save(jsonb_build_object('product_id', p_a, 'made_on', (now() at time zone 'Asia/Kolkata')::date, 'units', 10));
  reset role;
  assert private.supplier_dispatch_take(d_a) = 1, 'the dispatch takes its one product';
  assert (select units from public.supplier_production where dispatch_id = d_a) = n - 10, 'production entered first is used first';
  assert (select on_hand from public.supplier_item_stock(s_a) where id = i_bottle) = 1000 - n, 'the bottles of every piece loaded came off, once';
  assert private.supplier_dispatch_take(d_a) = 0, 'a dispatch takes its supplies once';
  assert private.ready_units(p_a) = 0, 'the ready stock comes to nothing, not below';
  delete from public.supplier_production where product_id = p_a;
  assert (select on_hand from public.supplier_item_stock(s_a) where id = i_bottle) = 1000, 'removing the entries gives the supplies back';
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', u_raj, 'role', 'authenticated')::text, true);

  pr1 := public.supplier_production_save(jsonb_build_object('product_id', p_a, 'made_on', current_date, 'units', 100));
  select on_hand into num from public.supplier_item_stock(s_a) where id = i_bottle;
  assert num = 900, '100 units made use 100 bottles';
  select on_hand into num from public.supplier_item_stock(s_a) where id = i_chem;
  assert num = 150, '... and 50 litres';
  select on_hand into num from public.supplier_item_stock(s_a) where id = i_box;
  assert num = 85, '... and 5 cartons of 20';
  perform public.supplier_production_save(jsonb_build_object('id', pr1, 'product_id', p_a, 'made_on', current_date, 'units', 40));
  select on_hand into num from public.supplier_item_stock(s_a) where id = i_box;
  assert num = 88, 'a changed entry takes what the new figure used: 2 cartons';
  perform public.supplier_production_delete(pr1);
  select on_hand into num from public.supplier_item_stock(s_a) where id = i_bottle;
  assert num = 1000, 'a removed entry gives its supplies back';
  blocked := false;
  begin
    -- Tomorrow in India, where the production day is counted (the database's own date can still be yesterday there).
    perform public.supplier_production_save(jsonb_build_object('product_id', p_a, 'made_on', (now() at time zone 'Asia/Kolkata')::date + 1, 'units', 10));
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'production cannot be entered for tomorrow';
  blocked := false;
  begin
    perform public.supplier_production_save(jsonb_build_object('product_id', p_a, 'made_on', current_date, 'units', 1.5));
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'units made are whole';

  -- Ready stock: made, minus what was loaded since the first production day, plus counts.
  perform public.supplier_production_save(jsonb_build_object('product_id', p_a, 'made_on', current_date, 'units', 500));
  perform public.supplier_production_save(jsonb_build_object('product_id', p_a, 'made_on', current_date - 1, 'units', 300));
  select coalesce(sum(k.units), 0) into n from public.supplier_cartons k join public.supplier_dispatches d on d.id = k.dispatch_id
   where k.product_id = p_a and k.status = 'loaded' and d.status <> 'cancelled';
  assert n > 0, 'the check has loaded cartons to take off';
  assert (select ready from public.supplier_ready_stock(s_a) where product_id = p_a) = 800 - n, 'ready stock is made minus loaded';
  assert (select made_7d = 800 and made_30d = 800 and days_30d = 2 and last_made_on = current_date from public.supplier_ready_stock(s_a) where product_id = p_a),
    'made in the last 7 and 30 days, on 2 days';
  reset role;
  update public.supplier_cartons set loaded_at = now() - interval '5 days' where product_id = p_a and status = 'loaded';
  set local role authenticated;
  assert (select ready from public.supplier_ready_stock(s_a) where product_id = p_a) = 800, 'goods loaded before the first production day are not taken off';
  n := public.supplier_stock_count(p_a, 750, 'counted');
  assert n = -50, 'a count corrects the ready stock: 800 counted as 750';
  assert (select ready from public.supplier_ready_stock(s_a) where product_id = p_a) = 750, 'the count stands';
  -- A first count starts the tracking that day; what was loaded earlier the same day is already out of the count.
  perform public.supplier_stock_count(p_a2, 30);
  assert (select ready from public.supplier_ready_stock(s_a) where product_id = p_a2) = 30, 'a first count is the ready stock';

  -- The warehouse person enters production and counts, not recipes.
  perform set_config('request.jwt.claims', json_build_object('sub', u_scan, 'role', 'authenticated')::text, true);
  perform public.supplier_production_save(jsonb_build_object('product_id', p_a, 'made_on', current_date, 'units', 10));
  assert (select ready from public.supplier_ready_stock(s_a) where product_id = p_a) = 760, 'the warehouse person''s production counts';
  blocked := false;
  begin
    perform public.supplier_recipe_save(p_a, '[]'::jsonb);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'the warehouse person cannot change recipes';

  -- VRPRIME sees production and ready stock; another supplier does not.
  perform set_config('request.jwt.claims', json_build_object('sub', u_adm, 'role', 'authenticated')::text, true);
  select count(*) into n from public.supplier_production where supplier_id = s_a;
  assert n = 3, 'VRPRIME sees every production entry';
  assert (select ready from public.supplier_ready_stock(s_a) where product_id = p_a) = 760, 'VRPRIME sees the ready stock';
  perform set_config('request.jwt.claims', json_build_object('sub', u_oth, 'role', 'authenticated')::text, true);
  select (select count(*) from public.supplier_production) + (select count(*) from public.supplier_recipes) + (select count(*) from public.supplier_stock_counts) into n;
  assert n = 0, 'another supplier sees none of this production';
  blocked := false;
  begin
    perform public.supplier_ready_stock(s_a);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'another supplier cannot read this ready stock';
  blocked := false;
  begin
    perform public.supplier_production_save(jsonb_build_object('product_id', p_a, 'made_on', current_date, 'units', 10));
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'another supplier cannot enter this production';

  -- A chemical that makes liquid with water (half a litre of it makes 6 L here): recipes take it as litres of liquid,
  -- and production takes the chemical off by what it makes. The owner or VRPRIME says what it makes.
  perform set_config('request.jwt.claims', json_build_object('sub', u_raj, 'role', 'authenticated')::text, true);
  perform public.supplier_item_save(s_a, jsonb_build_object('id', i_chem, 'name', 'SP Kitchen chemical', 'kind', 'chemical', 'unit', 'litre',
                                                            'mix_qty', 0.5, 'mix_litres', 6));
  assert (select mix_qty = 0.5 and mix_litres = 6 from public.supplier_items where id = i_chem), 'half a litre of the chemical makes 6 L of liquid';
  perform public.supplier_item_save(s_a, jsonb_build_object('id', i_chem, 'name', 'SP Kitchen chemical', 'kind', 'chemical', 'unit', 'litre'));
  assert (select mix_litres = 6 from public.supplier_items where id = i_chem), 'saving without it keeps what it makes';
  blocked := false;
  begin
    perform public.supplier_item_save(s_a, jsonb_build_object('id', i_chem, 'name', 'SP Kitchen chemical', 'kind', 'chemical', 'unit', 'litre', 'mix_qty', 1));
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'what it makes needs both: how much makes how many litres';

  -- Boxes packed are the cartons used, whatever they held: 5 boxes of 12 use 5 cartons, not 60 over the 20 a carton.
  -- And a chemical comes off by its recipe in its own unit (20261208100000), whatever it was said to make with water:
  -- 0.5 a unit is 30 for 60 units.
  select on_hand into num from public.supplier_item_stock(s_a) where id = i_box;
  select on_hand into litres from public.supplier_item_stock(s_a) where id = i_chem;
  pr1 := public.supplier_production_save(jsonb_build_object('product_id', p_a, 'made_on', current_date, 'units', 60, 'cartons', 5));
  assert (select on_hand from public.supplier_item_stock(s_a) where id = i_box) = num - 5, 'boxes packed are the cartons used';
  assert (select on_hand from public.supplier_item_stock(s_a) where id = i_chem) = litres - 30, 'the chemical comes off by its recipe, in its own unit';
  perform public.supplier_production_delete(pr1);
  assert (select on_hand from public.supplier_item_stock(s_a) where id = i_box) = num, 'and come back with the entry';

  -- Recipe amounts keep 7 decimals (20261208110000): 0.3125 ml of a chemical counted in litres is 0.0003125 L, and
  -- 10,000 pieces take 3.125 L of it, not the 3.0 L that 4 decimals (0.0003) would give.
  perform public.supplier_recipe_save(p_a, jsonb_build_array(jsonb_build_object('item_id', i_chem, 'qty', 0.0003125)));
  assert (select qty = 0.0003125 from public.supplier_recipes where product_id = p_a and item_id = i_chem), 'a recipe keeps 7 decimals';
  select on_hand into litres from public.supplier_item_stock(s_a) where id = i_chem;
  pr1 := public.supplier_production_save(jsonb_build_object('product_id', p_a, 'made_on', current_date, 'units', 10000));
  assert (select on_hand from public.supplier_item_stock(s_a) where id = i_chem) = litres - 3.125, '10,000 pieces take 3.125 L';
  perform public.supplier_production_delete(pr1);
  perform public.supplier_recipe_save(p_a, jsonb_build_array(
    jsonb_build_object('item_id', i_bottle, 'qty', 1, 'per', 'unit'),
    jsonb_build_object('item_id', i_trig, 'qty', 1),
    jsonb_build_object('item_id', i_chem, 'qty', 0.5),
    jsonb_build_object('item_id', i_box, 'qty', 1, 'per', 'carton')));
  blocked := false;
  begin
    perform public.supplier_production_save(jsonb_build_object('product_id', p_a, 'made_on', current_date, 'units', 4, 'cartons', 5));
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'no more boxes than units';

  -- Stickers are weighed as well as counted: goods in and counts keep the kg. The warehouse person says how much a box
  -- holds.
  perform set_config('request.jwt.claims', json_build_object('sub', u_raj, 'role', 'authenticated')::text, true);
  i_stk := public.supplier_item_save(s_a, jsonb_build_object('name', 'SP Sticker', 'kind', 'label'));
  perform set_config('request.jwt.claims', json_build_object('sub', u_scan, 'role', 'authenticated')::text, true);
  num := public.supplier_item_receive(i_stk, 5000, null, 12.5);
  assert num = 5000 and (select weight_kg = 12.5 from public.supplier_item_moves where item_id = i_stk and reason = 'received'),
    'goods in keeps what the stickers weighed';
  num := public.supplier_item_count(i_stk, 4800, null, 12);
  assert num = -200 and (select weight_kg = 12 from public.supplier_item_moves where item_id = i_stk and reason = 'count'),
    'a count keeps what it weighed';
  assert (select kg = 12.5 from public.supplier_godown_events(s_a) where kind = 'in' and item_id = i_stk), 'the godown shows the weight';
  blocked := false;
  begin
    perform public.supplier_item_receive(i_stk, 10, null, 0);
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'a weight is above 0';
  perform public.supplier_item_set_box(i_trig, 750);
  assert (select box_qty = 750 from public.supplier_items where id = i_trig), 'the warehouse person says how much a box holds';
  perform public.supplier_item_set_box(i_trig, null);
  assert (select box_qty is null from public.supplier_items where id = i_trig), 'and can clear it';
  blocked := false;
  begin
    perform public.supplier_item_set_box(i_trig, 0);
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'a box holds more than nothing';

  perform set_config('request.jwt.claims', json_build_object('sub', u_oth, 'role', 'authenticated')::text, true);
  blocked := false;
  begin
    perform public.supplier_item_set_box(i_trig, 5);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'another supplier cannot set a box here';

  -- Removing a supply for good: the owner or VRPRIME. Its stock changes and recipe lines go with it, and the files only
  -- it used come back to be removed. Not by the warehouse person or another supplier, and not a supply with purchases.
  blocked := false;
  begin
    perform public.supplier_item_delete(i_stk);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'another supplier cannot remove a supply';
  perform set_config('request.jwt.claims', json_build_object('sub', u_scan, 'role', 'authenticated')::text, true);
  blocked := false;
  begin
    perform public.supplier_item_delete(i_stk);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'the warehouse person cannot remove a supply';
  -- The sticker gets two goods-in bills (one of them also on another supply's goods in), a photo and a recipe line.
  gp := s_a::text || '/goods-in/' || gen_random_uuid()::text || '.jpg';
  path := s_a::text || '/goods-in/' || gen_random_uuid()::text || '.jpg';
  perform public.supplier_item_receive(i_stk, 100, gp);
  perform public.supplier_item_receive(i_stk, 100, path);
  perform set_config('request.jwt.claims', json_build_object('sub', u_raj, 'role', 'authenticated')::text, true);
  i_spare := public.supplier_item_save(s_a, jsonb_build_object('name', 'SP Spare cap', 'kind', 'cap'));
  perform public.supplier_item_receive(i_spare, 10, path);
  t := s_a::text || '/items/' || gen_random_uuid()::text || '.jpg';
  perform public.supplier_item_set_photo(i_stk, t);
  perform public.supplier_recipe_save(p_a, (select jsonb_agg(jsonb_build_object('item_id', r.item_id, 'qty', r.qty, 'per', r.per)) from public.supplier_recipes r where r.product_id = p_a)
                                           || jsonb_build_array(jsonb_build_object('item_id', i_stk, 'qty', 1)));
  assert (select count(*) from public.supplier_recipes where product_id = p_a) = 5, 'the sticker is in the recipe';
  blocked := false;
  begin
    perform public.supplier_item_delete(i_bottle);
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked and exists (select 1 from public.supplier_items where id = i_bottle), 'a supply with purchases is not removed';
  gone := public.supplier_item_delete(i_stk);
  assert gone = array[t, gp], 'its photo and its own bill come back to be removed, not the bill another supply shows';
  assert not exists (select 1 from public.supplier_items where id = i_stk), 'the supply is gone';
  assert not exists (select 1 from public.supplier_item_moves where item_id = i_stk), 'its stock changes went with it';
  assert (select count(*) from public.supplier_recipes where product_id = p_a) = 4, 'it came out of the recipe, and the rest of it stayed';
  assert not exists (select 1 from public.supplier_godown_events(s_a) where item_id = i_stk), 'the godown no longer shows it';
  assert exists (select 1 from public.supplier_item_moves where item_id = i_spare and photo_path = path), 'the other supply keeps its bill';
  blocked := false;
  begin
    perform public.supplier_item_delete(i_stk);
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'removing it again says it is no longer there';
  perform public.supplier_item_delete(public.supplier_item_save(s_a, jsonb_build_object('name', 'SP Sticker', 'kind', 'label')));
  t := s_a::text || '/items/' || gen_random_uuid()::text || '.jpg';
  perform public.supplier_item_set_photo(i_spare, t);
  perform public.supplier_item_set_photo(i_trig, t);
  perform set_config('request.jwt.claims', json_build_object('sub', u_adm, 'role', 'authenticated')::text, true);
  gone := public.supplier_item_delete(i_spare);
  assert gone = array[path] and not exists (select 1 from public.supplier_items where id = i_spare),
    'VRPRIME can remove a supply too; a bill goes with the last supply that showed it, a photo another supply shows stays';
  reset role;
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  set local role anon;
  blocked := false;
  begin
    perform public.supplier_item_delete(i_bottle);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'a signed-out visitor cannot remove a supply';
  reset role;

  -- =====================================================================================
  -- 8. Product photos: one per master SKU; VRPRIME sets them, a supplier with that product sees them
  -- =====================================================================================
  reset role;
  ph1 := gen_random_uuid()::text || '.jpg';
  ph2 := gen_random_uuid()::text || '.jpg';
  -- A photo for the master SKU of Rajesh's product, and one for a master SKU no supplier has. Put in directly: the
  -- files themselves are not needed to check who sees what.
  insert into public.master_photos (code, path) values ('SPCHK-1', ph1), ('SPCHK-X', gen_random_uuid()::text || '.jpg');

  perform set_config('request.jwt.claims', json_build_object('sub', u_raj, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into n from public.master_photos;
  assert n = 1, 'a supplier sees the photos of its own products'' master SKUs only';
  assert (select x.path from public.supplier_product_photos(s_a) x where x.product_id = p_a) = ph1, 'its product comes with its photo';
  assert private.can_see_photo_file(ph1), 'the supplier may open its product''s photo file';
  blocked := false;
  begin
    perform public.master_photo_set('SPCHK-1', ph2);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'a supplier cannot set photos';
  blocked := false;
  begin
    perform public.master_photo_remove('SPCHK-1');
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'a supplier cannot remove photos';

  perform set_config('request.jwt.claims', json_build_object('sub', u_scan, 'role', 'authenticated')::text, true);
  select count(*) into n from public.master_photos;
  assert n = 1, 'the warehouse person sees them too';

  perform set_config('request.jwt.claims', json_build_object('sub', u_oth, 'role', 'authenticated')::text, true);
  select count(*) into n from public.master_photos;
  assert n = 0, 'another supplier sees none of them';
  assert not private.can_see_photo_file(ph1), 'nor may it open the file';
  blocked := false;
  begin
    perform public.supplier_product_photos(s_a);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'another supplier cannot list them';

  perform set_config('request.jwt.claims', json_build_object('sub', u_adm, 'role', 'authenticated')::text, true);
  select count(*) into n from public.master_photos where code in ('SPCHK-1', 'SPCHK-X');
  assert n = 2, 'VRPRIME sees every photo';
  blocked := false;
  begin
    perform public.master_photo_set('SPCHK-1', ph2);
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'a photo whose file never arrived is refused';
  blocked := false;
  begin
    perform public.master_photo_set('SPCHK-NO-SUCH', ph1);
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'an unknown master SKU is refused';
  reset role;
  -- With the new file there (where SQL may add one: the live database may not let it), a new photo replaces the old
  -- one and hands back the old file for the app to remove.
  begin
    insert into storage.objects (bucket_id, name) values ('product-photos', ph2);
    stored := true;
  exception when others then
    stored := false;
  end;
  set local role authenticated;
  if stored then
    assert public.master_photo_set('SPCHK-1', ph2) = ph1, 'replacing a photo hands back the old file';
    assert (select f.path from public.master_photos f where f.code = 'SPCHK-1') = ph2, 'the new photo is in place';
  end if;
  assert public.master_photo_remove('SPCHK-X') is not null, 'removing a photo hands back its file';
  assert not exists (select 1 from public.master_photos where code = 'SPCHK-X'), 'and the photo is gone';
  reset role;

  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  set local role anon;
  blocked := false;
  begin
    select count(*) into n from public.master_photos;
    blocked := n = 0;
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'a signed-out visitor sees no photos';
  reset role;

  -- =====================================================================================
  -- 9. Changing the pieces in a carton: a new label with the new count replaces the old one
  -- =====================================================================================
  perform set_config('request.jwt.claims', json_build_object('sub', u_raj, 'role', 'authenticated')::text, true);
  set local role authenticated;
  d_r := public.supplier_dispatch_create(s_a, current_date + 2, 'repack check', jsonb_build_array(jsonb_build_object('product_id', p_a, 'cartons', 3)));
  reset role;
  -- The Edge Function's part, by hand: 3 labels of 20 pieces.
  res := public.supplier_labels_claim(d_r);
  assert (res->'lines'->0->>'units')::int = 20 and (res->'lines'->0->>'need')::int = 3, 'three labels of 20 pieces are asked for: ' || res::text;
  select jsonb_agg(jsonb_build_object('product_id', p_a, 'carton_type', 'H', 'units', 20, 'serial', '1029' || lpad(g::text, 12, '0'), 'svg', null)) into lab
  from generate_series(1, 3) g;
  n := public.supplier_labels_save(d_r, lab);
  assert n = 3, 'three labels saved';
  perform public.supplier_labels_done(d_r, null);
  select array_agg(id order by carton_no) into ids from public.supplier_cartons where dispatch_id = d_r;

  -- Changing a label's pieces voids it for a new one: the owner's, not the warehouse person's. The owner changes the
  -- third carton to 12 pieces.
  perform set_config('request.jwt.claims', json_build_object('sub', u_scan, 'role', 'authenticated')::text, true);
  set local role authenticated;
  blocked := false;
  begin
    perform public.supplier_cartons_repack(array[ids[3]], 12);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'the warehouse person cannot change a label''s pieces';
  perform set_config('request.jwt.claims', json_build_object('sub', u_raj, 'role', 'authenticated')::text, true);
  n := public.supplier_cartons_repack(array[ids[3]], 12); -- pieces alone, as the app called it before weights
  assert n = 1, 'one label changed';
  assert (select status = 'void' and void_reason = 'pieces changed' from public.supplier_cartons where id = ids[3]), 'its old label is void';
  n := public.supplier_cartons_repack(array[ids[1]], 20, null);
  assert n = 0, 'a label that already has the count is left as it is';
  reset role;
  res := public.supplier_labels_claim(d_r);
  assert jsonb_array_length(res->'lines') = 1 and (res->'lines'->0->>'units')::int = 12 and (res->'lines'->0->>'need')::int = 1,
    'one new label is asked for, with 12 pieces: ' || res::text;
  assert res->'lines'->0->'weight' = 'null'::jsonb, 'a label with another count goes out with no carton weight';
  n := public.supplier_labels_save(d_r, jsonb_build_array(jsonb_build_object('product_id', p_a, 'carton_type', 'H', 'units', 12, 'serial', '1029000000000099', 'svg', null)));
  assert n = 1, 'the new label is saved';
  perform public.supplier_labels_done(d_r, null);
  assert (select units = 12 and replaces = ids[3] and weight_per_carton is null from public.supplier_cartons where barcode = '1029000000000099'),
    'it holds 12 pieces and replaces the old label';
  assert (select count(*) from public.supplier_label_requests where dispatch_id = d_r and done_carton is not null) = 1, 'the request is settled';
  assert public.supplier_labels_claim(d_r) is null, 'nothing more is owed';

  -- The owner changes the other two to 18 at once; refused cases; then giving up unused labels.
  perform set_config('request.jwt.claims', json_build_object('sub', u_raj, 'role', 'authenticated')::text, true);
  set local role authenticated;
  n := public.supplier_cartons_repack(array[ids[1], ids[2]], 18, null);
  assert n = 2, 'two labels changed at once';
  blocked := false;
  begin
    perform public.supplier_cartons_repack(array[ids[3]], 5, null);
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'a void label cannot be changed';
  blocked := false;
  begin
    perform public.supplier_cartons_repack(array[(select id from public.supplier_cartons where barcode = '1029000000000099')], 0, null);
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'a carton holds at least one piece';
  q := (select c.id from public.supplier_cartons c where c.barcode = '1029000000000099');
  perform set_config('request.jwt.claims', json_build_object('sub', u_oth, 'role', 'authenticated')::text, true);
  blocked := false;
  begin
    perform public.supplier_cartons_repack(array[q], 10, null);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'another supplier cannot change these labels';
  perform set_config('request.jwt.claims', json_build_object('sub', u_raj, 'role', 'authenticated')::text, true);
  reset role;
  assert (select (l->>'need')::int from jsonb_array_elements(public.supplier_labels_claim(d_r)->'lines') l where (l->>'units')::int = 18) = 2,
    'two new labels of 18 pieces are owed';
  perform public.supplier_labels_done(d_r, null);
  set local role authenticated;
  n := public.supplier_dispatch_void_unused(d_r);
  assert not exists (select 1 from public.supplier_label_requests where dispatch_id = d_r and done_carton is null), 'giving up unused labels gives up the new ones not made';
  reset role;
  assert public.supplier_labels_claim(d_r) is null, 'and then nothing is owed';
  assert (select cartons from public.supplier_dispatch_lines where dispatch_id = d_r) = 3, 'the plan keeps its 3 cartons';

  -- Carton weight: a dispatch line can carry its own; a carton can get a new weight with its pieces, or alone.
  perform set_config('request.jwt.claims', json_build_object('sub', u_raj, 'role', 'authenticated')::text, true);
  set local role authenticated;
  d_w := public.supplier_dispatch_create(s_a, current_date + 2, 'weight check',
    jsonb_build_array(jsonb_build_object('product_id', p_a, 'cartons', 2, 'weight_per_carton', 7.25)));
  blocked := false;
  begin
    perform public.supplier_dispatch_create(s_a, current_date + 2, null,
      jsonb_build_array(jsonb_build_object('product_id', p_a, 'cartons', 1, 'weight_per_carton', 5), jsonb_build_object('product_id', p_a, 'cartons', 1, 'weight_per_carton', 6)));
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'one product cannot be on two lines with different weights';
  reset role;
  assert (select weight_per_carton from public.supplier_dispatch_lines where dispatch_id = d_w) = 7.25, 'a dispatch line keeps the weight given for it';
  res := public.supplier_labels_claim(d_w);
  assert (res->'lines'->0->>'weight')::numeric = 7.25, 'its labels are asked for with that weight: ' || res::text;
  n := public.supplier_labels_save(d_w, (select jsonb_agg(jsonb_build_object('product_id', p_a, 'carton_type', 'H', 'units', 20, 'serial', '1039' || lpad(g::text, 12, '0'), 'svg', null))
                                         from generate_series(1, 2) g));
  perform public.supplier_labels_done(d_w, null);
  assert (select count(*) from public.supplier_cartons where dispatch_id = d_w and weight_per_carton = 7.25) = 2, 'and the labels carry it';
  select array_agg(id order by carton_no) into ids from public.supplier_cartons where dispatch_id = d_w;
  set local role authenticated;
  n := public.supplier_cartons_repack(array[ids[1]], 20, 7.25);
  assert n = 0, 'the same pieces and weight change nothing';
  n := public.supplier_cartons_repack(array[ids[1]], 20, 7.9);
  assert n = 1, 'a new weight alone makes a new label';
  assert (select void_reason from public.supplier_cartons where id = ids[1]) = 'weight changed', 'the old label says why it is void';
  n := public.supplier_cartons_repack(array[ids[2]], 10, 3.8);
  assert n = 1, 'pieces and weight together';
  reset role;
  res := public.supplier_labels_claim(d_w);
  assert (select (l->>'weight')::numeric from jsonb_array_elements(res->'lines') l where (l->>'units')::int = 20) = 7.9,
    'the full carton is asked for at its new weight: ' || res::text;
  assert (select (l->>'weight')::numeric from jsonb_array_elements(res->'lines') l where (l->>'units')::int = 10) = 3.8, 'the 10-piece carton at its own weight';
  n := public.supplier_labels_save(d_w, jsonb_build_array(
    jsonb_build_object('product_id', p_a, 'carton_type', 'H', 'units', 20, 'serial', '1039000000000091', 'svg', null),
    jsonb_build_object('product_id', p_a, 'carton_type', 'H', 'units', 10, 'serial', '1039000000000092', 'svg', null)));
  assert n = 2, 'both new labels saved';
  perform public.supplier_labels_done(d_w, null);
  assert (select weight_per_carton from public.supplier_cartons where barcode = '1039000000000091') = 7.9, 'the new full carton weighs 7.9 kg';
  assert (select weight_per_carton from public.supplier_cartons where barcode = '1039000000000092') = 3.8, 'the 10-piece carton weighs 3.8 kg';
  q := (select c.id from public.supplier_cartons c where c.barcode = '1039000000000092');
  set local role authenticated;
  blocked := false;
  begin
    perform public.supplier_cartons_repack(array[q], 10, 0);
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'a weight of 0 is refused';
  reset role;

  -- More products on a dispatch after it is made: a new product, and more cartons of one already on it.
  perform set_config('request.jwt.claims', json_build_object('sub', u_raj, 'role', 'authenticated')::text, true);
  set local role authenticated;
  d_x := public.supplier_dispatch_create(s_a, current_date + 2, 'add check', jsonb_build_array(jsonb_build_object('product_id', p_a, 'cartons', 2)));
  reset role;
  n := public.supplier_labels_save(d_x, jsonb_build_array(
    jsonb_build_object('product_id', p_a, 'carton_type', 'H', 'units', 20, 'serial', '1049000000000001', 'svg', null),
    jsonb_build_object('product_id', p_a, 'carton_type', 'H', 'units', 20, 'serial', '1049000000000002', 'svg', null)));
  assert n = 2, 'the first two labels are made';
  perform public.supplier_labels_done(d_x, null);
  set local role authenticated;
  n := public.supplier_dispatch_add_lines(d_x, jsonb_build_array(jsonb_build_object('product_id', p_a2, 'cartons', 3), jsonb_build_object('product_id', p_a, 'cartons', 1)));
  assert n = 4, 'four cartons added';
  reset role;
  assert (select cartons from public.supplier_dispatch_lines where dispatch_id = d_x and product_id = p_a) = 3, 'more cartons of a product on it join its line';
  assert (select cartons = 3 and units_per_carton = 12 from public.supplier_dispatch_lines where dispatch_id = d_x and product_id = p_a2), 'a new product gets its own line';
  res := public.supplier_labels_claim(d_x);
  assert (select sum((l->>'need')::int) from jsonb_array_elements(res->'lines') l) = 4, 'their four labels are asked for: ' || res::text;
  assert (select (l->>'weight')::numeric from jsonb_array_elements(res->'lines') l where l->>'product_id' = p_a::text) = 8.46,
    'the added carton keeps its line''s weight: ' || res::text;
  blocked := false;
  begin
    perform public.supplier_dispatch_add_lines(d_x, jsonb_build_array(jsonb_build_object('product_id', p_a, 'cartons', 1)));
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'no products are added while its labels are being made';
  n := public.supplier_labels_save(d_x, jsonb_build_array(jsonb_build_object('product_id', p_a2, 'carton_type', 'T', 'units', 12, 'serial', '1049000000000003', 'svg', null)));
  assert n = 1 and (select carton_no from public.supplier_cartons where barcode = '1049000000000003') = 3, 'an added carton''s label takes the next number';
  perform public.supplier_labels_done(d_x, null);
  set local role authenticated;
  -- The same product again with other pieces: more cartons of its line, each with a label request for its pieces and weight.
  n := public.supplier_dispatch_add_lines(d_x, jsonb_build_array(jsonb_build_object('product_id', p_a, 'cartons', 2, 'units_per_carton', 10, 'weight_per_carton', 4.5)));
  assert n = 2, 'two cartons of other pieces added';
  reset role;
  assert (select cartons = 5 and units_per_carton = 20 from public.supplier_dispatch_lines where dispatch_id = d_x and product_id = p_a), 'they join the product''s line, which keeps its pieces';
  assert (select count(*) from public.supplier_label_requests where dispatch_id = d_x and product_id = p_a and units = 10 and weight = 4.5 and done_carton is null) = 2,
    'each gets a label request with its own pieces and weight';
  assert (select n.need from private.supplier_labels_needed(d_x) n where n.product_id = p_a and n.units = 10) = 2
     and (select n.need from private.supplier_labels_needed(d_x) n where n.product_id = p_a and n.units = 20) = 1,
    'their two labels are needed with 10 pieces; with 20, still only the one added before';
  set local role authenticated;
  blocked := false;
  begin
    perform public.supplier_dispatch_add_lines(d_x, jsonb_build_array(jsonb_build_object('product_id', p_a, 'cartons', 1, 'units_per_carton', 10, 'weight_per_carton', 5)));
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'the same other pieces cannot come with another weight';
  blocked := false;
  begin
    perform public.supplier_dispatch_add_lines(d_x, jsonb_build_array(jsonb_build_object('product_id', p_a, 'cartons', 1, 'units_per_carton', 20, 'weight_per_carton', 9)));
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'the line''s own pieces cannot come with another weight';
  -- A new dispatch with a product twice: the first pieces are its line's, the others are label requests.
  dd := public.supplier_dispatch_create(s_a, current_date + 3, 'twice check', jsonb_build_array(
    jsonb_build_object('product_id', p_a, 'cartons', 2),
    jsonb_build_object('product_id', p_a2, 'cartons', 1),
    jsonb_build_object('product_id', p_a, 'cartons', 3, 'units_per_carton', 10, 'weight_per_carton', 4.5)));
  reset role;
  assert (select cartons = 5 and units_per_carton = 20 from public.supplier_dispatch_lines where dispatch_id = dd and product_id = p_a), 'one line of five cartons with the first pieces';
  res := public.supplier_labels_claim(dd);
  assert (select (l->>'need')::int = 2 from jsonb_array_elements(res->'lines') l where l->>'product_id' = p_a::text and (l->>'units')::int = 20)
     and (select (l->>'need')::int = 3 and (l->>'weight')::numeric = 4.5 from jsonb_array_elements(res->'lines') l where l->>'product_id' = p_a::text and (l->>'units')::int = 10),
    'the inventory software is asked for 2 labels of 20 pieces and 3 of 10 pieces at 4.5 kg: ' || res::text;
  n := public.supplier_labels_save(dd, jsonb_build_array(
    jsonb_build_object('product_id', p_a, 'carton_type', 'H', 'units', 10, 'serial', '1049000000000091', 'svg', null),
    jsonb_build_object('product_id', p_a, 'carton_type', 'H', 'units', 20, 'serial', '1049000000000092', 'svg', null)));
  assert n = 2 and (select weight_per_carton from public.supplier_cartons where barcode = '1049000000000091') = 4.5
     and (select weight_per_carton from public.supplier_cartons where barcode = '1049000000000092') = 8.46,
    'each label takes its own pieces and weight';
  perform public.supplier_labels_done(dd, null);
  set local role authenticated;
  blocked := false;
  begin
    perform public.supplier_dispatch_create(s_a, current_date + 3, 'twice bad', jsonb_build_array(
      jsonb_build_object('product_id', p_a, 'cartons', 2, 'units_per_carton', 10, 'weight_per_carton', 4),
      jsonb_build_object('product_id', p_a, 'cartons', 3, 'units_per_carton', 10, 'weight_per_carton', 4.5)));
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'a new dispatch cannot have the same pieces of a product at two weights';
  -- That dispatch was only for this check: the checks below expect d_x to be the newest.
  reset role;
  -- Challan numbers: none until a series is started, then each new dispatch takes the next.
  assert (select challan_no from public.supplier_dispatches where id = dd) is null, 'no challan number before the series starts';
  update public.supplier_dispatches set challan_no = 14 where id = dd;
  set local role authenticated;
  d_w := public.supplier_dispatch_create(s_a, current_date + 3, 'challan check', jsonb_build_array(jsonb_build_object('product_id', p_a, 'cartons', 1)));
  reset role;
  assert (select challan_no from public.supplier_dispatches where id = d_w) = 15, 'the next dispatch takes challan 15';
  assert (select challan_no from public.supplier_dispatches where id = d_x) is null, 'older dispatches stay without';
  delete from public.supplier_dispatches where id = d_w;
  delete from public.supplier_dispatches where id = dd;
  set local role authenticated;
  blocked := false;
  begin
    perform public.supplier_dispatch_add_lines(d_x, jsonb_build_array(jsonb_build_object('product_id', (select id from public.supplier_products where supplier_id = s_a and name = 'SP Unlinked'), 'cartons', 1)));
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'a product with no master SKU cannot be added';
  blocked := false;
  begin
    perform public.supplier_dispatch_add_lines(d_x, jsonb_build_array(jsonb_build_object('product_id', p_b, 'cartons', 1)));
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'another supplier''s product cannot be added';
  blocked := false;
  begin
    perform public.supplier_dispatch_add_lines(d_a, jsonb_build_array(jsonb_build_object('product_id', p_a, 'cartons', 1)));
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'a dispatch that left takes no more products';
  perform set_config('request.jwt.claims', json_build_object('sub', u_scan, 'role', 'authenticated')::text, true);
  blocked := false;
  begin
    perform public.supplier_dispatch_add_lines(d_x, jsonb_build_array(jsonb_build_object('product_id', p_a, 'cartons', 1)));
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'the warehouse person cannot add products';
  perform set_config('request.jwt.claims', json_build_object('sub', u_oth, 'role', 'authenticated')::text, true);
  blocked := false;
  begin
    perform public.supplier_dispatch_add_lines(d_x, jsonb_build_array(jsonb_build_object('product_id', p_a, 'cartons', 1)));
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'another supplier cannot add to this dispatch';

  -- Send plans can be deleted for good, by VRPRIME only: an open one (the supplier is told to stop), a cancelled one,
  -- and one that became a dispatch (the dispatch stays). Dispatches themselves are never deleted.
  perform set_config('request.jwt.claims', json_build_object('sub', u_adm, 'role', 'authenticated')::text, true);
  pl3 := public.supplier_plan_create(s_a, (now() at time zone 'Asia/Kolkata')::date + 4, 'to delete',
    jsonb_build_array(jsonb_build_object('product_id', p_a, 'cartons', 2)));
  perform set_config('request.jwt.claims', json_build_object('sub', u_raj, 'role', 'authenticated')::text, true);
  blocked := false;
  begin
    perform public.supplier_plan_delete(pl3);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'the supplier''s owner cannot delete a send plan';
  perform set_config('request.jwt.claims', json_build_object('sub', u_scan, 'role', 'authenticated')::text, true);
  blocked := false;
  begin
    perform public.supplier_plan_delete(pl3);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'nor the warehouse person';
  perform set_config('request.jwt.claims', json_build_object('sub', u_oth, 'role', 'authenticated')::text, true);
  blocked := false;
  begin
    perform public.supplier_plan_delete(pl3);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'nor another supplier';
  perform set_config('request.jwt.claims', json_build_object('sub', u_adm, 'role', 'authenticated')::text, true);
  perform public.supplier_plan_delete(pl3);
  reset role;
  assert not exists (select 1 from public.supplier_send_plans where id = pl3), 'VRPRIME deletes an open send plan for good';
  assert not exists (select 1 from public.supplier_send_plan_lines where plan_id = pl3), 'with its lines';
  assert (select count(*) from public.notifications where kind = 'supplier_plan' and user_id = u_raj and title like 'VRPRIME deleted send plan %') = 1,
    'the supplier''s owner is told to stop';
  assert (select count(*) from public.notifications where kind = 'supplier_plan' and title like 'VRPRIME deleted send plan %' and user_id in (u_scan, u_oth, u_off, u_adm)) = 0,
    'nobody else is';
  set local role authenticated;
  perform public.supplier_plan_delete(pl2);
  perform public.supplier_plan_delete(pl);
  reset role;
  assert not exists (select 1 from public.supplier_send_plans where id in (pl, pl2)), 'a cancelled plan and one that became a dispatch can be deleted too';
  assert exists (select 1 from public.supplier_dispatches where id = dp), 'the dispatch made from a plan stays';
  assert (select count(*) from public.notifications where kind = 'supplier_plan' and user_id = u_raj and title like 'VRPRIME deleted send plan %') = 1,
    'nothing is said about plans already done with';
  blocked := false;
  begin
    perform public.supplier_plan_delete(pl);
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'a deleted plan is gone';

  -- The day book (since 2026-11-26): goods in and dispatch, day by day, for the supplier's owner and VRPRIME only. Checked
  -- here, while the dispatch sent above is still there.
  dday := (now() at time zone 'Asia/Kolkata')::date;
  reset role;
  -- A goods in from ten days back, kept apart from this week's.
  insert into public.supplier_item_moves (supplier_id, item_id, qty, reason, moved_on, created_by, created_at, note)
  values (s_a, i_bottle, 40, 'received', dday - 10, u_scan, (dday - 10)::timestamp at time zone 'Asia/Kolkata' + interval '9 hours', 'old bill');
  -- Another supplier's goods in, loading and sent dispatch this week, which must never show here.
  insert into public.supplier_items (supplier_id, name, kind) values (s_b, 'SP B bottle', 'bottle') returning id into i_b;
  insert into public.supplier_item_moves (supplier_id, item_id, qty, reason, moved_on, created_by) values (s_b, i_b, 7, 'received', dday, u_oth);
  select * into strict ckb from public.supplier_cartons where supplier_id = s_b order by created_at, carton_no limit 1;
  update public.supplier_cartons set status = 'loaded', loaded_at = now(), loaded_by = u_oth where id = ckb.id;
  select * into strict db_b from public.supplier_dispatches where id = ckb.dispatch_id;
  perform set_config('request.jwt.claims', json_build_object('sub', u_oth, 'role', 'authenticated')::text, true);
  update public.supplier_dispatches set status = 'closed', closed_at = now(), closed_by = u_oth where id = db_b.id;
  -- One carton of the dispatch sent has not reached VRPRIME yet.
  select c.* into strict ck from public.supplier_cartons c join public.supplier_dispatches d on d.id = c.dispatch_id
   where c.supplier_id = s_a and c.status = 'loaded' and c.inbound_status = 'received' and d.status in ('closed', 'received')
   order by c.created_at, c.carton_no limit 1;
  update public.supplier_cartons set inbound_status = null, inbound_at = null where id = ck.id;
  perform set_config('request.jwt.claims', json_build_object('sub', u_raj, 'role', 'authenticated')::text, true);
  set local role authenticated;
  book := public.supplier_day_book(s_a, dday - 6, dday);
  reset role;
  assert jsonb_array_length(book->'in') > 0 and jsonb_array_length(book->'loaded') > 0 and jsonb_array_length(book->'sent') > 0,
    'the check has goods in, loading and a dispatch sent this week';
  assert (select array_agg((e->>'id')::bigint order by (e->>'id')::bigint) from jsonb_array_elements(book->'in') e)
       = (select array_agg(id order by id) from public.supplier_item_moves where supplier_id = s_a and reason = 'received' and moved_on between dday - 6 and dday),
    'the day book lists every goods in of those days, and nothing else';
  assert not exists (select 1 from jsonb_array_elements(book->'in') e
                     join public.supplier_item_moves m on m.id = (e->>'id')::bigint
                     left join public.profiles p on p.id = m.created_by
                     where e->>'who' <> coalesce(p.name, '') or (e->>'item_id')::uuid <> m.item_id or (e->>'qty')::numeric <> m.qty
                        or (e->>'day')::date <> m.moved_on or (e->>'at')::timestamptz <> m.created_at
                        or e->>'photo_path' is distinct from m.photo_path or (e->>'kg')::numeric is distinct from m.weight_kg),
    'each goods in says when, who entered it, the supply, how much, what it weighed and the bill';
  assert exists (select 1 from jsonb_array_elements(book->'in') e where e->>'who' = 'SP Scanner' and e->>'photo_path' is not null),
    'the warehouse person''s goods in are named as his, with the bill photo';
  assert (select sum((e->>'cartons')::int) from jsonb_array_elements(book->'loaded') e)
       = (select count(*) from public.supplier_cartons where supplier_id = s_a and status = 'loaded' and (loaded_at at time zone 'Asia/Kolkata')::date between dday - 6 and dday)
     and (select sum((e->>'units')::int) from jsonb_array_elements(book->'loaded') e)
       = (select sum(units) from public.supplier_cartons where supplier_id = s_a and status = 'loaded' and (loaded_at at time zone 'Asia/Kolkata')::date between dday - 6 and dday),
    'every carton loaded on those days is counted once, with its pieces';
  assert (select count(*) = count(distinct (e->>'day', e->>'dispatch_id', e->>'product_id', e->>'who')) from jsonb_array_elements(book->'loaded') e),
    'loading is one line per day, dispatch, product and person';
  assert exists (select 1 from jsonb_array_elements(book->'loaded') e where e->>'who' = 'SP Scanner'), 'loading is named by who scanned';
  assert not exists (select 1 from jsonb_array_elements(book->'loaded') e
                     join public.supplier_dispatches d on d.id = (e->>'dispatch_id')::uuid
                     where d.supplier_id <> s_a or d.number <> (e->>'number')::int or d.status <> e->>'status'),
    'loading names this supplier''s dispatches, with their numbers';
  assert (select array_agg(e->>'dispatch_id' order by e->>'dispatch_id') from jsonb_array_elements(book->'sent') e)
       = (select array_agg(id::text order by id::text) from public.supplier_dispatches
          where supplier_id = s_a and status in ('closed', 'received') and (closed_at at time zone 'Asia/Kolkata')::date between dday - 6 and dday),
    'every dispatch sent on those days, and nothing else';
  assert not exists (select 1 from jsonb_array_elements(book->'sent') e
                     join public.supplier_dispatches d on d.id = (e->>'dispatch_id')::uuid
                     left join public.profiles p on p.id = d.closed_by
                     where e->>'who' <> coalesce(p.name, '') or (e->>'at')::timestamptz <> d.closed_at
                        or (e->>'cartons')::int <> (select count(*) from public.supplier_cartons c where c.dispatch_id = d.id and c.status = 'loaded')
                        or (e->>'units')::int <> (select coalesce(sum(c.units), 0) from public.supplier_cartons c where c.dispatch_id = d.id and c.status = 'loaded')
                        or (e->>'arrived')::int <> (select count(*) from public.supplier_cartons c where c.dispatch_id = d.id and c.status = 'loaded' and c.inbound_status = 'received')),
    'a sent dispatch shows when and who closed it, its loaded cartons and pieces, and how many reached VRPRIME';
  assert exists (select 1 from jsonb_array_elements(book->'sent') e where (e->>'dispatch_id')::uuid = ck.dispatch_id and (e->>'arrived')::int < (e->>'cartons')::int),
    'a dispatch with a carton not yet at VRPRIME says so';
  assert not exists (select 1 from jsonb_array_elements(book->'in') e where e->>'note' = 'old bill'), 'a goods in before the first day is left out';

  -- VRPRIME sees the same.
  perform set_config('request.jwt.claims', json_build_object('sub', u_adm, 'role', 'authenticated')::text, true);
  set local role authenticated;
  res := public.supplier_day_book(s_a, dday - 6, dday);
  assert res = book, 'VRPRIME sees the same day book as the supplier''s owner';
  book := public.supplier_day_book(s_a, dday - 10, dday - 10);
  assert jsonb_array_length(book->'in') = 1 and book->'in'->0->>'note' = 'old bill' and book->'in'->0->>'who' = 'SP Scanner'
     and jsonb_array_length(book->'loaded') = 0 and jsonb_array_length(book->'sent') = 0,
    'one day shows only what happened that day';
  reset role;

  -- The days are India's: a carton loaded at 12:10 am there is on that day, though it is still the day before in UTC.
  update public.supplier_cartons set loaded_at = (dday - 3)::timestamp at time zone 'Asia/Kolkata' + interval '10 minutes' where id = ck.id;
  perform set_config('request.jwt.claims', json_build_object('sub', u_raj, 'role', 'authenticated')::text, true);
  set local role authenticated;
  book := public.supplier_day_book(s_a, dday - 3, dday - 3);
  assert jsonb_array_length(book->'loaded') = 1 and (book->'loaded'->0->>'cartons')::int = 1 and book->'loaded'->0->>'day' = (dday - 3)::text
     and (book->'loaded'->0->>'dispatch_id')::uuid = ck.dispatch_id,
    'a carton loaded at 12:10 am in India is on that day';
  book := public.supplier_day_book(s_a, dday - 4, dday - 4);
  assert jsonb_array_length(book->'loaded') = 0, 'and not on the day before';
  reset role;
  update public.supplier_cartons set loaded_at = ck.loaded_at, inbound_status = ck.inbound_status, inbound_at = ck.inbound_at where id = ck.id;
  update public.supplier_dispatches set status = db_b.status, closed_at = db_b.closed_at, closed_by = db_b.closed_by where id = db_b.id;
  update public.supplier_cartons set status = ckb.status, loaded_at = ckb.loaded_at, loaded_by = ckb.loaded_by where id = ckb.id;
  delete from public.supplier_items where id = i_b;
  delete from public.supplier_item_moves where supplier_id = s_a and note = 'old bill';

  -- A year at most, the first day first.
  perform set_config('request.jwt.claims', json_build_object('sub', u_raj, 'role', 'authenticated')::text, true);
  set local role authenticated;
  book := public.supplier_day_book(s_a, dday - 366, dday);
  assert jsonb_typeof(book->'in') = 'array', 'a whole year can be asked for';
  foreach t in array array['back to front', 'more than a year', 'no first day'] loop
    blocked := false;
    begin
      perform public.supplier_day_book(s_a, case t when 'back to front' then dday + 1 when 'more than a year' then dday - 367 end, dday);
    exception when invalid_parameter_value then blocked := true;
    end;
    assert blocked, format('the day book refuses a range %s', t);
  end loop;

  -- Not the warehouse person, another supplier, a switched-off login or a signed-out visitor.
  foreach q in array array[u_scan, u_oth, u_off] loop
    perform set_config('request.jwt.claims', json_build_object('sub', q, 'role', 'authenticated')::text, true);
    blocked := false;
    begin
      perform public.supplier_day_book(s_a, dday - 6, dday);
    exception when insufficient_privilege then blocked := true;
    end;
    assert blocked, format('the day book is refused to %s', (select name from public.profiles where id = q));
  end loop;
  reset role;
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  set local role anon;
  blocked := false;
  begin
    perform public.supplier_day_book(s_a, dday - 6, dday);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'the day book is refused to a signed-out visitor';
  reset role;

  -- Dispatches can be deleted for good too (since 2026-11-26), by VRPRIME only: everything of it goes with it, a
  -- notification that leads to it goes, its people are told to stop loading one still open, and its number is never
  -- given out again.
  perform set_config('request.jwt.claims', json_build_object('sub', u_raj, 'role', 'authenticated')::text, true);
  set local role authenticated;
  blocked := false;
  begin
    perform public.supplier_dispatch_delete(d_x);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'the supplier''s owner cannot delete a dispatch';
  perform set_config('request.jwt.claims', json_build_object('sub', u_scan, 'role', 'authenticated')::text, true);
  blocked := false;
  begin
    perform public.supplier_dispatch_delete(d_x);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'nor the warehouse person';
  perform set_config('request.jwt.claims', json_build_object('sub', u_oth, 'role', 'authenticated')::text, true);
  blocked := false;
  begin
    perform public.supplier_dispatch_delete(d_x);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'nor another supplier';
  reset role;
  select number into n from public.supplier_dispatches where id = d_x;
  assert n = (select max(number) from public.supplier_dispatches where supplier_id = s_a), 'the dispatch to delete is the newest';
  insert into public.notifications (user_id, kind, url, title) values (u_raj, 'supplier_due', '/supplier/dispatches/' || d_x::text, 'SP old due');
  perform set_config('request.jwt.claims', json_build_object('sub', u_adm, 'role', 'authenticated')::text, true);
  set local role authenticated;
  t := public.supplier_dispatch_delete(d_x)::text;
  reset role;
  assert t = s_a::text, 'it answers whose dispatch it was';
  assert not exists (select 1 from public.supplier_dispatches where id = d_x), 'VRPRIME deletes a dispatch for good';
  assert not exists (select 1 from public.supplier_dispatch_lines where dispatch_id = d_x)
     and not exists (select 1 from public.supplier_cartons where dispatch_id = d_x)
     and not exists (select 1 from public.supplier_label_requests where dispatch_id = d_x)
     and not exists (select 1 from public.supplier_scan_events where dispatch_id = d_x), 'with its lines, labels, label requests and scans';
  assert not exists (select 1 from public.notifications where title = 'SP old due'), 'a notification that leads to it goes';
  assert (select count(*) from public.notifications where kind = 'supplier_dispatch' and title = 'VRPRIME deleted dispatch ' || n and user_id in (u_raj, u_scan)) = 2,
    'the supplier''s owner and warehouse person are told to stop loading it';
  assert (select count(*) from public.notifications where kind = 'supplier_dispatch' and user_id in (u_oth, u_off, u_adm)) = 0, 'nobody else is';
  -- One that has left can go too, without a word to the supplier.
  set local role authenticated;
  perform public.supplier_dispatch_delete(d_a);
  reset role;
  assert not exists (select 1 from public.supplier_dispatches where id = d_a), 'a dispatch that left can be deleted too';
  assert (select count(*) from public.notifications where kind = 'supplier_dispatch') = 2, 'nothing is said about one that left';
  set local role authenticated;
  blocked := false;
  begin
    perform public.supplier_dispatch_delete(d_x);
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'a deleted dispatch is gone';
  -- The next dispatch is numbered past the deleted one, though it was the newest.
  q := d_x;
  perform set_config('request.jwt.claims', json_build_object('sub', u_raj, 'role', 'authenticated')::text, true);
  d_x := public.supplier_dispatch_create(s_a, current_date + 2, 'after a delete', jsonb_build_array(jsonb_build_object('product_id', p_a, 'cartons', 1)));
  reset role;
  assert d_x <> q and (select number from public.supplier_dispatches where id = d_x) = n + 1, 'a deleted dispatch''s number is not given out again';
  -- Another supplier's numbers are its own: they do not jump past this supplier's deleted ones.
  perform set_config('request.jwt.claims', json_build_object('sub', u_oth, 'role', 'authenticated')::text, true);
  set local role authenticated;
  dp := public.supplier_dispatch_create(s_b, current_date + 2, null, jsonb_build_array(jsonb_build_object('product_id', p_b, 'cartons', 1)));
  reset role;
  assert (select number from public.supplier_dispatches where id = dp) = (select max(number) + 1 from public.supplier_dispatches where supplier_id = s_b and id <> dp),
    'another supplier''s dispatches keep their own numbers';

  -- =====================================================================================
  -- 10. A deactivated supplier login, a deactivated supplier, a signed-out visitor
  -- =====================================================================================
  perform set_config('request.jwt.claims', json_build_object('sub', u_off, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into n from public.supplier_products;
  assert n = 0, 'a deactivated supplier login sees nothing';
  select count(*) into n from public.notifications;
  assert n = 0, 'a deactivated supplier login reads no notifications';
  reset role;

  update public.suppliers set active = false where id = s_a;
  perform set_config('request.jwt.claims', json_build_object('sub', u_raj, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into n from public.supplier_dispatches;
  assert n = 0, 'logins of a deactivated supplier see nothing';
  reset role;
  update public.suppliers set active = true where id = s_a;

  -- Production lines: the supplier's owner sets his own (add, change, put a product on one, remove), never another
  -- supplier's; the warehouse person cannot.
  perform set_config('request.jwt.claims', json_build_object('sub', u_raj, 'role', 'authenticated')::text, true);
  set local role authenticated;
  ln_own := public.supplier_line_save(s_a, null, 'SP owner line', 1500);
  assert (select daily_units from public.supplier_lines where id = ln_own) = 1500, 'the owner adds a line of his own';
  perform public.supplier_line_save(s_a, ln_own, 'SP owner line', 1800);
  assert (select daily_units from public.supplier_lines where id = ln_own) = 1800, 'the owner changes his line';
  perform public.supplier_product_set_line(p_a, ln_own);
  assert (select line_id from public.supplier_products where id = p_a) = ln_own, 'the owner puts his product on his line';
  blocked := false;
  begin
    perform public.supplier_line_save(s_b, null, 'SP not mine', 1000);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'the owner cannot add a line to another supplier';
  blocked := false;
  begin
    perform public.supplier_product_set_line(p_b, null);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'the owner cannot change another supplier''s product line';
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', u_scan, 'role', 'authenticated')::text, true);
  set local role authenticated;
  blocked := false;
  begin
    perform public.supplier_line_save(s_a, ln_own, 'SP owner line', 10);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'the warehouse person cannot change a line';
  blocked := false;
  begin
    perform public.supplier_line_delete(ln_own);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'the warehouse person cannot remove a line';
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', u_oth, 'role', 'authenticated')::text, true);
  set local role authenticated;
  blocked := false;
  begin
    perform public.supplier_line_delete(ln_own);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'another supplier''s owner cannot remove the line';
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', u_raj, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.supplier_line_delete(ln_own);
  assert (select line_id from public.supplier_products where id = p_a) is null, 'removing his line leaves the product without one';
  reset role;

  -- Pricing: the supplier's owner and VRPRIME's owner and admin; nobody else, the warehouse person included.
  perform set_config('request.jwt.claims', json_build_object('sub', u_raj, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.supplier_price_set(s_a, i_bottle, null, 2.5, 18);
  perform public.supplier_price_set(s_a, i_bottle, null, 2.75, 18);
  perform public.supplier_price_set(s_a, null, p_a, 40, 18);
  assert (select price from public.supplier_price_list(s_a) where id = i_bottle) = 2.75, 'a change the same day replaces the day''s price';
  assert (select count(*) from public.supplier_prices where item_id = i_bottle) = 1, 'one price a day';
  assert (select price = 40 and gst_pct = 18 and kind = 'product' from public.supplier_price_list(s_a) where id = p_a), 'a product''s selling price';
  blocked := false;
  begin
    perform public.supplier_price_set(s_a, i_bottle, p_a, 1, 0);
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'one supply or product at a time';
  blocked := false;
  begin
    perform public.supplier_price_set(s_b, i_bottle, null, 1, 0);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'Rajesh cannot price another supplier';
  reset role;
  -- An older price stays, for bills of earlier days.
  update public.supplier_prices set from_day = from_day - 3 where item_id = i_bottle;
  perform set_config('request.jwt.claims', json_build_object('sub', u_adm, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.supplier_price_set(s_a, i_bottle, null, 3, 12);
  assert (select price = 3 and gst_pct = 12 and prev_price = 2.75 from public.supplier_price_list(s_a) where id = i_bottle), 'VRPRIME''s admin sets prices; the one before is kept';
  assert (select count(*) from public.supplier_prices where supplier_id = s_a) = 3, 'VRPRIME''s admin reads the prices';
  reset role;
  foreach u_pick in array array[u_scan, u_oth] loop
    perform set_config('request.jwt.claims', json_build_object('sub', u_pick, 'role', 'authenticated')::text, true);
    set local role authenticated;
    assert (select count(*) from public.supplier_prices) = 0, 'others read no prices';
    blocked := false;
    begin
      perform count(*) from public.supplier_price_list(s_a);
    exception when insufficient_privilege then blocked := true;
    end;
    assert blocked, 'others get no price list';
    blocked := false;
    begin
      perform public.supplier_price_set(s_a, i_bottle, null, 1, 0);
    exception when insufficient_privilege then blocked := true;
    end;
    assert blocked, 'others cannot set a price';
    reset role;
  end loop;

  -- Tax invoices: the same people as pricing. A dispatch that has left, its loaded cartons, the rate of its day.
  insert into public.supplier_dispatches (supplier_id, number, status, due_on, closed_at)
  values (s_a, (select max(number) + 1 from public.supplier_dispatches where supplier_id = s_a), 'closed', current_date, now())
  returning id into d_inv;
  insert into public.supplier_cartons (supplier_id, dispatch_id, product_id, carton_type, units, carton_no, barcode, status, loaded_at) values
    (s_a, d_inv, p_a, 'H', 10, 1, '9900000000000001', 'loaded', now()),
    (s_a, d_inv, p_a, 'H', 10, 2, '9900000000000002', 'loaded', now()),
    (s_a, d_inv, p_a2, 'H', 7, 3, '9900000000000003', 'loaded', now()),
    (s_a, d_inv, p_a2, 'H', 7, 4, '9900000000000004', 'void', null);
  insert into public.supplier_dispatches (supplier_id, number, status, due_on)
  values (s_a, (select max(number) + 1 from public.supplier_dispatches where supplier_id = s_a), 'loading', current_date)
  returning id into d_inv2;
  perform set_config('request.jwt.claims', json_build_object('sub', u_raj, 'role', 'authenticated')::text, true);
  set local role authenticated;
  blocked := false;
  begin
    perform public.supplier_invoice_make(s_a, d_inv, 'CH-1');
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'no bill before the bill details';
  blocked := false;
  begin
    perform public.supplier_bill_details_set(s_a, '{"seller_gstin": "27ABCDE1234F1Z"}');
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'a wrong GSTIN is refused';
  perform public.supplier_bill_details_set(s_a, '{"seller_name": "Rajesh Enterprises", "seller_gstin": "27abcde1234f1z5",
    "buyer_name": "VRPRIME", "buyer_gstin": "27AAACV1234A1Z9", "prefix": "re"}');
  assert (select seller_gstin = '27ABCDE1234F1Z5' and prefix = 'RE' from public.supplier_bill_details where supplier_id = s_a), 'details saved in capitals';
  blocked := false;
  begin
    perform public.supplier_invoice_make(s_a, d_inv, 'CH-1');
  exception when invalid_parameter_value then blocked := sqlerrm like '%SP Second%';
  end;
  assert blocked, 'a product with no selling price stops the bill, by name';
  perform public.supplier_price_set(s_a, null, p_a2, 12.5, 5);
  blocked := false;
  begin
    perform public.supplier_invoice_make(s_a, d_inv, 'CH-1');
  exception when invalid_parameter_value then blocked := sqlerrm like '%HSN%';
  end;
  assert blocked, 'a product with no HSN stops the bill';
  perform public.supplier_product_bill_set(s_a, p_a, '', '3808', null);
  perform public.supplier_product_bill_set(s_a, p_a2, null, '38089', null);
  blocked := false;
  begin
    perform public.supplier_invoice_make(s_a, d_inv, ' ');
  exception when invalid_parameter_value then blocked := sqlerrm like '%challan%';
  end;
  assert blocked, 'a bill needs the challan number';
  blocked := false;
  begin
    perform public.supplier_invoice_make(s_a, d_inv2, 'CH-2');
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'a dispatch still loading is not billed';
  q := public.supplier_invoice_make(s_a, d_inv, 'CH-1');
  assert (select seq = 1 and invoice_no = 'RE/' || fy || '/001' and not interstate and taxable = 887.50 and cgst = 74.19
    and sgst = 74.19 and igst = 0 and total = 1036 and round_off = 0.12 and parties->>'buyer_name' = 'VRPRIME'
    from public.supplier_invoices where id = q), 'the bill: 20 x 40 at 18% and 7 x 12.50 at 5%, CGST and SGST, rounded';
  assert (select count(*) = 2 and sum(qty) = 27 and sum(cartons) = 3 from public.supplier_invoice_lines where invoice_id = q), 'loaded cartons only, a line a product';
  blocked := false;
  begin
    perform public.supplier_invoice_make(s_a, d_inv, 'CH-1');
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'one live bill a dispatch';
  perform public.supplier_invoice_cancel(s_a, q);
  assert not exists (select 1 from public.supplier_invoices where id = q) and not exists (select 1 from public.supplier_invoice_lines where invoice_id = q),
    'a cancelled bill is deleted for good, with its lines';
  blocked := false;
  begin
    perform public.supplier_invoice_cancel(s_a, q);
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'only once';
  reset role;
  -- The dispatch left 5 days ago, and the first product had an older price then.
  update public.supplier_dispatches set closed_at = now() - interval '5 days' where id = d_inv;
  insert into public.supplier_prices (supplier_id, product_id, price, gst_pct, from_day) values (s_a, p_a, 30, 18, current_date - 10);
  perform set_config('request.jwt.claims', json_build_object('sub', u_adm, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.supplier_bill_details_set(s_a, '{"seller_name": "Rajesh Enterprises", "seller_gstin": "27ABCDE1234F1Z5",
    "buyer_name": "VRPRIME", "buyer_gstin": "29AAACV1234A1Z9", "prefix": "RE"}');
  q := public.supplier_invoice_make(s_a, d_inv, 'CH-1');
  assert (select seq = 1 and interstate and cgst = 0 and sgst = 0 and igst = 112.38 and taxable = 687.50 from public.supplier_invoices where id = q),
    'VRPRIME''s admin bills; the cancelled bill''s number again; IGST across states; the rate of the day it left';
  assert (select rate from public.supplier_invoice_lines where invoice_id = q and product_id = p_a) = 30, 'the older price for an older dispatch';
  assert (select rate from public.supplier_invoice_lines where invoice_id = q and product_id = p_a2) = 12.5, 'priced later: its first price';
  assert (select count(*) from public.supplier_invoices where supplier_id = s_a) = 1, 'a cancelled bill is not kept';
  assert (select challan_no = 'CH-1' from public.supplier_invoices where id = q), 'the challan number on the bill';

  -- Bill names: products billed as one line under one title, HSN and GST.
  blocked := false;
  begin
    perform public.supplier_bill_group_save(s_a, null, 'Neem', '12', 5, array[p_a]);
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'a bill name needs a right HSN';
  g_bill := public.supplier_bill_group_save(s_a, null, ' Neem Oil  Pest Repellent Spray (250Ml) ', '15159020', 5, array[p_a, p_a2]);
  blocked := false;
  begin
    perform public.supplier_bill_group_save(s_a, null, 'neem oil pest repellent spray (250ml)', '15159020', 5, array[p_a]);
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'one bill name once';
  perform public.supplier_invoice_cancel(s_a, q, 'bill names');
  q := public.supplier_invoice_make(s_a, d_inv, 'CH-7');
  assert (select count(*) = 2 and bool_and(product = 'Neem Oil Pest Repellent Spray (250Ml)' and hsn = '15159020' and gst_pct = 5)
    from public.supplier_invoice_lines where invoice_id = q), 'under a bill name: its title, HSN and GST; two rates keep two lines';
  reset role;
  update public.supplier_prices set price = 30 where product_id = p_a2;
  perform set_config('request.jwt.claims', json_build_object('sub', u_adm, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.supplier_invoice_cancel(s_a, q, 'one rate');
  q := public.supplier_invoice_make(s_a, d_inv, 'CH-7');
  assert (select count(*) from public.supplier_invoice_lines where invoice_id = q) = 1, 'one rate: one line';
  assert (select qty = 27 and cartons = 3 and product_id is null and jsonb_array_length(parts) = 2 and amount = 810 and tax = 40.50
    from public.supplier_invoice_lines where invoice_id = q), 'the products added up, each kept in parts';
  assert (select challan_no = 'CH-7' and taxable = 810 and igst = 40.50 and total = 851 from public.supplier_invoices where id = q), 'the bill at 5%';
  perform public.supplier_bill_group_save(s_a, g_bill, 'Neem Oil Pest Repellent Spray (250Ml)', '15159020', 5, array[p_a2]);
  assert (select group_id is null from public.supplier_product_bill where product_id = p_a), 'taken out of a bill name';
  perform public.supplier_product_bill_set(s_a, p_a, 'Own Title', '3808', 12);
  perform public.supplier_invoice_cancel(s_a, q, 'own title');
  q := public.supplier_invoice_make(s_a, d_inv, 'CH-7');
  assert (select count(*) = 2 and count(*) filter (where product = 'Own Title' and gst_pct = 12 and hsn = '3808') = 1
    and count(*) filter (where product like 'Neem Oil%' and gst_pct = 5) = 1 from public.supplier_invoice_lines where invoice_id = q),
    'a product''s own bill title and GST';
  perform public.supplier_bill_group_delete(s_a, g_bill);
  assert (select group_id is null and hsn = '38089' from public.supplier_product_bill where product_id = p_a2), 'a deleted bill name: its products keep their own';

  -- The B series: a dispatch with challan number 3 is B-03, and so are its challan and its bill.
  perform public.supplier_invoice_cancel(s_a, q, 'series');
  reset role;
  update public.supplier_dispatches set challan_no = 3 where id = d_inv;
  assert private.series_code(3) = 'B-03' and private.series_code(100) = 'B-100', 'series codes';
  perform set_config('request.jwt.claims', json_build_object('sub', u_adm, 'role', 'authenticated')::text, true);
  set local role authenticated;
  q := public.supplier_invoice_make(s_a, d_inv, null);
  assert (select invoice_no = 'B-03' and challan_no = 'B-03' from public.supplier_invoices where id = q), 'in the series: bill and challan are the dispatch''s code, nothing typed';
  perform public.supplier_invoice_cancel(s_a, q, 'again');
  q := public.supplier_invoice_make(s_a, d_inv, 'ignored');
  assert (select invoice_no = 'B-03' and challan_no = 'B-03' from public.supplier_invoices where id = q), 'made again after a cancelled one: the same number';

  -- Payments: VRPRIME's admins only.
  blocked := false;
  begin
    perform public.vrprime_payment_add(s_a, current_date, 0, 'bank', null, null);
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'a payment of 0 is refused';
  blocked := false;
  begin
    perform public.vrprime_payment_add(s_a, current_date + 1, 100, 'bank', null, null);
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'a payment cannot be dated ahead';
  blocked := false;
  begin
    perform public.vrprime_payment_add(s_a, current_date, 100, 'card', null, null);
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'a payment needs a known way of paying';
  q := public.vrprime_payment_add(s_a, current_date - 1, 50000.456, 'upi', '  UTR123  ', '');
  assert (select amount = 50000.46 and mode = 'upi' and reference = 'UTR123' and note is null and source = 'manual' and created_by = u_adm
    from public.vrprime_supplier_payments where id = q), 'a payment typed in, to the paisa';
  reset role;
  insert into public.vrprime_supplier_payments (supplier_id, paid_on, amount, source, bank_ref) values (s_a, current_date, 25000, 'bank', 'BANK-1');
  blocked := false;
  begin
    insert into public.vrprime_supplier_payments (supplier_id, paid_on, amount, source, bank_ref) values (s_a, current_date, 25000, 'bank', 'BANK-1');
  exception when unique_violation then blocked := true;
  end;
  assert blocked, 'a bank payment is counted once';
  blocked := false;
  begin
    insert into public.vrprime_supplier_payments (supplier_id, paid_on, amount, source) values (s_a, current_date, 1, 'bank');
  exception when check_violation then blocked := true;
  end;
  assert blocked, 'a bank payment carries the bank''s id';
  perform set_config('request.jwt.claims', json_build_object('sub', u_adm, 'role', 'authenticated')::text, true);
  set local role authenticated;
  assert (select count(*) from public.vrprime_supplier_payments where supplier_id = s_a) = 2, 'VRPRIME''s admin reads the payments';
  blocked := false;
  begin
    perform public.vrprime_payment_delete(s_a, (select id from public.vrprime_supplier_payments where bank_ref = 'BANK-1'));
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'a payment from the bank cannot be taken out';
  perform public.vrprime_payment_delete(s_a, q);
  assert (select count(*) from public.vrprime_supplier_payments where supplier_id = s_a) = 1, 'a typed payment can be taken out';
  q := public.vrprime_payment_add(s_a, current_date, 100, 'cash', null, 'kept');
  assert (select sum(pieces) = 27 and sum(cartons) = 3 from public.vrprime_accounts_dispatched(s_a) where dispatch_id = d_inv), 'the accounts page sees what each dispatch carried';
  reset role;
  foreach u_pick in array array[u_scan, u_oth] loop
    perform set_config('request.jwt.claims', json_build_object('sub', u_pick, 'role', 'authenticated')::text, true);
    set local role authenticated;
    assert (select count(*) from public.supplier_invoices) = 0 and (select count(*) from public.supplier_invoice_lines) = 0
      and (select count(*) from public.supplier_bill_details) = 0, 'others read no bills';
    blocked := false;
    begin
      perform public.supplier_invoice_make(s_a, d_inv, 'CH-1');
    exception when insufficient_privilege then blocked := true;
    end;
    assert blocked, 'others cannot make a bill';
    blocked := false;
    begin
      perform public.supplier_bill_details_set(s_a, '{}');
    exception when insufficient_privilege then blocked := true;
    end;
    assert blocked, 'others cannot change the bill details';
    assert (select count(*) from public.supplier_bill_groups) = 0 and (select count(*) from public.supplier_product_bill) = 0, 'others read no bill names';
    blocked := false;
    begin
      perform public.supplier_bill_group_save(s_a, null, 'X', '3808', 5, array[p_a]);
    exception when insufficient_privilege then blocked := true;
    end;
    assert blocked, 'others cannot make a bill name';
    reset role;
  end loop;
  -- Payments are for VRPRIME's admins: not the supplier's owner, warehouse person or anyone else.
  foreach u_pick in array array[u_raj, u_scan, u_oth] loop
    perform set_config('request.jwt.claims', json_build_object('sub', u_pick, 'role', 'authenticated')::text, true);
    set local role authenticated;
    assert (select count(*) from public.vrprime_supplier_payments) = 0, 'only VRPRIME''s admins read payments';
    blocked := false;
    begin
      perform public.vrprime_payment_add(s_a, current_date, 100, 'bank', null, null);
    exception when insufficient_privilege then blocked := true;
    end;
    assert blocked, 'only VRPRIME''s admins add payments';
    blocked := false;
    begin
      perform public.vrprime_payment_delete(s_a, q);
    exception when insufficient_privilege then blocked := true;
    end;
    assert blocked, 'only VRPRIME''s admins take payments out';
    blocked := false;
    begin
      perform public.vrprime_accounts_dispatched(s_a);
    exception when insufficient_privilege then blocked := true;
    end;
    assert blocked, 'only VRPRIME''s admins read the accounts';
    reset role;
  end loop;

  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  set local role anon;
  blocked := false;
  begin
    select count(*) into n from public.supplier_products;
    blocked := n = 0;
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'a signed-out visitor reads nothing';
  reset role;
end $$;

select 'All supplier portal checks passed' as result;

rollback;
