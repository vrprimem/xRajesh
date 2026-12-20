-- One series for dispatch, challan and bill, and the supplier's accounts for VRPRIME's admins (the user, 2026-12-20:
-- "from today start a new series change the dispatch 19 name as B-01 as well as challan and bill number will be same as
-- dispatch name ... a dashboard for admin to see how many bills have created how many items dispatched in the month and
-- how much payment is made and pending to the supplier ... the payments which we will setup later with bank").
--
--   private.series_code(n)   'B-01', 'B-02' ... 'B-100': the name of the dispatch whose challan number is n. Its
--                            challan and its bill carry the same code. Dispatches before the series keep their number.
--   supplier_invoice_make     a dispatch in the series is billed as its code (its challan is the code too, nothing to
--                            type); a bill made again after one is cancelled is the code with -R1, -R2. Dispatches
--                            before the series are billed as before.
--   supplier_invoices         a bill number is used once per supplier.
--   vrprime_supplier_payments       what VRPRIME has paid the supplier: the day, amount, how (bank, UPI, cheque, cash, other),
--                            the bank's reference (UTR) and a note. Typed in by an admin now ('manual'); later the
--                            bank's feed adds its own ('bank', with the bank's id for the payment, so none is counted
--                            twice) through the service role. Only VRPRIME's owner and admins see or change them; the
--                            supplier does not.

create function private.series_code(p_n integer) returns text
language sql immutable set search_path = '' as $$
  select 'B-' || case when p_n < 10 then '0' || p_n::text else p_n::text end
$$;
grant execute on function private.series_code(integer) to authenticated, service_role;

create unique index supplier_invoices_number on public.supplier_invoices (supplier_id, invoice_no);

drop function public.supplier_invoice_make(uuid, uuid, text);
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
  v_no text;
  v_redo integer;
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
  -- In the series the challan is the dispatch's code; before it, the challan number is typed.
  if v_dis.challan_no is not null then
    v_challan := private.series_code(v_dis.challan_no);
  elsif v_challan = '' or length(v_challan) > 60 then
    raise exception 'write the challan number of this dispatch (up to 60 letters)' using errcode = '22023';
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
  -- The bill's number: the dispatch's code in the series (-R1, -R2 when made again after a cancelled one); else as before.
  if v_dis.challan_no is not null then
    select count(*) into v_redo from public.supplier_invoices
    where supplier_id = p_supplier and (invoice_no = private.series_code(v_dis.challan_no) or invoice_no like private.series_code(v_dis.challan_no) || '-R%');
    v_no := private.series_code(v_dis.challan_no) || case when v_redo > 0 then '-R' || v_redo else '' end;
  else
    v_no := v_det.prefix || '/' || v_fy || '/' || lpad(v_seq::text, 3, '0');
  end if;
  if exists (select 1 from public.supplier_invoices where supplier_id = p_supplier and invoice_no = v_no) then
    raise exception 'bill number % is already used', v_no using errcode = '22023';
  end if;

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
    v_no, v_today, v_sent,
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


revoke all on function public.supplier_invoice_make(uuid, uuid, text) from public, anon;
grant execute on function public.supplier_invoice_make(uuid, uuid, text) to authenticated, service_role;

create table public.vrprime_supplier_payments (
  id uuid primary key default gen_random_uuid(),
  supplier_id uuid not null references public.suppliers (id) on delete cascade,
  paid_on date not null,
  amount numeric(14, 2) not null check (amount > 0 and amount <= 1000000000),
  mode text not null default 'bank' check (mode in ('bank', 'upi', 'cheque', 'cash', 'other')),
  reference text check (reference is null or length(reference) between 1 and 80),
  note text check (note is null or length(note) between 1 and 300),
  source text not null default 'manual' check (source in ('manual', 'bank')),
  bank_ref text check (bank_ref is null or length(bank_ref) between 1 and 120),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint vrprime_supplier_payments_bank_has_ref check (source = 'manual' or bank_ref is not null)
);
create index vrprime_supplier_payments_supplier_day on public.vrprime_supplier_payments (supplier_id, paid_on desc);
create unique index vrprime_supplier_payments_bank_ref on public.vrprime_supplier_payments (supplier_id, bank_ref) where bank_ref is not null;
create index vrprime_supplier_payments_created_by on public.vrprime_supplier_payments (created_by);

alter table public.vrprime_supplier_payments enable row level security;
revoke all on public.vrprime_supplier_payments from public, anon, authenticated;
grant select on public.vrprime_supplier_payments to authenticated;
grant all on public.vrprime_supplier_payments to service_role;
create policy vrprime_supplier_payments_select on public.vrprime_supplier_payments for select to authenticated using ((select private.is_staff()));

create function public.vrprime_payment_add(p_supplier uuid, p_paid_on date, p_amount numeric, p_mode text, p_reference text, p_note text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if not coalesce(private.is_staff(), false) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if not exists (select 1 from public.suppliers where id = p_supplier) then
    raise exception 'that supplier was not found' using errcode = '22023';
  end if;
  if p_paid_on is null or p_paid_on > v_today or p_paid_on < v_today - 3650 then
    raise exception 'the day paid is today or before' using errcode = '22023';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount > 1000000000 then
    raise exception 'the amount is more than 0' using errcode = '22023';
  end if;
  if coalesce(p_mode, '') not in ('bank', 'upi', 'cheque', 'cash', 'other') then
    raise exception 'choose how it was paid' using errcode = '22023';
  end if;
  insert into public.vrprime_supplier_payments (supplier_id, paid_on, amount, mode, reference, note, created_by)
  values (p_supplier, p_paid_on, round(p_amount, 2), p_mode, nullif(left(btrim(coalesce(p_reference, '')), 80), ''),
    nullif(left(btrim(coalesce(p_note, '')), 300), ''), (select auth.uid()))
  returning id into v_id;
  return v_id;
end $$;

-- A payment typed in by mistake can be taken out; one from the bank cannot.
create function public.vrprime_payment_delete(p_supplier uuid, p_payment uuid)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(private.is_staff(), false) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  delete from public.vrprime_supplier_payments where id = p_payment and supplier_id = p_supplier and source = 'manual';
  if not found then
    raise exception 'that payment was not found, or it came from the bank' using errcode = '22023';
  end if;
end $$;

revoke all on function public.vrprime_payment_add(uuid, date, numeric, text, text, text), public.vrprime_payment_delete(uuid, uuid) from public, anon;
grant execute on function public.vrprime_payment_add(uuid, date, numeric, text, text, text), public.vrprime_payment_delete(uuid, uuid) to authenticated, service_role;

-- For the accounts page: what each dispatch that has left carried, product by product (cartons loaded and pieces),
-- with the day it left. VRPRIME's owner and admins only.
create function public.vrprime_accounts_dispatched(p_supplier uuid)
returns table (dispatch_id uuid, number integer, challan_no integer, sent_day date, product_id uuid, product text, cartons integer, pieces integer)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(private.is_staff(), false) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return query
  select d.id, d.number, d.challan_no, (coalesce(d.closed_at, d.received_at) at time zone 'Asia/Kolkata')::date,
         c.product_id, p.name, count(*)::integer, sum(c.units)::integer
  from public.supplier_dispatches d
  join public.supplier_cartons c on c.dispatch_id = d.id and c.status = 'loaded'
  join public.supplier_products p on p.id = c.product_id
  where d.supplier_id = p_supplier and d.status in ('closed', 'received')
  group by d.id, d.number, d.challan_no, d.closed_at, d.received_at, c.product_id, p.name;
end $$;
revoke all on function public.vrprime_accounts_dispatched(uuid) from public, anon;
grant execute on function public.vrprime_accounts_dispatched(uuid) to authenticated, service_role;
