-- Cartons sent without a label (dispatch 24, B-06, the user, 2026-12-31) are kept with a placeholder number that starts
-- with 9; the inventory software's own serials start with 1. The arrival check asks the inventory software about the
-- cartons on their way: it must never ask about a placeholder. Everything else is as in 20261123103000.

create or replace function public.supplier_receive_plan() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('warehouse_vid', x.vid, 'sku', x.code, 'serials', x.serials)), '[]'::jsonb)
  from (
    select w.vrprime_id as vid, m.code, jsonb_agg(c.barcode) as serials
    from public.supplier_cartons c
    join public.supplier_dispatches d on d.id = c.dispatch_id and d.status = 'closed'
    join public.suppliers s on s.id = c.supplier_id
    join public.warehouses w on w.id = s.warehouse_id
    join public.supplier_products p on p.id = c.product_id
    join public.master_products m on m.id = p.master_id
    where c.status = 'loaded' and c.inbound_status is null and w.vrprime_id is not null
      and c.barcode not like '9%'
    group by w.vrprime_id, m.code
  ) x
$$;
