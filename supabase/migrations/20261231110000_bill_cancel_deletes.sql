-- Cancelling a bill deletes it for good and gives its number back (the user, 2026-12-31): cancel B-07, and the dispatch's
-- next bill is B-07 again, not B-07-R1. supplier_invoice_make needs no change: it adds -R1 only when an earlier bill of
-- that dispatch is still there, and the ones cancelled before today are.
--
-- Who: as before, the supplier's owner and VRPRIME's owner and admin. p_reason is no longer used; it stays so that the
-- app already open in a browser keeps working. (Replaces the function from 20261213100000.)

create or replace function public.supplier_invoice_cancel(p_supplier uuid, p_invoice uuid, p_reason text default null)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_price(p_supplier) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  -- Its lines go with it.
  delete from public.supplier_invoices where id = p_invoice and supplier_id = p_supplier and status = 'issued';
  if not found then
    raise exception 'that bill was not found or is already cancelled' using errcode = '22023';
  end if;
end $$;
