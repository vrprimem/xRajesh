-- Faster reads. Nobody sees anything more or less than before.
--
-- 1. The "may this person see this supplier's rows" rule was worked out again for every row read (several lookups each:
--    0.9 seconds for 2,243 cartons, and growing with every dispatch). It is now worked out once per query and compared
--    with each row. The same people, the same rows: VRPRIME's own people see every supplier, a supplier login its own.
-- 2. A dispatch list needs counts, not every carton: supplier_carton_counts sends one row per kind of carton.

do $$
declare
  t text;
begin
  foreach t in array array[
    'supplier_barcode_scans', 'supplier_boxes', 'supplier_cartons', 'supplier_dispatches', 'supplier_item_moves', 'supplier_items',
    'supplier_label_requests', 'supplier_lines', 'supplier_produce_requests', 'supplier_production', 'supplier_products',
    'supplier_recipes', 'supplier_scan_events', 'supplier_send_plans', 'supplier_stock_counts', 'supplier_thresholds'
  ] loop
    execute format('alter policy %I on public.%I using ((select private.is_staff()) or supplier_id = (select private.my_supplier()))', t || '_select', t);
  end loop;

  -- VRPRIME's own people and the supplier's owner (prices and bills).
  foreach t in array array['supplier_bill_details', 'supplier_bill_groups', 'supplier_invoices', 'supplier_prices', 'supplier_product_bill'] loop
    execute format('alter policy %I on public.%I using ((select private.is_staff()) or ((select private.supplier_role()) = ''supplier_owner'' and supplier_id = (select private.my_supplier())))', t || '_select', t);
  end loop;

  -- The supplier's owner alone (its own purchases and payments).
  foreach t in array array['supplier_costs', 'supplier_payments', 'supplier_purchases', 'supplier_vendors'] loop
    execute format('alter policy %I on public.%I using ((select private.supplier_role()) = ''supplier_owner'' and supplier_id = (select private.my_supplier()))', t || '_select', t);
  end loop;
end $$;

-- Lines follow the dispatch, plan or bill they are on (whose own rule above decides).
alter policy supplier_dispatch_lines_select on public.supplier_dispatch_lines
  using (exists (select 1 from public.supplier_dispatches d where d.id = dispatch_id
                 and ((select private.is_staff()) or d.supplier_id = (select private.my_supplier()))));
alter policy supplier_send_plan_lines_select on public.supplier_send_plan_lines
  using (exists (select 1 from public.supplier_send_plans p where p.id = plan_id
                 and ((select private.is_staff()) or p.supplier_id = (select private.my_supplier()))));
alter policy supplier_invoice_lines_select on public.supplier_invoice_lines
  using (exists (select 1 from public.supplier_invoices i where i.id = invoice_id
                 and ((select private.is_staff()) or ((select private.supplier_role()) = 'supplier_owner' and i.supplier_id = (select private.my_supplier())))));

/**
 * The cartons of these dispatches, counted by kind (`n` of each): what the dispatch lists, the home page and the bills
 * add up. One JSON list, so the API's 1,000-row limit cannot cut it short. Read as the person asking: the cartons'
 * own read rule decides.
 */
create function public.supplier_carton_counts(p_dispatches uuid[]) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(g)), '[]'::jsonb) from (
    select dispatch_id, product_id, carton_type, status, units, void_reason, inbound_status, weight_per_carton,
      max(inbound_at) as inbound_at, count(*)::int as n
    from public.supplier_cartons
    where dispatch_id = any (p_dispatches)
    group by dispatch_id, product_id, carton_type, status, units, void_reason, inbound_status, weight_per_carton
    order by dispatch_id, product_id, status, units
  ) g
$$;
revoke all on function public.supplier_carton_counts(uuid[]) from public, anon;
grant execute on function public.supplier_carton_counts(uuid[]) to authenticated, service_role;
