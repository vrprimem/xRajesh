// Totals for the Supplies page: what came in (the positive changes), what went out (the negative ones), the net, and
// what is in stock, per unit, since pieces, kg, litres and metres don't add up together. Used by the stock list (for
// the supplies its search and filters show, over the usage dates) and by Stock changes (for the changes shown). Plain
// TypeScript for `node --test`.

import { ITEM_UNITS, type ItemUnit } from "./supplies.ts";

export type UnitTotals = {
  unit: ItemUnit;
  cameIn: number;
  wentOut: number;
  net: number;
  /** How many changes went into it. */
  changes: number;
  /** How many supplies of this unit (the stock list's). */
  supplies: number;
  /** In stock now (the stock list's); null when not asked for. */
  stock: number | null;
};

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Per unit, in the order pieces, kg, litres, metres: positive changes add to came in, negative ones to went out.
 * `stock`: the supplies to count stock for (the stock list); each unit with a supply shows, even with no change.
 */
export function stockTotals(
  moves: { item_id: string; qty: number }[],
  unitOf: (itemId: string) => ItemUnit | null | undefined,
  stock?: { id: string; unit: ItemUnit; on_hand: number }[],
): UnitTotals[] {
  const by = new Map<ItemUnit, UnitTotals>();
  const get = (unit: ItemUnit) => {
    let t = by.get(unit);
    if (!t) by.set(unit, (t = { unit, cameIn: 0, wentOut: 0, net: 0, changes: 0, supplies: 0, stock: stock ? 0 : null }));
    return t;
  };
  for (const s of stock ?? []) {
    const t = get(s.unit);
    t.supplies += 1;
    t.stock = (t.stock ?? 0) + s.on_hand;
  }
  for (const m of moves) {
    const unit = unitOf(m.item_id);
    if (!unit || m.qty === 0) continue;
    const t = get(unit);
    if (m.qty > 0) t.cameIn += m.qty;
    else t.wentOut -= m.qty;
    t.changes += 1;
  }
  return ITEM_UNITS.flatMap((u) => {
    const t = by.get(u);
    if (!t) return [];
    return [{ ...t, cameIn: r2(t.cameIn), wentOut: r2(t.wentOut), net: r2(t.cameIn - t.wentOut), stock: t.stock === null ? null : r2(t.stock) }];
  });
}

/** The unit to show first: the one with the most changes (pieces on a tie), or the first there is. */
export function mainUnit(totals: UnitTotals[]): ItemUnit | null {
  if (!totals.length) return null;
  return [...totals].sort((a, b) => b.changes - a.changes || ITEM_UNITS.indexOf(a.unit) - ITEM_UNITS.indexOf(b.unit))[0].unit;
}
