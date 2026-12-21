-- Barcode day one (the user, 2026-12-21: "start with 0 only"): every supply's stock starts at 0, and from now on it
-- comes in by scanning labelled boxes. Done as a count to 0 for each supply that is not at 0, so the stock before
-- stays in the history (the day book and the supply's moves show it) and nothing is deleted.
insert into public.supplier_item_moves (supplier_id, item_id, qty, reason, note, moved_on)
select i.supplier_id, i.id, -s.on_hand, 'count', 'Barcode start: stock set to 0', (now() at time zone 'Asia/Kolkata')::date
from public.supplier_items i
join (select m.item_id, sum(m.qty) as on_hand from public.supplier_item_moves m group by m.item_id) s on s.item_id = i.id
where s.on_hand <> 0;
