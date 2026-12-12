-- Tax invoices (the user, 2026-12-12: "lets work on Tax invoice only"). The supplier's GST bill to VRPRIME for one
-- dispatch that has left: each product sent, its pieces, the rate of the dispatch's day from the price list, GST, and
-- the total. Made by the same people who price (the supplier's owner, VRPRIME's owner and admin); nobody else sees them.
--
--   supplier_bill_details   once per supplier: who bills (name, address, GSTIN), who is billed (VRPRIME), the bank, the
--                           invoice number's prefix and the terms. Copied into each invoice when it is made, so a later
--                           change never alters a bill already made.
--   supplier_product_hsn    each product's HSN code, printed on the invoice.
--   supplier_invoices       one bill: its number (prefix/26-27/001, one series a financial year, April to March, never
--                           reused), the day, the dispatch, the parties as they were, and the sums.
--   supplier_invoice_lines  its products: pieces, cartons, rate, GST and amounts, fixed when it is made.
--
-- A bill is never deleted or changed. A wrong one is cancelled (with the reason), keeps its number, and the dispatch
-- can be billed again under the next number. Same state on both GSTINs: CGST + SGST; else IGST.
--
--   supplier_bill_details_set(supplier, details)       saves the details
--   supplier_hsn_set(supplier, product, hsn)           sets (or clears) a product's HSN
--   supplier_invoice_make(supplier, dispatch)          makes the bill for a dispatch that has left, returns its id
--   supplier_invoice_cancel(supplier, invoice, why)    cancels one

create table public.supplier_bill_details (
  supplier_id uuid primary key references public.suppliers (id) on delete cascade,
  seller_name text not null default '' check (length(seller_name) <= 120),
  seller_address text not null default '' check (length(seller_address) <= 400),
  seller_gstin text not null default '' check (seller_gstin = '' or seller_gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  seller_phone text not null default '' check (length(seller_phone) <= 40),
  buyer_name text not null default '' check (length(buyer_name) <= 120),
  buyer_address text not null default '' check (length(buyer_address) <= 400),
  buyer_gstin text not null default '' check (buyer_gstin = '' or buyer_gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  bank_name text not null default '' check (length(bank_name) <= 120),
  bank_account text not null default '' check (length(bank_account) <= 40),
  bank_ifsc text not null default '' check (bank_ifsc = '' or bank_ifsc ~ '^[A-Z]{4}0[A-Z0-9]{6}$'),
  prefix text not null default 'INV' check (prefix ~ '^[A-Z0-9]{1,8}$'),
  terms text not null default '' check (length(terms) <= 400),
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);
create index supplier_bill_details_updated_by_idx on public.supplier_bill_details (updated_by);

create table public.supplier_product_hsn (
  product_id uuid primary key references public.supplier_products (id) on delete cascade,
  supplier_id uuid not null references public.suppliers (id) on delete cascade,
  hsn text not null check (hsn ~ '^[0-9]{4,8}$')
);
create index supplier_product_hsn_supplier_idx on public.supplier_product_hsn (supplier_id);

create table public.supplier_invoices (
  id uuid primary key default gen_random_uuid(),
  supplier_id uuid not null references public.suppliers (id) on delete cascade,
  -- The dispatch billed; kept as a number too, should the dispatch itself be deleted one day.
  dispatch_id uuid references public.supplier_dispatches (id) on delete set null,
  dispatch_number integer not null,
  fy text not null check (fy ~ '^[0-9]{2}-[0-9]{2}$'),
  seq integer not null check (seq >= 1),
  invoice_no text not null,
  invoice_day date not null,
  -- The day the goods left; the rates are that day's.
  sent_day date not null,
  -- The bill details as they were: seller_*, buyer_*, bank_*, terms.
  parties jsonb not null,
  interstate boolean not null,
  taxable numeric(14, 2) not null,
  cgst numeric(14, 2) not null,
  sgst numeric(14, 2) not null,
  igst numeric(14, 2) not null,
  round_off numeric(6, 2) not null,
  total numeric(14, 2) not null,
  status text not null default 'issued' check (status in ('issued', 'cancelled')),
  cancel_reason text check (cancel_reason is null or length(cancel_reason) between 1 and 200),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  cancelled_by uuid references public.profiles (id) on delete set null,
  cancelled_at timestamptz,
  unique (supplier_id, fy, seq)
);
-- One live bill a dispatch.
create unique index supplier_invoices_dispatch_live on public.supplier_invoices (dispatch_id) where status = 'issued';
create index supplier_invoices_dispatch_idx on public.supplier_invoices (dispatch_id);
create index supplier_invoices_created_by_idx on public.supplier_invoices (created_by);
create index supplier_invoices_cancelled_by_idx on public.supplier_invoices (cancelled_by);

create table public.supplier_invoice_lines (
  invoice_id uuid not null references public.supplier_invoices (id) on delete cascade,
  line_no integer not null check (line_no >= 1),
  product_id uuid references public.supplier_products (id) on delete set null,
  product text not null,
  hsn text not null,
  cartons integer not null,
  qty integer not null check (qty >= 1),
  rate numeric(14, 4) not null,
  gst_pct numeric(5, 2) not null,
  amount numeric(14, 2) not null,
  tax numeric(14, 2) not null,
  primary key (invoice_id, line_no)
);
create index supplier_invoice_lines_product_idx on public.supplier_invoice_lines (product_id);

alter table public.supplier_bill_details enable row level security;
alter table public.supplier_product_hsn enable row level security;
alter table public.supplier_invoices enable row level security;
alter table public.supplier_invoice_lines enable row level security;
create policy supplier_bill_details_select on public.supplier_bill_details for select to authenticated using ((select private.can_price(supplier_id)));
create policy supplier_product_hsn_select on public.supplier_product_hsn for select to authenticated using ((select private.can_price(supplier_id)));
create policy supplier_invoices_select on public.supplier_invoices for select to authenticated using ((select private.can_price(supplier_id)));
create policy supplier_invoice_lines_select on public.supplier_invoice_lines for select to authenticated
  using (exists (select 1 from public.supplier_invoices i where i.id = invoice_id and (select private.can_price(i.supplier_id))));
revoke all on public.supplier_bill_details, public.supplier_product_hsn, public.supplier_invoices, public.supplier_invoice_lines from public, anon, authenticated;
grant select on public.supplier_bill_details, public.supplier_product_hsn, public.supplier_invoices, public.supplier_invoice_lines to authenticated;
grant all on public.supplier_bill_details, public.supplier_product_hsn, public.supplier_invoices, public.supplier_invoice_lines to service_role;

create function public.supplier_bill_details_set(p_supplier uuid, p jsonb)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_seller_gstin text := upper(btrim(coalesce(p->>'seller_gstin', '')));
  v_buyer_gstin text := upper(btrim(coalesce(p->>'buyer_gstin', '')));
  v_ifsc text := upper(btrim(coalesce(p->>'bank_ifsc', '')));
  v_prefix text := upper(btrim(coalesce(nullif(p->>'prefix', ''), 'INV')));
begin
  if not private.can_price(p_supplier) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_seller_gstin <> '' and v_seller_gstin !~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$' then
    raise exception 'the seller GSTIN is not a valid GSTIN' using errcode = '22023';
  end if;
  if v_buyer_gstin <> '' and v_buyer_gstin !~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$' then
    raise exception 'the buyer GSTIN is not a valid GSTIN' using errcode = '22023';
  end if;
  if v_ifsc <> '' and v_ifsc !~ '^[A-Z]{4}0[A-Z0-9]{6}$' then
    raise exception 'the IFSC is not valid' using errcode = '22023';
  end if;
  if v_prefix !~ '^[A-Z0-9]{1,8}$' then
    raise exception 'the invoice prefix is 1 to 8 letters or numbers' using errcode = '22023';
  end if;
  insert into public.supplier_bill_details as d (supplier_id, seller_name, seller_address, seller_gstin, seller_phone, buyer_name,
    buyer_address, buyer_gstin, bank_name, bank_account, bank_ifsc, prefix, terms, updated_by, updated_at)
  values (p_supplier, left(btrim(coalesce(p->>'seller_name', '')), 120), left(btrim(coalesce(p->>'seller_address', '')), 400),
    v_seller_gstin, left(btrim(coalesce(p->>'seller_phone', '')), 40), left(btrim(coalesce(p->>'buyer_name', '')), 120),
    left(btrim(coalesce(p->>'buyer_address', '')), 400), v_buyer_gstin, left(btrim(coalesce(p->>'bank_name', '')), 120),
    left(btrim(coalesce(p->>'bank_account', '')), 40), v_ifsc, v_prefix, left(btrim(coalesce(p->>'terms', '')), 400),
    (select auth.uid()), now())
  on conflict (supplier_id) do update set
    seller_name = excluded.seller_name, seller_address = excluded.seller_address, seller_gstin = excluded.seller_gstin,
    seller_phone = excluded.seller_phone, buyer_name = excluded.buyer_name, buyer_address = excluded.buyer_address,
    buyer_gstin = excluded.buyer_gstin, bank_name = excluded.bank_name, bank_account = excluded.bank_account,
    bank_ifsc = excluded.bank_ifsc, prefix = excluded.prefix, terms = excluded.terms,
    updated_by = excluded.updated_by, updated_at = now();
end $$;

create function public.supplier_hsn_set(p_supplier uuid, p_product uuid, p_hsn text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_hsn text := btrim(coalesce(p_hsn, ''));
begin
  if not private.can_price(p_supplier) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if not exists (select 1 from public.supplier_products where id = p_product and supplier_id = p_supplier) then
    raise exception 'that product was not found' using errcode = '22023';
  end if;
  if v_hsn = '' then
    delete from public.supplier_product_hsn where product_id = p_product;
    return;
  end if;
  if v_hsn !~ '^[0-9]{4,8}$' then
    raise exception 'an HSN code is 4 to 8 digits' using errcode = '22023';
  end if;
  insert into public.supplier_product_hsn (product_id, supplier_id, hsn) values (p_product, p_supplier, v_hsn)
  on conflict (product_id) do update set hsn = excluded.hsn;
end $$;

create function public.supplier_invoice_make(p_supplier uuid, p_dispatch uuid)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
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

  -- What was sent, by product, with the rate of the day it left. A product priced only after that day takes its first
  -- price (prices went in after the first dispatches).
  create temp table if not exists pg_temp.inv_lines (
    line_no integer, product_id uuid, product text, hsn text, cartons integer, qty integer, rate numeric, gst_pct numeric
  ) on commit drop;
  delete from pg_temp.inv_lines where true;
  insert into pg_temp.inv_lines
  select row_number() over (order by min(c.carton_no)), c.product_id, p.name, h.hsn, count(*)::integer, sum(c.units)::integer,
         pr.price, pr.gst_pct
  from public.supplier_cartons c
  join public.supplier_products p on p.id = c.product_id
  left join public.supplier_product_hsn h on h.product_id = c.product_id
  left join lateral (
    select s.price, s.gst_pct from public.supplier_prices s
    where s.product_id = c.product_id
    order by (s.from_day <= v_sent) desc, case when s.from_day <= v_sent then s.from_day end desc nulls last, s.from_day
    limit 1
  ) pr on true
  where c.dispatch_id = p_dispatch and c.status = 'loaded'
  group by c.product_id, p.name, h.hsn, pr.price, pr.gst_pct;
  if not exists (select 1 from pg_temp.inv_lines) then
    raise exception 'this dispatch has no cartons loaded' using errcode = '22023';
  end if;
  select string_agg(product, ', ' order by line_no) into v_missing from pg_temp.inv_lines where rate is null;
  if v_missing is not null then
    raise exception 'set a selling price on the Pricing page first for: %', v_missing using errcode = '22023';
  end if;
  select string_agg(product, ', ' order by line_no) into v_missing from pg_temp.inv_lines where hsn is null;
  if v_missing is not null then
    raise exception 'add the HSN code in the bill details first for: %', v_missing using errcode = '22023';
  end if;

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

  insert into public.supplier_invoices (supplier_id, dispatch_id, dispatch_number, fy, seq, invoice_no, invoice_day, sent_day,
    parties, interstate, taxable, cgst, sgst, igst, round_off, total, created_by)
  values (p_supplier, p_dispatch, v_dis.number, v_fy, v_seq, v_det.prefix || '/' || v_fy || '/' || lpad(v_seq::text, 3, '0'),
    v_today, v_sent,
    jsonb_build_object('seller_name', v_det.seller_name, 'seller_address', v_det.seller_address, 'seller_gstin', v_det.seller_gstin,
      'seller_phone', v_det.seller_phone, 'buyer_name', v_det.buyer_name, 'buyer_address', v_det.buyer_address,
      'buyer_gstin', v_det.buyer_gstin, 'bank_name', v_det.bank_name, 'bank_account', v_det.bank_account,
      'bank_ifsc', v_det.bank_ifsc, 'terms', v_det.terms),
    v_inter, v_taxable, v_cgst, v_sgst, v_igst, round(v_raw) - v_raw, round(v_raw), (select auth.uid()))
  returning id into v_id;
  insert into public.supplier_invoice_lines (invoice_id, line_no, product_id, product, hsn, cartons, qty, rate, gst_pct, amount, tax)
  select v_id, line_no, product_id, product, hsn, cartons, qty, rate, gst_pct, round(qty * rate, 2),
         round(round(qty * rate, 2) * gst_pct / 100, 2)
  from pg_temp.inv_lines;
  return v_id;
end $$;

create function public.supplier_invoice_cancel(p_supplier uuid, p_invoice uuid, p_reason text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if not private.can_price(p_supplier) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if v_reason = '' or length(v_reason) > 200 then
    raise exception 'write why the bill is cancelled (up to 200 letters)' using errcode = '22023';
  end if;
  update public.supplier_invoices set status = 'cancelled', cancel_reason = v_reason, cancelled_by = (select auth.uid()), cancelled_at = now()
  where id = p_invoice and supplier_id = p_supplier and status = 'issued';
  if not found then
    raise exception 'that bill was not found or is already cancelled' using errcode = '22023';
  end if;
end $$;

revoke all on function public.supplier_bill_details_set(uuid, jsonb), public.supplier_hsn_set(uuid, uuid, text),
  public.supplier_invoice_make(uuid, uuid), public.supplier_invoice_cancel(uuid, uuid, text) from public, anon;
grant execute on function public.supplier_bill_details_set(uuid, jsonb), public.supplier_hsn_set(uuid, uuid, text),
  public.supplier_invoice_make(uuid, uuid), public.supplier_invoice_cancel(uuid, uuid, text) to authenticated, service_role;
