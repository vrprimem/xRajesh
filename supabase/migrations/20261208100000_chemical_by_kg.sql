-- Chemicals by the kg (the user, 2026-12-08: "we need to change the app formation to read kg instead of Liters of water
-- we are calculating quanity of chemical not water because water is unlimited but chemical is limited and needed to
-- reorder according to the usage").
--
-- A chemical's recipe line is now the amount of the chemical itself in one piece, in its own unit (kg), as Rajesh
-- entered them. Production takes exactly that off. "Mixed with water" (mix_qty, mix_litres: so much of it makes so many
-- litres of liquid) is no longer used: it is cleared, and the app no longer asks for it. The columns stay, empty.
--
-- What was cleared (live, 2026-12-08), for the record:
--   ALL IN ONE REPELLENT premix 1.5 kg -> 160 L; DMDM 0.2 L -> 160 L; Kitchen cleaner PREIMX 11 kg -> 160 L;
--   screen cleaner PREMIX 6 kg -> 160 L; Tap cleaner PREMIX 11 kg -> 160 L; SLES 5 kg -> 160 L;
--   Citric Acid 500 kg -> 10000 L; Fragrance( comfort) 10 kg -> 10000 L.

update public.supplier_items set mix_qty = null, mix_litres = null, updated_at = now() where mix_qty is not null or mix_litres is not null;

-- As in 20261125100000, but a chemical comes off by its recipe in its own unit, not by the liquid it makes.
create or replace function public.supplier_production_save(p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_product uuid := nullif(p ->> 'product_id', '')::uuid;
  v_day date := nullif(p ->> 'made_on', '')::date;
  v_units numeric := nullif(p ->> 'units', '')::numeric;
  v_cartons numeric := nullif(p ->> 'cartons', '')::numeric;
  v_supplier uuid;
  v_upc integer;
begin
  select pr.supplier_id, pr.units_per_carton into v_supplier, v_upc from public.supplier_products pr where pr.id = v_product;
  if v_supplier is null then
    raise exception 'choose the product' using errcode = '22023';
  end if;
  perform private.require_supplier_editor(v_supplier, true);
  if not private.sensible_day(v_day) or v_day > (now() at time zone 'Asia/Kolkata')::date then
    raise exception 'check the date: production cannot be entered for a day still to come' using errcode = '22023';
  end if;
  if v_units is null or v_units <> trunc(v_units) or v_units < 1 or v_units > 10000000 then
    raise exception 'the units made must be a whole number from 1' using errcode = '22023';
  end if;
  if v_cartons is not null and (v_cartons <> trunc(v_cartons) or v_cartons < 0 or v_cartons > v_units) then
    raise exception 'the boxes packed must be a whole number, no more than the units' using errcode = '22023';
  end if;
  if v_id is null then
    insert into public.supplier_production (supplier_id, product_id, made_on, units, note, created_by)
    values (v_supplier, v_product, v_day, v_units::integer, left(nullif(btrim(p ->> 'note'), ''), 300), (select auth.uid()))
    returning id into v_id;
  else
    update public.supplier_production
       set product_id = v_product, made_on = v_day, units = v_units::integer, note = left(nullif(btrim(p ->> 'note'), ''), 300),
           updated_at = now()
     where id = v_id and supplier_id = v_supplier;
    if not found then
      raise exception 'that production entry was not found' using errcode = '22023';
    end if;
  end if;
  delete from public.supplier_item_moves where production_id = v_id;
  insert into public.supplier_item_moves (supplier_id, item_id, qty, reason, production_id, moved_on, created_by)
  select v_supplier, u.item_id, -u.used, 'production', v_id, v_day, (select auth.uid())
  -- Every supply, a chemical too, comes off in its own unit by what the recipe says: a chemical's recipe is the kg of it
  -- in one piece.
  from (select r.item_id,
               round(case when r.per = 'carton' then r.qty * coalesce(v_cartons, v_units / v_upc) else r.qty * v_units end, 4) as used
        from public.supplier_recipes r
        where r.product_id = v_product) u
  where u.used > 0;
  return v_id;
end $$;
