// Pricing: what each supply costs (per its unit) and what VRPRIME pays for each product (per piece), and from these what
// a piece costs to make by its recipe and what is left on it. Mirrors supabase/migrations/20261212100000_supplier_prices.sql.

import type { RecipeLine } from "./supplies.ts";

export type PriceRow = {
  kind: "item" | "product";
  id: string;
  name: string;
  unit: string;
  active: boolean;
  /** Today's price, before GST; null until one is set. */
  price: number | null;
  gst_pct: number | null;
  from_day: string | null;
  prev_price: number | null;
  prev_from: string | null;
};

const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));

/** The database's rows, numbers as numbers. */
export function readPriceRows(data: unknown): PriceRow[] {
  if (!Array.isArray(data)) return [];
  return data.map((r) => ({
    kind: r.kind === "product" ? "product" : "item",
    id: String(r.id),
    name: String(r.name ?? ""),
    unit: String(r.unit ?? "pcs"),
    active: r.active !== false,
    price: num(r.price),
    gst_pct: num(r.gst_pct),
    from_day: r.from_day ?? null,
    prev_price: num(r.prev_price),
    prev_from: r.prev_from ?? null,
  }));
}

export type PieceCost = {
  /** The cost of the supplies in one piece, by the recipe; null with no recipe. */
  cost: number | null;
  /** Supplies in the recipe with no price yet: the cost leaves them out. */
  missing: string[];
};

/**
 * What the supplies in one piece of a product cost: each recipe line per piece, or per carton shared over the pieces of
 * a carton. Supplies without a price are listed and left out.
 */
export function pieceCost(productId: string, unitsPerCarton: number, recipes: readonly RecipeLine[], items: readonly PriceRow[]): PieceCost {
  const lines = recipes.filter((r) => r.product_id === productId);
  if (!lines.length) return { cost: null, missing: [] };
  const byId = new Map(items.map((i) => [i.id, i]));
  let cost = 0;
  const missing: string[] = [];
  for (const l of lines) {
    const item = byId.get(l.item_id);
    if (!item || item.price === null) {
      missing.push(item?.name ?? "a supply");
      continue;
    }
    const perPiece = l.per === "carton" ? l.qty / Math.max(1, unitsPerCarton) : l.qty;
    cost += perPiece * item.price;
  }
  return { cost: Math.round(cost * 10000) / 10000, missing };
}

/** What is left on a piece: the price less the cost, and that as a share of the price. */
export function margin(price: number | null, cost: number | null): { amount: number; pct: number | null } | null {
  if (price === null || cost === null) return null;
  const amount = Math.round((price - cost) * 100) / 100;
  return { amount, pct: price > 0 ? Math.round((amount / price) * 1000) / 10 : null };
}

/** Rupees: "₹28", "₹2.40", "₹1,234.50", and small prices with up to 4 decimals ("₹0.0125"). */
export function rupees(n: number): string {
  const whole = Number.isInteger(n);
  const small = Math.abs(n) < 1 && n !== 0;
  return `₹${new Intl.NumberFormat("en-IN", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: small ? 4 : 2 }).format(n)}`;
}
