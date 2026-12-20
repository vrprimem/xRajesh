-- Challan numbers by dispatch (the user, 2026-12-20: "write challan no 14 and start the series from here in next
-- dispatches follow the numbers next will be 15 16 and so on").
--
--   supplier_dispatches.challan_no  the number of the dispatch's challan, printed on it and on its bill. Once a
--                                   supplier's series has started (a dispatch of theirs has one), each new dispatch
--                                   takes the next: the highest so far plus 1. Dispatches made before stay without.
--
-- The first number is set by hand (dispatch 19 gets 14).

alter table public.supplier_dispatches add column challan_no integer check (challan_no is null or challan_no between 1 and 100000000);
create unique index supplier_dispatches_challan_idx on public.supplier_dispatches (supplier_id, challan_no) where challan_no is not null;

create function private.supplier_dispatch_challan_no() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.challan_no is null then
    select max(d.challan_no) + 1 into new.challan_no from public.supplier_dispatches d where d.supplier_id = new.supplier_id;
  end if;
  return new;
end $$;
revoke all on function private.supplier_dispatch_challan_no() from public, anon, authenticated;

-- New dispatches are made one at a time per supplier (supplier_dispatch_create holds a lock), so two never take the
-- same number.
create trigger supplier_dispatches_challan_no
  before insert on public.supplier_dispatches
  for each row execute function private.supplier_dispatch_challan_no();
