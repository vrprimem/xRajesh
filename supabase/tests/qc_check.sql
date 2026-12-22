-- QC check (20261222100000_qc.sql): what a product weighs, the light a weight gives, picked cartons, approving and
-- rejecting, undo, finishing, and that a supplier login sees and does none of it.
--
-- Runs in one transaction that is rolled back, so it is safe on production and leaves nothing behind.
-- Any failed check raises an error.

begin;

do $$
declare
  u_adm uuid := gen_random_uuid();
  u_raj uuid := gen_random_uuid();
  w uuid;
  s uuid;
  p uuid;
  p2 uuid;
  d uuid;
  d2 uuid;
  d3 uuid;
  r jsonb;
  k public.supplier_qc_checks;
  plain uuid[];
  chosen uuid[];
  code text;
  n int;
  blocked boolean;
  cid uuid;
begin
  insert into public.warehouses (name, vrprime_id) values ('QC Check', 'qcchk-1') returning id into w;
  insert into auth.users (id, instance_id, aud, role, email) values
    (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'qc-first@example.test');
  insert into auth.users (id, instance_id, aud, role, email) values
    (u_adm, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'qc-adm@example.test'),
    (u_raj, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'qc-raj@example.test');
  insert into public.suppliers (name, warehouse_id) values ('QC Supplier', w) returning id into s;
  insert into public.profiles (id, name, role, active, supplier_id) values
    (u_adm, 'QC Admin', 'admin', true, null), (u_raj, 'QC Rajesh', 'supplier_owner', true, s)
  on conflict (id) do update set name = excluded.name, role = excluded.role, active = excluded.active, supplier_id = excluded.supplier_id;
  insert into public.supplier_products (supplier_id, name, units_per_carton) values (s, 'QC Rat 100ml', 100) returning id into p;
  insert into public.supplier_products (supplier_id, name, units_per_carton) values (s, 'QC Not weighed', 10) returning id into p2;
  insert into public.supplier_dispatches (supplier_id, number, status, due_on) values (s, 1, 'closed', current_date) returning id into d;
  insert into public.supplier_dispatches (supplier_id, number, status, due_on) values (s, 2, 'closed', current_date) returning id into d2;
  insert into public.supplier_dispatches (supplier_id, number, status, due_on) values (s, 3, 'loading', current_date) returning id into d3;
  -- 30 loaded cartons of 100 on the first; one label never loaded, one void, one of the product nobody weighed.
  insert into public.supplier_cartons (supplier_id, dispatch_id, product_id, carton_type, units, carton_no, barcode, status)
  select s, d, p, 'H', 100, g, '19990000000000' || lpad(g::text, 2, '0'), 'loaded' from generate_series(1, 30) g;
  insert into public.supplier_cartons (supplier_id, dispatch_id, product_id, carton_type, units, carton_no, barcode, status) values
    (s, d, p, 'H', 100, 31, '1999000000000031', 'issued'), (s, d, p, 'H', 100, 32, '1999000000000032', 'void'),
    (s, d, p2, 'H', 10, 33, '1999000000000033', 'loaded'),
    (s, d2, p, 'H', 100, 1, '1999000000000041', 'loaded'), (s, d3, p, 'H', 100, 1, '1999000000000051', 'loaded');

  -- ---- The supplier: nothing at all ---------------------------------------------------------------
  perform set_config('request.jwt.claims', json_build_object('sub', u_raj, 'role', 'authenticated')::text, true);
  set local role authenticated;
  blocked := false;
  begin
    perform public.supplier_qc_weight_set(p, 20, 2, 0.5, 1);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'the supplier does not set the weights he is checked by';
  blocked := false;
  begin
    perform public.supplier_qc_weigh(d, '1999000000000001', 10.5);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'the supplier does not weigh';
  reset role;

  -- ---- What a product weighs ----------------------------------------------------------------------
  perform set_config('request.jwt.claims', json_build_object('sub', u_adm, 'role', 'authenticated')::text, true);
  set local role authenticated;
  r := public.supplier_qc_weigh(d, '1999000000000001', 10.5);
  assert r ->> 'reason' = 'no_weights' and (r ->> 'product_id')::uuid = p, 'a product must be weighed first';
  assert not exists (select 1 from public.supplier_qc_dispatches where dispatch_id = d), 'a refused carton does not begin the check';
  blocked := false;
  begin
    perform public.supplier_qc_weight_set(p, 0, 2, 0.5, 1);
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'pieces weighed together: at least 1';
  -- 20 pieces 2 kg (100 g each), empty carton 0.5 kg: a carton of 100 should weigh 10.5 kg.
  perform public.supplier_qc_weight_set(p, 20, 2, 0.5, 1);

  -- ---- Labels that are not this dispatch's cartons ------------------------------------------------
  assert public.supplier_qc_weigh(d, '1999000000000099', 10.5) ->> 'reason' = 'unknown', 'an unknown label';
  r := public.supplier_qc_weigh(d, '1999000000000041', 10.5);
  assert r ->> 'reason' = 'other_dispatch' and (r ->> 'number')::int = 2, 'a carton of another dispatch, and which';
  assert public.supplier_qc_weigh(d, '1999000000000031', 10.5) ->> 'reason' = 'not_loaded', 'a label never loaded';
  assert public.supplier_qc_weigh(d, '1999000000000032', 10.5) ->> 'reason' = 'void', 'a void label';
  assert public.supplier_qc_weigh(d, '1999000000000033', 10.5) ->> 'reason' = 'no_weights', 'each product needs its own weights';
  blocked := false;
  begin
    perform public.supplier_qc_weigh(d3, '1999000000000051', 10.5);
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'a dispatch still loading is not checked';

  assert public.supplier_qc_weigh(d, '1999000000000041', null) ->> 'reason' = 'other_dispatch', 'a label can be asked about with no weight';
  blocked := false;
  begin
    perform public.supplier_qc_weigh(d, '1999000000000001', null);
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked and not exists (select 1 from public.supplier_qc_checks where dispatch_id = d), 'no weight: nothing is saved';

  -- ---- The first carton picks the ones to open ----------------------------------------------------
  r := public.supplier_qc_weigh(d, ' 1999000000000001 ', 10.5);
  assert (r ->> 'ok')::boolean and r ->> 'light' = 'green' and (r ->> 'by_weight')::int = 100, 'the right weight: green, 100 pieces';
  blocked := false;
  begin
    perform 1 from private.supplier_qc_picks;
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'nobody can look up which cartons are picked';
  reset role;
  -- 31 loaded cartons (one of the other product): 4 of them.
  select count(*) into n from private.supplier_qc_picks where dispatch_id = d;
  assert n = 4, '1 in 10, rounded up: ' || n;
  select array_agg(c.id order by c.carton_no) into plain from public.supplier_cartons c
  where c.dispatch_id = d and c.product_id = p and c.status = 'loaded' and c.carton_no > 1 and c.id not in (select carton_id from private.supplier_qc_picks);
  -- Known ones to test with: carton 1 plain, carton 2 of the plain list made a picked one.
  delete from private.supplier_qc_picks where carton_id = (select id from public.supplier_cartons where barcode = '1999000000000001');
  chosen := array[plain[1]];
  insert into private.supplier_qc_picks (carton_id, dispatch_id) values (plain[1], d);
  update public.supplier_qc_checks set picked = false where dispatch_id = d;
  set local role authenticated;

  -- ---- The light ----------------------------------------------------------------------------------
  select barcode into code from public.supplier_cartons where id = plain[2];
  r := public.supplier_qc_weigh(d, code, 10.4);
  assert r ->> 'light' = 'yellow' and (r ->> 'by_weight')::int = 99, 'one piece light in a carton of 100: count it';
  r := public.supplier_qc_weigh(d, code, 10.3);
  assert r ->> 'light' = 'red' and (r ->> 'by_weight')::int = 98, 'two pieces light: red';
  r := public.supplier_qc_weigh(d, code, 10.8);
  assert r ->> 'light' = 'red' and (r ->> 'by_weight')::int = 103, 'too heavy is red too';
  r := public.supplier_qc_weigh(d, code, 0.2);
  assert (r ->> 'by_weight')::int = 0, 'never below no pieces';
  select * into k from public.supplier_qc_checks where carton_id = plain[2];
  assert k.weighed = 4, 'how often it was weighed is kept';
  r := public.supplier_qc_weigh(d, code, 10.3);
  -- New weights change no carton already weighed.
  perform public.supplier_qc_weight_set(p, 20, 4, 0.5, 1);
  assert (select piece_kg from public.supplier_qc_checks where carton_id = plain[2]) = 0.1, 'a check keeps the weights it was judged by';
  perform public.supplier_qc_weight_set(p, 20, 2, 0.5, 1);

  -- ---- Approving and rejecting --------------------------------------------------------------------
  cid := (select id from public.supplier_cartons where barcode = '1999000000000001');
  perform public.supplier_qc_decide(cid, true);
  select * into k from public.supplier_qc_checks where carton_id = cid;
  assert k.verdict = 'approved' and k.decided_by = u_adm and k.counted is null, 'green and not picked: approved without a count';
  assert public.supplier_qc_weigh(d, '1999000000000001', 9) ->> 'reason' = 'done', 'a decided carton is not weighed again';
  blocked := false;
  begin
    perform public.supplier_qc_decide(plain[2], true);
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'a red carton needs a count';
  perform public.supplier_qc_decide(plain[2], true, 98, array['leaking'], ' two short ', s::text || '/qc/00000000-0000-4000-8000-000000000001.jpg');
  select * into k from public.supplier_qc_checks where carton_id = plain[2];
  assert k.counted = 98 and k.problems = array['leaking'] and k.note = 'two short', 'approved with the real count and what was found';

  select barcode into code from public.supplier_cartons where id = chosen[1];
  r := public.supplier_qc_weigh(d, code, 10.5);
  assert r ->> 'light' = 'green' and (r ->> 'picked')::boolean, 'a picked carton says so once weighed';
  blocked := false;
  begin
    perform public.supplier_qc_decide(chosen[1], true);
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'a picked carton is counted even when green';
  blocked := false;
  begin
    perform public.supplier_qc_decide(chosen[1], false, 100);
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'a rejection says why';
  blocked := false;
  begin
    perform public.supplier_qc_decide(chosen[1], false, 100, array['bad word']);
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'only the known problems';
  blocked := false;
  begin
    perform public.supplier_qc_decide(chosen[1], false, 100, array['broken'], null, 'other/qc/x.jpg');
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'only a photo of this supplier''s QC';
  blocked := false;
  begin
    perform public.supplier_qc_finish(d, true);
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'not finished while a carton is undecided';
  perform public.supplier_qc_decide(chosen[1], false, 100, array['broken']);
  assert (select verdict from public.supplier_qc_checks where carton_id = chosen[1]) = 'rejected', 'rejected';

  -- ---- Undo and finishing -------------------------------------------------------------------------
  perform public.supplier_qc_undo(cid);
  assert (select verdict from public.supplier_qc_checks where carton_id = cid) = 'open', 'undo opens it again';
  perform public.supplier_qc_decide(cid, true);
  perform public.supplier_qc_finish(d, true);
  assert (select finished_by from public.supplier_qc_dispatches where dispatch_id = d) = u_adm, 'finished, and by whom';
  blocked := false;
  begin
    perform public.supplier_qc_undo(cid);
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'nothing changes once finished';
  blocked := false;
  begin
    perform public.supplier_qc_weigh(d, '1999000000000002', 10.5);
  exception when invalid_parameter_value then blocked := true;
  end;
  assert blocked, 'nothing is weighed once finished';
  perform public.supplier_qc_finish(d, false);
  perform public.supplier_qc_undo(cid);
  assert (select status from public.supplier_dispatches where id = d) = 'closed', 'the dispatch itself is not changed';

  -- A dispatch of one carton: that one is opened.
  assert (public.supplier_qc_weigh(d2, '1999000000000041', 10.5) ->> 'picked')::boolean, 'a small dispatch: every carton up to 2 is opened';
  reset role;

  -- ---- The supplier sees none of it; a visitor does nothing ----------------------------------------
  perform set_config('request.jwt.claims', json_build_object('sub', u_raj, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select (select count(*) from public.supplier_qc_weights) + (select count(*) from public.supplier_qc_checks) + (select count(*) from public.supplier_qc_dispatches) into n;
  assert n = 0, 'the supplier reads no QC';
  foreach code in array array['decide', 'undo', 'finish'] loop
    blocked := false;
    begin
      if code = 'decide' then perform public.supplier_qc_decide(cid, true);
      elsif code = 'undo' then perform public.supplier_qc_undo(chosen[1]);
      else perform public.supplier_qc_finish(d, true); end if;
    exception when insufficient_privilege then blocked := true;
    end;
    assert blocked, 'the supplier cannot ' || code;
  end loop;
  reset role;
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  set local role anon;
  blocked := false;
  begin
    perform public.supplier_qc_weigh(d, '1999000000000002', 10.5);
  exception when insufficient_privilege then blocked := true;
  end;
  assert blocked, 'a signed-out visitor cannot weigh';
  reset role;

  -- Deleting a dispatch takes its QC with it.
  delete from public.supplier_cartons where dispatch_id = d;
  assert not exists (select 1 from public.supplier_qc_checks where dispatch_id = d), 'a check goes with its carton';
end $$;

select 'All QC checks passed' as result;

rollback;
