"use client";

import { useState, useTransition } from "react";
import { useToast } from "@/components/toast";
import { Card, buttonClass } from "@/components/ui";
import { matchesSearch } from "@/components/supplier/product-picker";
import { billAs, GST_RATES, type BillGroup, type ProductBill } from "@/lib/invoice";
import type { PriceRow } from "@/lib/pricing";
import { deleteBillGroup, saveBillGroup, saveProductBill } from "@/server/actions/invoices";

type Product = { id: string; name: string; active: boolean };
type Row = { title: string; hsn: string; gst: string };

const chip = (on: boolean) => `focus-ring h-9 shrink-0 rounded-full border px-3.5 text-[13.5px] font-medium tabular-nums ${on ? "border-ink bg-ink text-canvas" : "border-frame bg-surface text-ink"}`;
const rowOf = (b: ProductBill | undefined): Row => ({ title: b?.bill_title ?? "", hsn: b?.hsn ?? "", gst: b?.gst_pct == null ? "" : String(b.gst_pct) });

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
  demo = false,
}: {
  supplierId: string;
  products: Product[];
  prices: PriceRow[];
  groups: BillGroup[];
  bill: Record<string, ProductBill>;
  onChange: (groups: BillGroup[], bill: Record<string, ProductBill>) => void;
  demo?: boolean;
}) {
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const live = products.filter((p) => p.active || bill[p.id]);
  const gstOf = new Map(prices.filter((p) => p.kind === "product").map((p) => [p.id, p.gst_pct]));
  const nameOf = new Map(products.map((p) => [p.id, p.name]));

  // The bill name being made ("new") or changed (its id), and its form.
  const [editing, setEditing] = useState<string | null>(null);
  const [form, setForm] = useState({ title: "", hsn: "", gst: "5", products: [] as string[] });
  const [find, setFind] = useState("");
  const [removing, setRemoving] = useState<string | null>(null);
  const [rows, setRows] = useState<Record<string, Row>>(() => Object.fromEntries(products.map((p) => [p.id, rowOf(bill[p.id])])));

  const open = (g: BillGroup | null) => {
    setEditing(g ? g.id : "new");
    setForm(g ? { title: g.title, hsn: g.hsn, gst: String(g.gst_pct), products: [...g.products] } : { title: "", hsn: "", gst: "5", products: [] });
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
    if (groups.some((g) => g.id !== editing && g.title.toLowerCase() === title.toLowerCase())) return toast.show(`There is already a bill name "${title}"`, "bad");
    const apply = (id: string) => {
      const next: Record<string, ProductBill> = {};
      for (const [pid, b] of Object.entries(bill)) next[pid] = b.group_id === id && !form.products.includes(pid) ? { ...b, group_id: null } : b;
      for (const pid of form.products) next[pid] = { ...(next[pid] ?? { bill_title: "", hsn: "", gst_pct: null }), group_id: id };
      const g: BillGroup = { id, title, hsn, gst_pct: gst, products: form.products };
      const others = groups.filter((x) => x.id !== id).map((x) => ({ ...x, products: x.products.filter((p) => !form.products.includes(p)) }));
      onChange([...others, g].sort((a, b) => a.title.localeCompare(b.title)), next);
      setEditing(null);
    };
    const id = editing === "new" ? null : editing;
    if (demo) return apply(id ?? `demo-g${groups.length + 1}`), toast.show("Bill name saved (preview: not stored)", "ok");
    startTransition(async () => {
      const r = await saveBillGroup(supplierId, id, { title, hsn, gst, products: form.products });
      toast.show(r.message, r.ok ? "ok" : "bad");
      if (r.ok && r.data) apply(r.data.id);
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

  const changed = live.filter((p) => {
    const a = rows[p.id] ?? rowOf(undefined);
    const b = rowOf(bill[p.id]);
    return a.title.trim() !== b.title || a.hsn.trim() !== b.hsn || a.gst !== b.gst;
  });

  const saveRows = () => {
    if (!changed.length) return toast.show("Nothing changed", "ok");
    const bad = changed.find((p) => (rows[p.id]?.hsn ?? "").trim() && !/^[0-9]{4,8}$/.test(rows[p.id].hsn.trim()));
    if (bad) return toast.show(`${bad.name}: an HSN code is 4 to 8 digits`, "bad");
    const next = { ...bill };
    for (const p of changed) {
      const r = rows[p.id];
      next[p.id] = { ...(bill[p.id] ?? { group_id: null }), bill_title: r.title.trim().replace(/\s+/g, " "), hsn: r.hsn.trim(), gst_pct: r.gst === "" ? null : Number(r.gst) };
    }
    if (demo) return onChange(groups, next), toast.show(`${changed.length} saved (preview: not stored)`, "ok");
    startTransition(async () => {
      for (const p of changed) {
        const r = rows[p.id];
        const res = await saveProductBill(supplierId, p.id, { title: r.title, hsn: r.hsn, gst: r.gst === "" ? null : Number(r.gst) });
        if (!res.ok) return toast.show(`${p.name}: ${res.message}`, "bad");
      }
      onChange(groups, next);
      toast.show(`${changed.length} saved`, "ok");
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
        <p className="t-caption">A product under a bill name uses that name&apos;s HSN and GST. The others: leave the name empty to bill it by its own name; leave GST empty to use the Pricing page&apos;s GST.</p>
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
