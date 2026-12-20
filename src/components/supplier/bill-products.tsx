"use client";

import { useState, useTransition } from "react";
import { useToast } from "@/components/toast";
import { Card, buttonClass } from "@/components/ui";
import { matchesSearch } from "@/components/supplier/product-picker";
import { billAs, GST_RATES, priceWithGst, rateFromPrice, type BillGroup, type ProductBill } from "@/lib/invoice";
import type { PriceRow } from "@/lib/pricing";
import { deleteBillGroup, saveBillGroup, saveProductBill } from "@/server/actions/invoices";
import { savePrice } from "@/server/actions/pricing";

type Product = { id: string; name: string; active: boolean };
type Row = { title: string; hsn: string; gst: string; rate: string };

const chip = (on: boolean) => `focus-ring h-9 shrink-0 rounded-full border px-3.5 text-[13.5px] font-medium tabular-nums ${on ? "border-ink bg-ink text-canvas" : "border-frame bg-surface text-ink"}`;
/** A product's row; `rate` is the price with GST, as the seller quotes it. */
const rowOf = (b: ProductBill | undefined, price?: number | null, gst?: number): Row => ({
  title: b?.bill_title ?? "",
  hsn: b?.hsn ?? "",
  gst: b?.gst_pct == null ? "" : String(b.gst_pct),
  rate: price == null ? "" : priceWithGst(price, gst ?? 0).toFixed(2),
});
const rateOk = (v: string) => /^\d{1,8}(\.\d{1,4})?$/.test(v.trim());
const money = (n: number) => `₹${new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(n)}`;
const todayIso = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

/**
 * How products appear on the bill. Bill names put several products on one line under one title, HSN and GST (e.g.
 * every 250 ml repellent as "Neem Oil Pest Repellent Spray (250Ml)"); a product not under one keeps its own name on the
 * bill, HSN and GST (else the GST of the Pricing page). `demo`: the preview, which saves nothing.
 */
export function BillProducts({
  supplierId,
  products,
  prices,
  groups,
  bill,
  onChange,
  onPrices,
  demo = false,
}: {
  supplierId: string;
  products: Product[];
  prices: PriceRow[];
  groups: BillGroup[];
  bill: Record<string, ProductBill>;
  onChange: (groups: BillGroup[], bill: Record<string, ProductBill>) => void;
  /** Rates saved here: the price list with them, as the Pricing page would have it. */
  onPrices: (prices: PriceRow[]) => void;
  demo?: boolean;
}) {
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const live = products.filter((p) => p.active || bill[p.id]);
  const gstOf = new Map(prices.filter((p) => p.kind === "product").map((p) => [p.id, p.gst_pct]));
  const rateOf = new Map(prices.filter((p) => p.kind === "product").map((p) => [p.id, p.price]));

  // The GST a product is billed at: its bill name's, else its own (as typed in its row), else the Pricing page's, else 18%.
  const gstFor = (id: string, row?: Row) => {
    const b = billAs(id, "", bill, groups, null);
    if (b.group) return b.group.gst_pct;
    if (row && row.gst !== "") return Number(row.gst);
    return b.gst_pct ?? gstOf.get(id) ?? 18;
  };
  // Prices are typed with GST, as the seller quotes them; the price list keeps the rate before GST (to 4 decimals) with
  // the GST it is billed at, so the bill comes back to the price typed. Saved from today, as on the Pricing page.
  type Rate = { rate: number; gst: number };
  const withRates = (rates: Map<string, Rate>) => {
    const day = todayIso();
    const known = new Set(prices.filter((p) => p.kind === "product").map((p) => p.id));
    const next = prices.map((p) =>
      p.kind === "product" && rates.has(p.id)
        ? { ...p, prev_price: p.from_day !== day ? p.price : p.prev_price, prev_from: p.from_day !== day ? p.from_day : p.prev_from, price: rates.get(p.id)!.rate, gst_pct: rates.get(p.id)!.gst, from_day: day }
        : p,
    );
    for (const [id, r] of rates) {
      if (!known.has(id)) next.push({ kind: "product", id, name: nameOf.get(id) ?? "", unit: "pcs", active: true, price: r.rate, gst_pct: r.gst, from_day: day, prev_price: null, prev_from: null });
    }
    return next;
  };
  const saveRates = async (rates: Map<string, Rate>) => {
    for (const [id, x] of rates) {
      const r = await savePrice(supplierId, { kind: "product", id, price: x.rate, gst: x.gst });
      if (!r.ok) return `${nameOf.get(id) ?? "A product"}: ${r.message}`;
    }
    return null;
  };
  const nameOf = new Map(products.map((p) => [p.id, p.name]));

  // The bill name being made ("new") or changed (its id), and its form.
  const [editing, setEditing] = useState<string | null>(null);
  const [form, setForm] = useState({ title: "", hsn: "", gst: "5", rate: "", products: [] as string[] });
  const [find, setFind] = useState("");
  const [removing, setRemoving] = useState<string | null>(null);
  const [rows, setRows] = useState<Record<string, Row>>(() => Object.fromEntries(products.map((p) => [p.id, rowOf(bill[p.id], rateOf.get(p.id), gstFor(p.id))])));

  const open = (g: BillGroup | null) => {
    setEditing(g ? g.id : "new");
    setForm(g ? { title: g.title, hsn: g.hsn, gst: String(g.gst_pct), rate: "", products: [...g.products] } : { title: "", hsn: "", gst: "5", rate: "", products: [] });
    setFind("");
    setRemoving(null);
  };

  const saveGroup = () => {
    const title = form.title.trim().replace(/\s+/g, " ");
    const hsn = form.hsn.trim();
    const gst = Number(form.gst);
    if (!title) return toast.show("Write the name for the bill", "bad");
    if (!/^[0-9]{4,8}$/.test(hsn)) return toast.show("An HSN code is 4 to 8 digits", "bad");
    if (form.gst === "" || !Number.isFinite(gst) || gst < 0 || gst > 40) return toast.show("Pick the GST %", "bad");
    if (!form.products.length) return toast.show("Tick the products billed under this name", "bad");
    if (form.rate.trim() && !rateOk(form.rate)) return toast.show("The price is a number, like 31.50", "bad");
    const rates = new Map<string, Rate>(form.rate.trim() ? form.products.map((p) => [p, { rate: rateFromPrice(Number(form.rate), gst), gst }] as const) : []);
    if (groups.some((g) => g.id !== editing && g.title.toLowerCase() === title.toLowerCase())) return toast.show(`There is already a bill name "${title}"`, "bad");
    const apply = (id: string) => {
      const next: Record<string, ProductBill> = {};
      for (const [pid, b] of Object.entries(bill)) next[pid] = b.group_id === id && !form.products.includes(pid) ? { ...b, group_id: null } : b;
      for (const pid of form.products) next[pid] = { ...(next[pid] ?? { bill_title: "", hsn: "", gst_pct: null }), group_id: id };
      const g: BillGroup = { id, title, hsn, gst_pct: gst, products: form.products };
      const others = groups.filter((x) => x.id !== id).map((x) => ({ ...x, products: x.products.filter((p) => !form.products.includes(p)) }));
      onChange([...others, g].sort((a, b) => a.title.localeCompare(b.title)), next);
      if (rates.size) {
        onPrices(withRates(rates));
        setRows((all) => ({ ...all, ...Object.fromEntries([...rates].map(([pid, r]) => [pid, { ...(all[pid] ?? rowOf(undefined)), rate: priceWithGst(r.rate, r.gst).toFixed(2) }])) }));
      }
      setEditing(null);
    };
    const id = editing === "new" ? null : editing;
    if (demo) return apply(id ?? `demo-g${groups.length + 1}`), toast.show("Bill name saved (preview: not stored)", "ok");
    startTransition(async () => {
      const r = await saveBillGroup(supplierId, id, { title, hsn, gst, products: form.products });
      if (!r.ok || !r.data) return toast.show(r.message, "bad");
      const bad = await saveRates(rates);
      if (bad) toast.show(`Bill name saved, but a rate wasn't: ${bad}`, "bad");
      else toast.show(rates.size ? `Bill name and ${rates.size} rates saved` : r.message, "ok");
      apply(r.data.id);
    });
  };

  const removeGroup = (g: BillGroup) => {
    const apply = () => {
      onChange(
        groups.filter((x) => x.id !== g.id),
        Object.fromEntries(Object.entries(bill).map(([pid, b]) => [pid, b.group_id === g.id ? { ...b, group_id: null } : b])),
      );
      setRemoving(null);
      setEditing(null);
    };
    if (demo) return apply(), toast.show("Bill name deleted (preview: not stored)", "ok");
    startTransition(async () => {
      const r = await deleteBillGroup(supplierId, g.id);
      toast.show(r.message, r.ok ? "ok" : "bad");
      if (r.ok) apply();
    });
  };

  const settingsChanged = (id: string) => {
    const a = rows[id] ?? rowOf(undefined);
    const b = rowOf(bill[id]);
    return a.title.trim() !== b.title || a.hsn.trim() !== b.hsn || a.gst !== b.gst;
  };
  const rateChanged = (id: string) => {
    const v = (rows[id]?.rate ?? "").trim();
    const now = rateOf.get(id);
    return v !== "" && (now == null || Number(v) !== priceWithGst(now, gstFor(id, rows[id])) || (gstOf.get(id) ?? null) !== gstFor(id, rows[id]));
  };
  const changed = live.filter((p) => settingsChanged(p.id) || rateChanged(p.id));

  const saveRows = () => {
    if (!changed.length) return toast.show("Nothing changed", "ok");
    const bad = changed.find((p) => (rows[p.id]?.hsn ?? "").trim() && !/^[0-9]{4,8}$/.test(rows[p.id].hsn.trim()));
    if (bad) return toast.show(`${bad.name}: an HSN code is 4 to 8 digits`, "bad");
    const badRate = changed.find((p) => (rows[p.id]?.rate ?? "").trim() && !rateOk(rows[p.id].rate));
    if (badRate) return toast.show(`${badRate.name}: the price is a number, like 31.50`, "bad");
    const rates = new Map<string, Rate>(
      changed.filter((p) => rateChanged(p.id)).map((p) => {
        const g = gstFor(p.id, rows[p.id]);
        return [p.id, { rate: rateFromPrice(Number(rows[p.id].rate), g), gst: g }] as const;
      }),
    );
    const settings = changed.filter((p) => settingsChanged(p.id));
    const next = { ...bill };
    for (const p of settings) {
      const r = rows[p.id];
      next[p.id] = { ...(bill[p.id] ?? { group_id: null }), bill_title: r.title.trim().replace(/\s+/g, " "), hsn: r.hsn.trim(), gst_pct: r.gst === "" ? null : Number(r.gst) };
    }
    const done = () => {
      onChange(groups, next);
      if (rates.size) onPrices(withRates(rates));
      toast.show(`${changed.length} saved${demo ? " (preview: not stored)" : ""}`, "ok");
    };
    if (demo) return done();
    startTransition(async () => {
      for (const p of settings) {
        const r = rows[p.id];
        const res = await saveProductBill(supplierId, p.id, { title: r.title, hsn: r.hsn, gst: r.gst === "" ? null : Number(r.gst) });
        if (!res.ok) return toast.show(`${p.name}: ${res.message}`, "bad");
      }
      const badSave = await saveRates(rates);
      if (badSave) return toast.show(badSave, "bad");
      done();
    });
  };

  const fillHsn = Object.values(rows).find((r) => r.hsn.trim())?.hsn.trim();
  const choosable = live.filter((p) => !find.trim() || matchesSearch(p.name, find)).sort((a, b) => a.name.localeCompare(b.name));

  return (
    <Card className="g-pad flex flex-col gap-5">
      <div>
        <p className="t-card-title">Products on the bill</p>
        <p className="t-caption">Put several products under one name on the bill, and set each product&apos;s name, HSN and GST. Used on new bills; bills already made don&apos;t change.</p>
      </div>

      <section aria-label="Bill names" className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[15px] font-semibold text-ink">Bill names</p>
          {editing !== "new" ? (
            <button type="button" onClick={() => open(null)} className={buttonClass("outline")}>
              + New bill name
            </button>
          ) : null}
        </div>
        <p className="t-caption">The products ticked are added up into one line on the bill, with this name, HSN and GST.</p>
        {groups.length === 0 && editing !== "new" ? <p className="t-caption py-2">No bill names yet.</p> : null}

        {[...groups, ...(editing === "new" ? [null] : [])].map((g) =>
          (g ? editing === g.id : editing === "new") ? (
            <form
              key={g?.id ?? "new"}
              noValidate
              className="flex flex-col gap-3 rounded-xl border border-ink/40 p-3"
              onSubmit={(e) => {
                e.preventDefault();
                saveGroup();
              }}
            >
              <label className="flex flex-col gap-1">
                <span className="text-[14px] font-semibold text-ink">Name on the bill</span>
                <input autoFocus className="input" maxLength={120} placeholder="Neem Oil Pest Repellent Spray (250Ml)" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
              </label>
              <div className="flex flex-wrap items-end gap-3">
                <label className="flex w-36 flex-col gap-1">
                  <span className="text-[14px] font-semibold text-ink">HSN</span>
                  <input className="input tabular-nums" inputMode="numeric" maxLength={8} placeholder="15159020" value={form.hsn} onChange={(e) => setForm({ ...form, hsn: e.target.value.replace(/\D/g, "") })} />
                </label>
                <div className="flex flex-col gap-1">
                  <span className="text-[14px] font-semibold text-ink">GST</span>
                  <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="GST">
                    {GST_RATES.map((r) => (
                      <button key={r} type="button" role="radio" aria-checked={form.gst === String(r)} onClick={() => setForm({ ...form, gst: String(r) })} className={chip(form.gst === String(r))}>
                        {r}%
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <label className="flex max-w-md flex-col gap-1">
                <span className="text-[14px] font-semibold text-ink">
                  Price for every product ticked, with GST <span className="font-normal text-muted">(optional)</span>
                </span>
                <span className="flex items-center gap-2">
                  <span className="text-[15px] text-muted">₹</span>
                  <input className="input w-36 tabular-nums" inputMode="decimal" placeholder="31.50" value={form.rate} onChange={(e) => setForm({ ...form, rate: e.target.value.replace(/[^\d.]/g, "") })} />
                  <span className="t-caption tabular-nums">
                    {rateOk(form.rate) && form.gst !== "" ? `a piece = ₹${rateFromPrice(Number(form.rate), Number(form.gst))} + ${form.gst}% GST` : "a piece, with GST"}
                  </span>
                </span>
                <span className="t-caption">Leave it empty to keep each product&apos;s own price. The rate before GST is worked out and kept; a new price counts from today, as on the Pricing page.</span>
              </label>
              <div className="flex flex-col gap-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[14px] font-semibold text-ink">
                    Products under this name <span className="font-normal text-muted">· {form.products.length} ticked</span>
                  </span>
                  <input type="search" className="input h-9 w-48" placeholder="Find a product" aria-label="Find a product" value={find} onChange={(e) => setFind(e.target.value)} />
                </div>
                <ul className="max-h-80 divide-y divide-line-soft overflow-y-auto rounded-xl border border-line-soft">
                  {choosable.map((p) => {
                    const on = form.products.includes(p.id);
                    const elsewhere = groups.find((x) => x.id !== g?.id && x.products.includes(p.id));
                    return (
                      <li key={p.id}>
                        <label className="flex cursor-pointer items-center gap-3 px-3 py-2">
                          <input
                            type="checkbox"
                            className="size-4 accent-[var(--color-ink)]"
                            checked={on}
                            onChange={() => setForm({ ...form, products: on ? form.products.filter((x) => x !== p.id) : [...form.products, p.id] })}
                          />
                          <span className="min-w-0 flex-1 text-[14.5px] text-ink">{p.name}</span>
                          {elsewhere ? <span className={`t-caption text-right ${on ? "font-semibold text-warn" : ""}`}>{on ? "moves from" : "now under"} {elsewhere.title}</span> : null}
                        </label>
                      </li>
                    );
                  })}
                  {choosable.length === 0 ? <li className="t-caption px-3 py-3">No product matches.</li> : null}
                </ul>
              </div>
              <div className="flex flex-wrap justify-end gap-2">
                <button type="button" onClick={() => setEditing(null)} className={buttonClass("ghost")}>
                  Cancel
                </button>
                <button type="submit" disabled={pending} className={buttonClass("primary")}>
                  {pending ? "Saving…" : "Save bill name"}
                </button>
              </div>
            </form>
          ) : g ? (
            <div key={g.id} className="rounded-xl border border-line-soft p-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[15px] font-semibold text-ink">{g.title}</p>
                  <p className="t-caption tabular-nums">
                    HSN {g.hsn} · GST {g.gst_pct}% · {g.products.length} {g.products.length === 1 ? "product" : "products"}
                  </p>
                  {(() => {
                    const rs = g.products.map((p) => rateOf.get(p)).filter((r): r is number => r != null);
                    const none = g.products.length - rs.length;
                    const lo = Math.min(...rs);
                    const hi = Math.max(...rs);
                    return (
                      <p className="t-caption tabular-nums">
                        {rs.length ? (
                          lo === hi ? (
                            `Price ${money(priceWithGst(lo, g.gst_pct))} with GST · rate ${money(lo)} + ${g.gst_pct}%`
                          ) : (
                            <span className="font-semibold text-warn">
                              Prices differ: {money(priceWithGst(lo, g.gst_pct))} to {money(priceWithGst(hi, g.gst_pct))} (one bill line for each)
                            </span>
                          )
                        ) : null}
                        {none ? <span className="font-semibold text-bad">{rs.length ? " · " : ""}No price for {none}</span> : null}
                      </p>
                    );
                  })()}
                </div>
                {removing === g.id ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="t-caption">Delete? Its products go back to their own names.</span>
                    <button type="button" onClick={() => setRemoving(null)} className={buttonClass("ghost")}>
                      Back
                    </button>
                    <button type="button" disabled={pending} onClick={() => removeGroup(g)} className={buttonClass("danger")}>
                      Delete
                    </button>
                  </div>
                ) : (
                  <div className="flex gap-2">
                    <button type="button" onClick={() => open(g)} className={buttonClass("row")}>
                      Edit
                    </button>
                    <button type="button" onClick={() => setRemoving(g.id)} className={buttonClass("ghost")}>
                      Delete
                    </button>
                  </div>
                )}
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {g.products.map((pid) => (
                  <span key={pid} className="rounded-full border border-line-soft bg-surface px-2.5 py-0.5 text-[12.5px] text-muted">
                    {nameOf.get(pid) ?? "Removed product"}
                  </span>
                ))}
              </div>
            </div>
          ) : null,
        )}
      </section>

      <section aria-label="Each product" className="flex flex-col gap-2">
        <p className="text-[15px] font-semibold text-ink">Each product</p>
        <p className="t-caption">Type the price a piece with GST, as on your bills; the rate before GST is worked out next to it and kept in the price list, from today. A product under a bill name uses that name&apos;s HSN and GST. The others: leave the name empty to bill it by its own name; leave GST empty to use the Pricing page&apos;s GST.</p>
        <ul className="divide-y divide-line-soft">
          {[...live]
            .sort((a, b) => a.name.localeCompare(b.name))
            .map((p) => {
              const as = billAs(p.id, p.name, bill, groups, gstOf.get(p.id));
              const r = rows[p.id] ?? rowOf(undefined);
              return (
                <li key={p.id} className="flex flex-col gap-2 py-3 min-[760px]:flex-row min-[760px]:items-center">
                  <div className="min-w-0 min-[760px]:w-52 min-[760px]:shrink-0">
                    <p className="text-[14.5px] font-medium text-ink">{p.name}</p>
                    {!p.active ? <p className="t-caption">no longer made</p> : null}
                  </div>
                  <label className="order-last flex flex-col gap-0.5 min-[760px]:w-40 min-[760px]:shrink-0">
                    <span className="flex items-center gap-1.5">
                      <span className="text-[14px] text-muted">₹</span>
                      <input
                        className={`input w-full tabular-nums ${!r.rate.trim() ? "border-warn" : rateChanged(p.id) ? "border-ink" : ""}`}
                        inputMode="decimal"
                        placeholder="Price"
                        aria-label={`Price for ${p.name}, a piece with GST`}
                        value={r.rate}
                        onChange={(e) => setRows({ ...rows, [p.id]: { ...r, rate: e.target.value.replace(/[^\d.]/g, "") } })}
                      />
                    </span>
                    <span className="t-caption text-right text-[12px] tabular-nums">
                      {rateOk(r.rate) ? `= ₹${rateFromPrice(Number(r.rate), gstFor(p.id, r))} + ${gstFor(p.id, r)}% GST` : "with GST"}
                    </span>
                  </label>
                  {as.group ? (
                    <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2 rounded-lg bg-surface px-3 py-2">
                      <span className="text-[14px] text-ink">
                        Under <b>{as.group.title}</b>
                      </span>
                      <span className="t-caption tabular-nums">
                        HSN {as.hsn} · GST {as.gst_pct}%
                      </span>
                    </div>
                  ) : (
                    <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_6.5rem_9.5rem] gap-2">
                      <input
                        className="input min-w-0"
                        maxLength={120}
                        placeholder={p.name}
                        aria-label={`Name on the bill for ${p.name}`}
                        value={r.title}
                        onChange={(e) => setRows({ ...rows, [p.id]: { ...r, title: e.target.value } })}
                      />
                      <input
                        className={`input tabular-nums ${!r.hsn.trim() ? "border-warn" : ""}`}
                        inputMode="numeric"
                        maxLength={8}
                        placeholder="HSN"
                        aria-label={`HSN for ${p.name}`}
                        value={r.hsn}
                        onChange={(e) => setRows({ ...rows, [p.id]: { ...r, hsn: e.target.value.replace(/\D/g, "") } })}
                      />
                      <select className="input" aria-label={`GST for ${p.name}`} value={r.gst} onChange={(e) => setRows({ ...rows, [p.id]: { ...r, gst: e.target.value } })}>
                        <option value="">{gstOf.get(p.id) != null ? `${gstOf.get(p.id)}% (Pricing)` : "GST?"}</option>
                        {GST_RATES.map((g) => (
                          <option key={g} value={String(g)}>
                            {g}%
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </li>
              );
            })}
        </ul>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {fillHsn && live.some((p) => !billAs(p.id, p.name, bill, groups, null).group && !(rows[p.id]?.hsn ?? "").trim()) ? (
            <button
              type="button"
              onClick={() => setRows(Object.fromEntries(Object.entries(rows).map(([id, r]) => [id, r.hsn.trim() || billAs(id, "", bill, groups, null).group ? r : { ...r, hsn: fillHsn }])))}
              className={buttonClass("ghost")}
            >
              Fill empty HSN with {fillHsn}
            </button>
          ) : null}
          <button type="button" disabled={pending} onClick={saveRows} className={buttonClass(changed.length ? "primary" : "outline")}>
            {pending ? "Saving…" : changed.length ? `Save ${changed.length} ${changed.length === 1 ? "change" : "changes"}` : "Save changes"}
          </button>
        </div>
      </section>
    </Card>
  );
}
