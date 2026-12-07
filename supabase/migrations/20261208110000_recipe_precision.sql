-- Recipe amounts to 7 decimals (the user, 2026-12-08: DMDM is "ml per bottle"). DMDM is counted in litres and a
-- repellent takes 0.3125 ml of it: 0.0003125 L, which 4 decimals would cut to 0.0003 (4% short: 3.0 L for 10,000
-- bottles instead of 3.125 L). Supply stock changes stay at 4 decimals; a day's production adds up before rounding.
--
-- And the repellents' DMDM, entered as 0.3125 meaning ml, becomes 0.0003125 L.

alter table public.supplier_recipes alter column qty type numeric(16, 7);

-- As in 20261123112000, but amounts are kept to 7 decimals.
create or replace function public.supplier_recipe_save(p_product uuid, p_lines jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_supplier uuid;
  l jsonb;
  v_n integer := 0;
begin
  select pr.supplier_id into v_supplier from public.supplier_products pr where pr.id = p_product;
  if v_supplier is null then
    raise exception 'that product was not found' using errcode = '22023';
  end if;
  perform private.require_supplier_editor(v_supplier);
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) > 30 then
    raise exception 'a recipe has at most 30 supplies' using errcode = '22023';
  end if;
  for l in select * from jsonb_array_elements(p_lines) loop
    if not exists (select 1 from public.supplier_items i where i.id = (l ->> 'item_id')::uuid and i.supplier_id = v_supplier) then
      raise exception 'a supply in the recipe was not found' using errcode = '22023';
    end if;
    if (l ->> 'qty')::numeric is null or (l ->> 'qty')::numeric <= 0 or (l ->> 'qty')::numeric > 100000
       or coalesce(l ->> 'per', 'unit') not in ('unit', 'carton') then
      raise exception 'each supply needs a quantity above 0' using errcode = '22023';
    end if;
  end loop;
  if (select count(*) from jsonb_array_elements(p_lines)) <> (select count(distinct e ->> 'item_id') from jsonb_array_elements(p_lines) e) then
    raise exception 'a supply is in the recipe twice' using errcode = '22023';
  end if;
  delete from public.supplier_recipes where product_id = p_product;
  insert into public.supplier_recipes (product_id, item_id, supplier_id, qty, per)
  select p_product, (e ->> 'item_id')::uuid, v_supplier, round((e ->> 'qty')::numeric, 7), coalesce(e ->> 'per', 'unit')
  from jsonb_array_elements(p_lines) e;
  get diagnostics v_n = row_count;
  return v_n;
end $$;

update public.supplier_recipes r set qty = 0.0003125
from public.supplier_items i
where i.id = r.item_id and i.name = 'DMDM' and i.unit = 'litre' and r.qty = 0.3125;
