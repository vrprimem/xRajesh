-- Bill names and challan numbers on tax invoices (the user, 2026-12-20: products "will be come in 1 under 1 name as one"
-- on the bill, "give advance editing options for products under invoice section to create products under 1 name in
-- bill and to change hsn and gst percentage", "change the tilte in bill and attach the challan no in bill").
--
--   supplier_bill_groups    a bill name: several products billed as one line, e.g. "Neem Oil Pest Repellent Spray
--                           (250Ml)", with its HSN and GST %. Each product is in at most one.
--   supplier_product_bill   (was supplier_product_hsn) each product's own bill settings: its bill name (else its own
--                           name), HSN and GST % (else the Pricing page's GST), and the bill name it is under, if any.
--   supplier_invoices.challan_no        the challan number of the dispatch, written when the bill is made, printed.
--   supplier_invoice_lines.parts        the products a line adds up, as they were: [{product, qty, cartons}].
--
-- On a bill a product's line takes, in this order: its bill name's title, HSN and GST %; else its own bill name, HSN and
-- GST %; else its product name and the GST % on the Pricing page. Products with the same title, HSN, GST % and rate are
-- added up into one line; a different rate keeps its own line under the same title.
--
--   supplier_bill_group_save(supplier, group|null, title, hsn, gst, products[])   makes or changes one, returns its id
--   supplier_bill_group_delete(supplier, group)                                   its products go back to their own
--   supplier_product_bill_set(supplier, product, title, hsn, gst)                 a product's own settings ('' / null clears)
--   supplier_invoice_make(supplier, dispatch, challan)                            now needs the challan number

create table public.supplier_bill_groups (
  id uuid primary key default gen_random_uuid(),
  supplier_id uuid not null references public.suppliers (id) on delete cascade,
  title text not null check (length(title) between 1 and 120),
  hsn text not null check (hsn ~ '^[0-9]{4,8}$'),
  gst_pct numeric(5, 2) not null check (gst_pct >= 0 and gst_pct <= 40),
  updated_at timestamptz not null default now()
);
create unique index supplier_bill_groups_title on public.supplier_bill_groups (supplier_id, lower(title));

alter table public.supplier_product_hsn rename to supplier_product_bill;
alter index public.supplier_product_hsn_supplier_idx rename to supplier_product_bill_supplier_idx;
alter policy supplier_product_hsn_select on public.supplier_product_bill rename to supplier_product_bill_select;
alter table public.supplier_product_bill alter column hsn drop not null;
alter table public.supplier_product_bill
  add column bill_title text check (bill_title is null or length(bill_title) between 1 and 120),
  add column gst_pct numeric(5, 2) check (gst_pct is null or (gst_pct >= 0 and gst_pct <= 40)),
  add column group_id uuid references public.supplier_bill_groups (id) on delete set null;
create index supplier_product_bill_group_idx on public.supplier_product_bill (group_id);

alter table public.supplier_invoices add column challan_no text check (challan_no is null or length(challan_no) between 1 and 60);
alter table public.supplier_invoice_lines add column parts jsonb;

alter table public.supplier_bill_groups enable row level security;
create policy supplier_bill_groups_select on public.supplier_bill_groups for select to authenticated using ((select private.can_price(supplier_id)));
revoke all on public.supplier_bill_groups from public, anon, authenticated;
grant select on public.supplier_bill_groups to authenticated;
grant all on public.supplier_bill_groups to service_role;

drop function public.supplier_hsn_set(uuid, uuid, text);
drop function public.supplier_invoice_make(uuid, uuid);

create function public.supplier_bill_group_save(p_supplier uuid, p_group uuid, p_title text, p_hsn text, p_gst numeric, p_products uuid[])
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_title text := btrim(regexp_replace(coalesce(p_title, ''), '\s+', ' ', 'g'));
  v_hsn text := btrim(coalesce(p_hsn, ''));
  v_id uuid := p_group;
  v_products uuid[] := coalesce(p_products, '{}');
begin
  if not private.can_price(p_supplier) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_title = '' or length(v_title) > 120 then
    raise exception 'write the name for the bill (up to 120 letters)' using errcode = '22023';
  end if;
  if v_hsn !~ '^[0-9]{4,8}$' then
    raise exception 'an HSN code is 4 to 8 digits' using errcode = '22023';
  end if;
  if p_gst is null or p_gst < 0 or p_gst > 40 then
    raise exception 'GST is 0 to 40 %%' using errcode = '22023';
  end if;
  if cardinality(v_products) = 0 then
    raise exception 'pick the products billed under this name' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(v_products) x where not exists (
    select 1 from public.supplier_products p where p.id = x and p.supplier_id = p_supplier)) then
    raise exception 'that product was not found' using errcode = '22023';
  end if;
  if exists (select 1 from public.supplier_bill_groups g where g.supplier_id = p_supplier and lower(g.title) = lower(v_title)
             and g.id is distinct from p_group) then
    raise exception 'there is already a bill name "%"', v_title using errcode = '22023';
  end if;
  if p_group is null then
    insert into public.supplier_bill_groups (supplier_id, title, hsn, gst_pct) values (p_supplier, v_title, v_hsn, p_gst)
    returning id into v_id;
  else
    update public.supplier_bill_groups set title = v_title, hsn = v_hsn, gst_pct = p_gst, updated_at = now()
    where id = p_group and supplier_id = p_supplier;
    if not found then
      raise exception 'that bill name was not found' using errcode = '22023';
    end if;
  end if;
  -- Products taken out go back to their own settings; the products picked move here, from any other bill name.
  update public.supplier_product_bill set group_id = null where group_id = v_id and product_id <> all (v_products);
  insert into public.supplier_product_bill (product_id, supplier_id, group_id)
  select x, p_supplier, v_id from unnest(v_products) x
  on conflict (product_id) do update set group_id = excluded.group_id;
  return v_id;
end $$;

create function public.supplier_bill_group_delete(p_supplier uuid, p_group uuid)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_price(p_supplier) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  delete from public.supplier_bill_groups where id = p_group and supplier_id = p_supplier;
  if not found then
    raise exception 'that bill name was not found' using errcode = '22023';
  end if;
end $$;

create function public.supplier_product_bill_set(p_supplier uuid, p_product uuid, p_title text, p_hsn text, p_gst numeric)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_title text := nullif(btrim(regexp_replace(coalesce(p_title, ''), '\s+', ' ', 'g')), '');
  v_hsn text := nullif(btrim(coalesce(p_hsn, '')), '');
begin
  if not private.can_price(p_supplier) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if not exists (select 1 from public.supplier_products where id = p_product and supplier_id = p_supplier) then
    raise exception 'that product was not found' using errcode = '22023';
  end if;
  if v_title is not null and length(v_title) > 120 then
    raise exception 'a name for the bill is up to 120 letters' using errcode = '22023';
  end if;
  if v_hsn is not null and v_hsn !~ '^[0-9]{4,8}$' then
    raise exception 'an HSN code is 4 to 8 digits' using errcode = '22023';
  end if;
  if p_gst is not null and (p_gst < 0 or p_gst > 40) then
    raise exception 'GST is 0 to 40 %%' using errcode = '22023';
  end if;
  insert into public.supplier_product_bill as b (product_id, supplier_id, bill_title, hsn, gst_pct)
  values (p_product, p_supplier, v_title, v_hsn, p_gst)
  on conflict (product_id) do update set bill_title = excluded.bill_title, hsn = excluded.hsn, gst_pct = excluded.gst_pct;
  delete from public.supplier_product_bill
  where product_id = p_product and group_id is null and bill_title is null and hsn is null and gst_pct is null;
end $$;

create function public.supplier_invoice_make(p_supplier uuid, p_dispatch uuid, p_challan text default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_challan text := btrim(coalesce(p_challan, ''));
  v_det public.supplier_bill_details;
  v_dis public.supplier_dispatches;
  v_sent date;
  v_fy text;
  v_seq integer;
  v_id uuid;
  v_inter boolean;
  v_missing text;
  v_taxable numeric;
  v_cgst numeric;
  v_sgst numeric;
  v_igst numeric;
  v_raw numeric;
begin
  if not private.can_price(p_supplier) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_challan = '' or length(v_challan) > 60 then
    raise exception 'write the challan number of this dispatch (up to 60 letters)' using errcode = '22023';
  end if;
  -- The details row is the lock that keeps the numbers in order when two bills are made at once.
  select * into v_det from public.supplier_bill_details where supplier_id = p_supplier for update;
  if not found or v_det.seller_name = '' or v_det.seller_gstin = '' or v_det.buyer_name = '' or v_det.buyer_gstin = '' then
    raise exception 'fill in the bill details first: both names and both GSTINs' using errcode = '22023';
  end if;
  select * into v_dis from public.supplier_dispatches where id = p_dispatch and supplier_id = p_supplier;
  if not found then
    raise exception 'that dispatch was not found' using errcode = '22023';
  end if;
  if v_dis.status not in ('closed', 'received') then
    raise exception 'a dispatch is billed once it has left' using errcode = '22023';
  end if;
  if exists (select 1 from public.supplier_invoices where dispatch_id = p_dispatch and status = 'issued') then
    raise exception 'this dispatch already has a bill; cancel it first to make a new one' using errcode = '22023';
  end if;
  v_sent := (coalesce(v_dis.closed_at, v_dis.received_at, now()) at time zone 'Asia/Kolkata')::date;

  -- What was sent, by product: its bill title, HSN and GST (bill name, else its own, else the price list's GST) and the
  -- rate of the day it left. A product priced only after that day takes its first price.
  create temp table if not exists pg_temp.inv_parts (
    product_id uuid, product text, first_carton integer, title text, hsn text, cartons integer, qty integer, rate numeric, gst_pct numeric
  ) on commit drop;
  delete from pg_temp.inv_parts where true;
  insert into pg_temp.inv_parts
  select c.product_id, p.name, min(c.carton_no), coalesce(g.title, b.bill_title, p.name), coalesce(g.hsn, b.hsn),
         count(*)::integer, sum(c.units)::integer, pr.price, coalesce(g.gst_pct, b.gst_pct, pr.gst_pct)
  from public.supplier_cartons c
  join public.supplier_products p on p.id = c.product_id
  left join public.supplier_product_bill b on b.product_id = c.product_id
  left join public.supplier_bill_groups g on g.id = b.group_id
  left join lateral (
    select s.price, s.gst_pct from public.supplier_prices s
    where s.product_id = c.product_id
    order by (s.from_day <= v_sent) desc, case when s.from_day <= v_sent then s.from_day end desc nulls last, s.from_day
    limit 1
  ) pr on true
  where c.dispatch_id = p_dispatch and c.status = 'loaded'
  group by c.product_id, p.name, g.title, b.bill_title, g.hsn, b.hsn, pr.price, g.gst_pct, b.gst_pct, pr.gst_pct;
  if not exists (select 1 from pg_temp.inv_parts) then
    raise exception 'this dispatch has no cartons loaded' using errcode = '22023';
  end if;
  select string_agg(product, ', ' order by first_carton) into v_missing from pg_temp.inv_parts where rate is null;
  if v_missing is not null then
    raise exception 'set a selling price on the Pricing page first for: %', v_missing using errcode = '22023';
  end if;
  select string_agg(product, ', ' order by first_carton) into v_missing from pg_temp.inv_parts where hsn is null;
  if v_missing is not null then
    raise exception 'add the HSN code on the Invoices page first for: %', v_missing using errcode = '22023';
  end if;
  select string_agg(product, ', ' order by first_carton) into v_missing from pg_temp.inv_parts where gst_pct is null;
  if v_missing is not null then
    raise exception 'set the GST %% first for: %', v_missing using errcode = '22023';
  end if;

  -- One line for each title, HSN, GST and rate: the products under one bill name add up.
  create temp table if not exists pg_temp.inv_lines (
    line_no integer, product_id uuid, product text, hsn text, cartons integer, qty integer, rate numeric, gst_pct numeric, parts jsonb
  ) on commit drop;
  delete from pg_temp.inv_lines where true;
  insert into pg_temp.inv_lines
  select row_number() over (order by min(first_carton)),
         case when count(*) = 1 then min(product_id::text)::uuid end, title, hsn, sum(cartons)::integer, sum(qty)::integer,
         rate, gst_pct, jsonb_agg(jsonb_build_object('product', product, 'qty', qty, 'cartons', cartons) order by first_carton)
  from pg_temp.inv_parts
  group by title, hsn, gst_pct, rate;

  v_inter := left(v_det.seller_gstin, 2) <> left(v_det.buyer_gstin, 2);
  v_fy := case when extract(month from v_today) >= 4
    then to_char(v_today, 'YY') || '-' || to_char(v_today + interval '1 year', 'YY')
    else to_char(v_today - interval '1 year', 'YY') || '-' || to_char(v_today, 'YY') end;
  select coalesce(max(seq), 0) + 1 into v_seq from public.supplier_invoices where supplier_id = p_supplier and fy = v_fy;

  -- Each line's amount and GST to the paisa; CGST is half of each line's GST, SGST the rest.
  select sum(round(qty * rate, 2)),
         sum(round(round(qty * rate, 2) * gst_pct / 100, 2))
  into v_taxable, v_raw
  from pg_temp.inv_lines;
  if v_inter then
    v_igst := v_raw; v_cgst := 0; v_sgst := 0;
  else
    select sum(round(round(round(qty * rate, 2) * gst_pct / 100, 2) / 2, 2)) into v_cgst from pg_temp.inv_lines;
    v_sgst := v_raw - v_cgst; v_igst := 0;
  end if;
  v_raw := v_taxable + v_raw;

  insert into public.supplier_invoices (supplier_id, dispatch_id, dispatch_number, challan_no, fy, seq, invoice_no, invoice_day,
    sent_day, parties, interstate, taxable, cgst, sgst, igst, round_off, total, created_by)
  values (p_supplier, p_dispatch, v_dis.number, v_challan, v_fy, v_seq,
    v_det.prefix || '/' || v_fy || '/' || lpad(v_seq::text, 3, '0'), v_today, v_sent,
    jsonb_build_object('seller_name', v_det.seller_name, 'seller_address', v_det.seller_address, 'seller_gstin', v_det.seller_gstin,
      'seller_phone', v_det.seller_phone, 'buyer_name', v_det.buyer_name, 'buyer_address', v_det.buyer_address,
      'buyer_gstin', v_det.buyer_gstin, 'bank_name', v_det.bank_name, 'bank_account', v_det.bank_account,
      'bank_ifsc', v_det.bank_ifsc, 'terms', v_det.terms),
    v_inter, v_taxable, v_cgst, v_sgst, v_igst, round(v_raw) - v_raw, round(v_raw), (select auth.uid()))
  returning id into v_id;
  insert into public.supplier_invoice_lines (invoice_id, line_no, product_id, product, hsn, cartons, qty, rate, gst_pct, amount, tax, parts)
  select v_id, line_no, product_id, product, hsn, cartons, qty, rate, gst_pct, round(qty * rate, 2),
         round(round(qty * rate, 2) * gst_pct / 100, 2), parts
  from pg_temp.inv_lines;
  return v_id;
end $$;

revoke all on function public.supplier_bill_group_save(uuid, uuid, text, text, numeric, uuid[]), public.supplier_bill_group_delete(uuid, uuid),
  public.supplier_product_bill_set(uuid, uuid, text, text, numeric), public.supplier_invoice_make(uuid, uuid, text) from public, anon;
grant execute on function public.supplier_bill_group_save(uuid, uuid, text, text, numeric, uuid[]), public.supplier_bill_group_delete(uuid, uuid),
  public.supplier_product_bill_set(uuid, uuid, text, text, numeric), public.supplier_invoice_make(uuid, uuid, text) to authenticated, service_role;
