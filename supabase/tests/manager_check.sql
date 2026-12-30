-- The supplier's manager login: everything the owner does except prices and bills. Rolls back.
begin;
do $$
declare
  u_own uuid := gen_random_uuid(); u_man uuid := gen_random_uuid(); u_scan uuid := gen_random_uuid(); u_oth uuid := gen_random_uuid();
  w uuid; s uuid; s2 uuid; p uuid; it uuid; n int; blocked boolean; q text;
begin
  -- On an empty copy the first login becomes VRPRIME's owner.
  insert into auth.users (id, instance_id, aud, role, email) values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'mc-first@example.test');
  insert into auth.users (id, instance_id, aud, role, email)
  select u, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', u || '@example.test' from unnest(array[u_own, u_man, u_scan, u_oth]) u;
  insert into public.warehouses (name, vrprime_id) values ('MC WH', 'mc-1') returning id into w;
  insert into public.suppliers (name, warehouse_id) values ('MC A', w) returning id into s;
  insert into public.suppliers (name, warehouse_id) values ('MC B', w) returning id into s2;
  insert into public.profiles (id, name, role, supplier_id, must_change_password) values
    (u_own, 'MC Owner', 'supplier_owner', s, false), (u_man, 'MC Manager', 'supplier_manager', s, false),
    (u_scan, 'MC Scanner', 'supplier_scanner', s, false), (u_oth, 'MC Other', 'supplier_owner', s2, false)
  on conflict (id) do update set name = excluded.name, role = excluded.role, supplier_id = excluded.supplier_id, must_change_password = false;
  insert into public.supplier_products (supplier_id, name, units_per_carton) values (s, 'MC Spray', 24) returning id into p;

  perform set_config('request.jwt.claims', json_build_object('sub', u_own, 'role', 'authenticated')::text, true);
  set local role authenticated;
  perform public.supplier_price_set(s, null, p, 10, 18);
  perform public.supplier_bill_details_set(s, '{}'::jsonb);

  -- The manager: the owner's work, yes.
  perform set_config('request.jwt.claims', json_build_object('sub', u_man, 'role', 'authenticated')::text, true);
  select count(*) into n from public.supplier_products; assert n = 1, 'he sees the products';
  it := public.supplier_item_save(s, '{"name":"MC Bottle","kind":"bottle"}'::jsonb);
  assert public.supplier_item_receive(it, 100) = 100, 'he enters goods in';
  perform public.supplier_recipe_save(p, jsonb_build_array(jsonb_build_object('item_id', it, 'qty', 1, 'per', 'unit')));
  perform public.supplier_day_book(s, current_date, current_date);
  perform public.master_sku_search('spray');
  -- Prices, bills and money, no.
  foreach q in array array['supplier_prices', 'supplier_bill_details', 'supplier_bill_groups', 'supplier_product_bill', 'supplier_invoices',
                           'supplier_invoice_lines', 'supplier_costs', 'supplier_payments', 'supplier_purchases', 'supplier_vendors'] loop
    execute format('select count(*) from public.%I', q) into n;
    assert n = 0, 'he reads nothing of ' || q;
  end loop;
  foreach q in array array[
    format('select * from public.supplier_price_list(%L)', s),
    format('select public.supplier_price_set(%L, null, %L, 5, 18)', s, p),
    format('select public.supplier_bill_details_set(%L, ''{}''::jsonb)', s),
    format('select public.supplier_product_bill_set(%L, %L, ''x'', ''3402'', 18)', s, p),
    format('select public.supplier_invoice_make(%L, %L, ''1'')', s, gen_random_uuid()),
    format('select public.supplier_invoice_cancel(%L, %L, ''x'')', s, gen_random_uuid()),
    format('select public.supplier_purchase_save(%L, ''{}''::jsonb)', s),
    format('select public.supplier_item_save(%L, ''{"name":"x"}''::jsonb)', s2)
  ] loop
    blocked := false;
    begin execute q; exception when insufficient_privilege then blocked := true; end;
    assert blocked, 'refused to him: ' || q;
  end loop;
  -- The warehouse person has not gained anything.
  perform set_config('request.jwt.claims', json_build_object('sub', u_scan, 'role', 'authenticated')::text, true);
  blocked := false;
  begin perform public.supplier_item_save(s, '{"name":"x"}'::jsonb); exception when insufficient_privilege then blocked := true; end;
  assert blocked, 'the warehouse person still cannot add supplies';
  reset role;

  -- Notices to the owner reach him once; another supplier's and the scanner's do not.
  insert into public.notifications (user_id, kind, title) values (u_own, 'test', 'to the owner'), (u_scan, 'test', 'to the scanner'), (u_oth, 'test', 'to another');
  select count(*) into n from public.notifications where user_id = u_man; assert n = 1, 'the owner''s notice reaches him once';
  select count(*) into n from public.notifications where user_id in (u_scan, u_oth); assert n = 2, 'and nobody else gets a copy';
  -- Switched off: he is nobody.
  update public.profiles set active = false where id = u_man;
  perform set_config('request.jwt.claims', json_build_object('sub', u_man, 'role', 'authenticated')::text, true);
  assert private.supplier_role() is null and private.my_supplier() is null, 'switched off, he sees nothing';
end $$;
select 'All manager checks passed' as result;
rollback;
