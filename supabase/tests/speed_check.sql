-- The faster read rules show each person exactly what the old rules did, and the carton counts add up to the cartons.
-- Reads the real rows, writes nothing that stays (rolled back). Any difference raises an error.

begin;

do $$
declare
  p record;
  r record;
  old_n bigint;
  new_n bigint;
  rows_n bigint;
  counted bigint;
  rule text;
  people int := 0;
  ids uuid[];
  t0 timestamptz;
  ms numeric;
begin
  select array_agg(id) into ids from public.supplier_dispatches;
  for p in select id, role, active, supplier_id from public.profiles loop
    people := people + 1;
    for r in
      select unnest(array['supplier_barcode_scans', 'supplier_boxes', 'supplier_cartons', 'supplier_dispatches', 'supplier_item_moves',
        'supplier_items', 'supplier_label_requests', 'supplier_lines', 'supplier_produce_requests', 'supplier_production', 'supplier_products',
        'supplier_recipes', 'supplier_scan_events', 'supplier_send_plans', 'supplier_stock_counts', 'supplier_thresholds']) as t, 'can_see_supplier' as old_rule
      union all
      select unnest(array['supplier_bill_details', 'supplier_bill_groups', 'supplier_invoices', 'supplier_prices', 'supplier_product_bill']), 'can_price'
      union all
      select unnest(array['supplier_costs', 'supplier_payments', 'supplier_purchases', 'supplier_vendors']), 'is_money_owner'
    loop
      -- What the old rule gives this person: worked out once per supplier, over every row (as the table's owner).
      perform set_config('request.jwt.claims', json_build_object('sub', p.id, 'role', 'authenticated')::text, true);
      execute format('select count(*) from public.%I x join (select s.id from public.suppliers s where private.%I(s.id)) ok on ok.id = x.supplier_id', r.t, r.old_rule) into old_n;
      set local role authenticated;
      execute format('select count(*) from public.%I', r.t) into new_n;
      reset role;
      assert old_n = new_n, format('%s, %s: the old rule shows %s rows, the new one %s', p.role, r.t, old_n, new_n);
    end loop;
    -- Lines follow their dispatch, plan and bill.
    execute 'select count(*) from public.supplier_dispatch_lines l join public.supplier_dispatches d on d.id = l.dispatch_id where d.supplier_id in (select s.id from public.suppliers s where private.can_see_supplier(s.id))' into old_n;
    set local role authenticated;
    select count(*) into new_n from public.supplier_dispatch_lines;
    reset role;
    assert old_n = new_n, format('%s: dispatch lines %s, now %s', p.role, old_n, new_n);
    select count(*) into old_n from public.supplier_send_plan_lines l join public.supplier_send_plans d on d.id = l.plan_id where d.supplier_id in (select s.id from public.suppliers s where private.can_see_supplier(s.id));
    set local role authenticated;
    select count(*) into new_n from public.supplier_send_plan_lines;
    reset role;
    assert old_n = new_n, format('%s: send plan lines %s, now %s', p.role, old_n, new_n);
    select count(*) into old_n from public.supplier_invoice_lines l join public.supplier_invoices d on d.id = l.invoice_id where d.supplier_id in (select s.id from public.suppliers s where private.can_price(s.id));
    set local role authenticated;
    select count(*) into new_n from public.supplier_invoice_lines;
    -- The counts are of the cartons this person may see, all of them.
    select count(*) into rows_n from public.supplier_cartons;
    t0 := clock_timestamp();
    select coalesce(sum((k ->> 'n')::bigint), 0) into counted from jsonb_array_elements(public.supplier_carton_counts(ids)) k;
    ms := extract(epoch from clock_timestamp() - t0) * 1000;
    reset role;
    assert old_n = new_n, format('%s: bill lines %s, now %s', p.role, old_n, new_n);
    assert rows_n = counted, format('%s: %s cartons, %s counted', p.role, rows_n, counted);
    perform set_config('speed.said', concat_ws('; ', nullif(current_setting('speed.said', true), ''), format('%s: %s cartons in %s ms', p.role, counted, round(ms, 1))), true);
  end loop;
  assert people > 0, 'no people to check with';
end $$;

select 'Same rows for everyone. ' || current_setting('speed.said', true) as result;

rollback;
