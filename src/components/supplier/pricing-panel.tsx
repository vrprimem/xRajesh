"use client";

import { useMemo, useState, useTransition } from "react";
import { useToast } from "@/components/toast";
import { Card, buttonClass } from "@/components/ui";
import { matchesSearch } from "@/components/supplier/product-picker";
import { formatDate } from "@/lib/format";
import { priceWithGst, rateFromPrice } from "@/lib/invoice";
import { margin, pieceCost, rupees, type PriceRow } from "@/lib/pricing";
import type { RecipeLine } from "@/lib/supplies";
import { savePrice } from "@/server/actions/pricing";

type Tab = "product" | "item";
type Filter = "all" | "none" | "thin";

const UNIT: Record<string, string> = { pcs: "pc", kg: "kg", litre: "L", metre: "m" };
const chip = (on: boolean) => `flex h-9 shrink-0 items-center rounded-full border px-3.5 text-[13.5px] font-medium focus-ring ${on ? "border-ink bg-ink text-canvas" : "border-frame bg-surface text-ink"}`;

/**
 * The supplier's price list: what each product sells to VRPRIME for (a piece) and what each supply costs (a piece, kg or
 * litre), with GST. From these, what the supplies in a piece cost by its recipe and what is left on it. Only the
 * supplier's owner and VRPRIME's owner and admin get here. `demo`: the preview, which saves nothing.
 */
export function PricingPanel({
  supplierId,
  rows: start,
  recipes,
  cartons,
  demo = false,
}: {
  supplierId: string;
  rows: PriceRow[];
  recipes: RecipeLine[];
  /** Pieces in a carton, per product. */
  cartons: Record<string, number>;
  demo?: boolean;
}) {
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const [rows, setRows] = useState(start);
  const [tab, setTab] = useState<Tab>("product");
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [price, setPrice] = useState("");
  const [gst, setGst] = useState("");

  const items = useMemo(() => rows.filter((r) => r.kind === "item"), [rows]);
  const products = useMemo(() => rows.filter((r) => r.kind === "product"), [rows]);
  const costs = useMemo(() => new Map(products.map((p) => [p.id, pieceCost(p.id, cartons[p.id] ?? 1, recipes, items)])), [products, items, recipes, cartons]);

  const live = (tab === "product" ? products : items).filter((r) => r.active);
  const shown = live.filter((r) => {
    if (!matchesSearch(r.name, q)) return false;
    if (filter === "none") return r.price === null;
    if (filter === "thin") {
      const m = margin(r.price, costs.get(r.id)?.cost ?? null);
      return m !== null && (m.pct ?? 0) < 10;
    }
    return true;
  });
  const priced = (list: PriceRow[]) => list.filter((r) => r.active && r.price !== null).length;
  const margins = products.filter((p) => p.active).map((p) => margin(p.price, costs.get(p.id)?.cost ?? null)?.pct).filter((x): x is number => typeof x === "number");
  const avg = margins.length ? Math.round((margins.reduce((a, b) => a + b, 0) / margins.length) * 10) / 10 : null;

  // A product's price is typed and shown with GST, as on the seller's bills; the price list keeps the rate before GST,
  // which the bill adds GST to (the user, 2026-12-20). A supply's price stays as typed.
  const withGst = (r: PriceRow, n: number) => (r.kind === "product" ? priceWithGst(n, r.gst_pct ?? 0) : n);
  const open = (r: PriceRow) => {
    setEditing(r.id);
    setPrice(r.price === null ? "" : r.kind === "product" ? withGst(r, r.price).toFixed(2) : String(r.price));
    setGst(r.gst_pct === null ? "18" : String(r.gst_pct));
  };
  const save = (r: PriceRow) => {
    const typed = Number(price.replace(/,/g, ""));
    const g = Number(gst || 0);
    if (!price.trim() || !Number.isFinite(typed) || typed < 0) return toast.show("Enter the price: a number from 0", "bad");
    if (!Number.isFinite(g) || g < 0 || g > 40) return toast.show("GST is 0 to 40%", "bad");
    const p = r.kind === "product" ? rateFromPrice(typed, g) : typed;
    const apply = () => {
      setRows((all) => all.map((x) => (x.id === r.id ? { ...x, price: p, gst_pct: g, prev_price: x.price !== p && x.price !== null ? x.price : x.prev_price, prev_from: x.price !== p && x.price !== null ? x.from_day : x.prev_from, from_day: new Date().toISOString().slice(0, 10) } : x)));
      setEditing(null);
    };
    if (demo) return apply(), toast.show("Price saved (preview: not stored)", "ok");
    startTransition(async () => {
      const result = await savePrice(supplierId, { kind: r.kind, id: r.id, price: p, gst: g });
      toast.show(result.message, result.ok ? "ok" : "bad");
      if (result.ok) apply();
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-3 gap-2">
        {[
          { v: `${priced(products)}/${products.filter((p) => p.active).length}`, l: "products priced" },
          { v: `${priced(items)}/${items.filter((i) => i.active).length}`, l: "supplies priced" },
          { v: avg === null ? "–" : `${avg}%`, l: "avg. margin" },
        ].map((s) => (
          <div key={s.l} className="sp-card px-3 py-3">
            <p className="text-[22px] font-semibold tabular-nums text-ink">{s.v}</p>
            <p className="t-caption">{s.l}</p>
          </div>
        ))}
      </div>

      <Card className="g-pad">
        <div role="radiogroup" aria-label="Price list" className="vr-seg mb-3 w-full">
          {(["product", "item"] as const).map((t) => (
            <button key={t} type="button" role="radio" aria-checked={tab === t} onClick={() => (setTab(t), setFilter("all"), setEditing(null))} className="flex-1">
              {t === "product" ? "Products" : "Raw materials"}
            </button>
          ))}
        </div>
        <input type="search" className="input mb-2 w-full" placeholder={tab === "product" ? "Search a product" : "Search a supply"} aria-label="Search" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="mb-2 flex flex-wrap gap-2" role="group" aria-label="Filter prices">
          <button type="button" aria-pressed={filter === "all"} onClick={() => setFilter("all")} className={chip(filter === "all")}>
            All
          </button>
          <button type="button" aria-pressed={filter === "none"} onClick={() => setFilter("none")} className={chip(filter === "none")}>
            No price yet ({live.filter((r) => r.price === null).length})
          </button>
          {tab === "product" ? (
            <button type="button" aria-pressed={filter === "thin"} onClick={() => setFilter("thin")} className={chip(filter === "thin")}>
              Margin under 10%
            </button>
          ) : null}
        </div>

        {shown.length === 0 ? <p className="t-caption py-4">Nothing here.</p> : null}
        <ul className="divide-y divide-line-soft">
          {shown.map((r) => {
            const c = r.kind === "product" ? costs.get(r.id) : undefined;
            const m = c ? margin(r.price, c.cost) : null;
            const per = UNIT[r.unit] ?? r.unit;
            return (
              <li key={r.id} className="py-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-[15px] font-medium text-ink">{r.name}</p>
                    {r.kind === "product" ? (
                      <p className="t-caption tabular-nums">
                        Cost {c?.cost === null || c === undefined ? "– (no recipe)" : rupees(c.cost)}
                        {c?.missing.length ? ` · ${c.missing.length} ${c.missing.length === 1 ? "supply has" : "supplies have"} no price` : ""}
                        {m ? (
                          <>
                            {" · "}
                            <span className={m.amount < 0 ? "text-bad" : (m.pct ?? 0) < 10 ? "text-warn" : "text-ok"}>
                              left {rupees(m.amount)}
                              {m.pct === null ? "" : ` (${m.pct}%)`}
                            </span>
                          </>
                        ) : null}
                      </p>
                    ) : null}
                    {r.prev_price !== null && r.from_day ? (
                      <p className="t-caption tabular-nums">
                        was {r.kind === "product" ? `rate ${rupees(r.prev_price)}` : rupees(r.prev_price)} before {formatDate(r.from_day)}
                      </p>
                    ) : null}
                  </div>
                  <div className="text-right">
                    <p className={`text-[17px] font-semibold tabular-nums ${r.price === null ? "text-faint" : "text-ink"}`}>{r.price === null ? "No price" : rupees(withGst(r, r.price))}</p>
                    <p className="t-caption tabular-nums">
                      per {per}
                      {r.gst_pct !== null && r.price !== null ? (r.kind === "product" ? ` · with ${r.gst_pct}% GST` : ` · GST ${r.gst_pct}%`) : ""}
                    </p>
                    {r.kind === "product" && r.price !== null ? <p className="t-caption tabular-nums">rate ₹{r.price} before GST</p> : null}
                  </div>
                </div>
                {editing === r.id ? (
                  <form
                    noValidate
                    className="mt-2 flex flex-wrap items-center justify-end gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      save(r);
                    }}
                  >
                    <div className="relative">
                      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted">₹</span>
                      <input autoFocus className="input w-32 pl-7" inputMode="decimal" aria-label={r.kind === "product" ? `Price per ${per} with GST` : `Price per ${per}`} placeholder={r.kind === "product" ? "with GST" : `per ${per}`} value={price} onChange={(e) => setPrice(e.target.value.replace(/[^\d.,]/g, ""))} />
                    </div>
                    <div className="relative">
                      <input className="input w-24 pr-14" inputMode="decimal" aria-label="GST percent" value={gst} onChange={(e) => setGst(e.target.value.replace(/[^\d.]/g, ""))} />
                      <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[13px] text-muted">% GST</span>
                    </div>
                    {r.kind === "product" && Number(price.replace(/,/g, "")) > 0 && gst !== "" ? (
                      <span className="t-caption w-full text-right tabular-nums">
                        = rate ₹{rateFromPrice(Number(price.replace(/,/g, "")), Number(gst))} + {gst}% GST
                      </span>
                    ) : null}
                    <button type="submit" disabled={pending} className={buttonClass("primary")}>
                      {pending ? "Saving…" : "Save"}
                    </button>
                    <button type="button" onClick={() => setEditing(null)} className={buttonClass("ghost")}>
                      Cancel
                    </button>
                  </form>
                ) : (
                  <div className="mt-1.5 flex justify-end">
                    <button type="button" onClick={() => open(r)} className={buttonClass("row")}>
                      {r.price === null ? "Set price" : "Change"}
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        <p className="t-caption mt-3">A product&apos;s price is typed with GST, as on your bills: the GST is taken off and the rate before it is kept, so the bill comes back to the same price. Supplies are as typed. A change keeps the old price with its date, so bills can use the price of the day.</p>
      </Card>
    </div>
  );
}
