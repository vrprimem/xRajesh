"use client";

import { useMemo, useState, useTransition } from "react";
import { useToast } from "@/components/toast";
import { Card, buttonClass } from "@/components/ui";
import { formatDate } from "@/lib/format";
import { BillProducts } from "@/components/supplier/bill-products";
import { BILL_FIELDS, billAs, billLines, priceWithGst, detailsMissing, gstinState, gstinStatus, inr, invoiceSums, readyToBill, type BillDetails, type BillGroup, type Invoice, type ProductBill } from "@/lib/invoice";
import type { PriceRow } from "@/lib/pricing";
import { cancelInvoice, makeInvoice, saveBillDetails } from "@/server/actions/invoices";
import { dispatchName, seriesCode } from "@/lib/series";

/** A dispatch as the bill screen needs it: its cartons with their state. */
export type BillDispatch = {
  id: string;
  number: number;
  /** Its challan number, filled in when its bill is made. */
  challan_no?: number | null;
  status: string;
  closed_at: string | null;
  /** Its cartons, or a row for each kind of carton with how many (`n`). */
  cartons: { product_id: string; status: string; units: number; n?: number }[];
};

type Product = { id: string; name: string; active: boolean };

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }) : "");
const rs = (n: number) => `₹${inr(n)}`;
const pcs = (n: number) => new Intl.NumberFormat("en-IN").format(n);

/** The products a dispatch sent: pieces and cartons each, from its loaded cartons. */
function sent(d: BillDispatch, names: Map<string, string>) {
  const by = new Map<string, { product_id: string; product: string; qty: number; cartons: number }>();
  for (const c of d.cartons) {
    if (c.status !== "loaded") continue;
    const l = by.get(c.product_id) ?? { product_id: c.product_id, product: names.get(c.product_id) ?? "Unknown product", qty: 0, cartons: 0 };
    const n = c.n ?? 1;
    l.qty += c.units * n;
    l.cartons += n;
    by.set(c.product_id, l);
  }
  return [...by.values()];
}

/**
 * Tax invoices: dispatches that have left and wait for a bill, the bills made (open, download, cancel), and the bill
 * details and HSN codes a bill needs. The supplier's owner and VRPRIME's owner and admin only. `base` is where a bill's
 * PDF is (`${base}/${id}/pdf`). `demo`: the preview, which saves nothing.
 */
export function InvoicePanel({
  supplierId,
  base,
  details: startDetails,
  groups: startGroups,
  bill: startBill,
  invoices: startInvoices,
  dispatches,
  products,
  prices: startPrices,
  demo = false,
}: {
  supplierId: string;
  base: string;
  details: BillDetails;
  groups: BillGroup[];
  bill: Record<string, ProductBill>;
  invoices: Invoice[];
  dispatches: BillDispatch[];
  products: Product[];
  prices: PriceRow[];
  demo?: boolean;
}) {
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const [details, setDetails] = useState(startDetails);
  const [draft, setDraft] = useState(startDetails);
  const [groups, setGroups] = useState(startGroups);
  const [bill, setBill] = useState(startBill);
  const [challan, setChallan] = useState("");
  const [prices, setPrices] = useState(startPrices);
  const [invoices, setInvoices] = useState(startInvoices);
  const [asking, setAsking] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const missing = detailsMissing(details);
  const [showDetails, setShowDetails] = useState(missing.length > 0);

  const names = useMemo(() => new Map(products.map((p) => [p.id, p.name])), [products]);
  const priceOf = useMemo(() => new Map(prices.filter((p) => p.kind === "product").map((p) => [p.id, p])), [prices]);
  const ready = readyToBill(dispatches, invoices);
  const live = products.filter((p) => p.active);
  const noHsn = live.filter((p) => !billAs(p.id, p.name, bill, groups, null).hsn);
  const noGst = live.filter((p) => billAs(p.id, p.name, bill, groups, priceOf.get(p.id)?.gst_pct).gst_pct == null);
  const linesOf = (d: BillDispatch) => billLines(sent(d, names), bill, groups, (id) => priceOf.get(id));
  const interstate = details.seller_gstin.slice(0, 2) !== details.buyer_gstin.slice(0, 2);
  const noPrice = live.filter((p) => priceOf.get(p.id)?.price == null);
  const issued = invoices.filter((i) => i.status === "issued");
  const month = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }).slice(0, 7);
  const monthTotal = issued.filter((i) => i.invoice_day.startsWith(month)).reduce((n, i) => n + i.total, 0);

  const run = (fn: () => Promise<{ ok: boolean; message: string }>, after: () => void) =>
    startTransition(async () => {
      const r = await fn();
      toast.show(r.message, r.ok ? "ok" : "bad");
      if (r.ok) after();
    });

  const saveDetails = () => {
    for (const [k, label] of [["seller_gstin", "Your GSTIN"], ["buyer_gstin", "The buyer's GSTIN"]] as const) {
      if (gstinStatus(draft[k]) === "bad") return toast.show(`${label} is not a GSTIN: 15 letters and numbers, like 27ABCDE1234F1Z5`, "bad");
    }
    const clean = Object.fromEntries(BILL_FIELDS.map((k) => [k, k.endsWith("gstin") || k === "bank_ifsc" || k === "prefix" ? draft[k].trim().toUpperCase() : draft[k].trim()])) as BillDetails;
    const done = () => (setDetails(clean), setDraft(clean), setShowDetails(detailsMissing(clean).length > 0));
    if (demo) return done(), toast.show("Bill details saved (preview: not stored)", "ok");
    run(() => saveBillDetails(supplierId, clean), done);
  };

  const make = (d: BillDispatch) => {
    const challanNo = challan.trim();
    if (!challanNo) return toast.show("Write the challan number of this dispatch", "bad");
    if (demo) {
      const { lines } = linesOf(d);
      const seq = invoices.length + 1;
      const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
      const inv: Invoice = {
        id: `demo-${seq}`,
        dispatch_id: d.id,
        dispatch_number: d.number,
        challan_no: challanNo,
        invoice_no: `${details.prefix}/26-27/${String(seq).padStart(3, "0")}`,
        invoice_day: today,
        sent_day: day(d.closed_at) || today,
        parties: details,
        interstate,
        ...invoiceSums(lines, interstate),
        status: "issued",
        cancel_reason: null,
        created_at: new Date().toISOString(),
        lines,
      };
      setInvoices((all) => [inv, ...all]);
      setAsking(null);
      setChallan("");
      return toast.show(`Bill ${inv.invoice_no} made (preview: not stored)`, "ok");
    }
    run(() => makeInvoice(supplierId, d.id, challanNo), () => {
      setAsking(null);
      setChallan("");
      // The page reloads with the new bill from the database.
    });
  };

  const cancel = (inv: Invoice) => {
    const why = reason.trim();
    if (!why) return toast.show("Write why the bill is cancelled", "bad");
    const done = () => {
      setInvoices((all) => all.map((x) => (x.id === inv.id ? { ...x, status: "cancelled", cancel_reason: why } : x)));
      setCancelling(null);
      setReason("");
    };
    if (demo) return done(), toast.show("Bill cancelled (preview: not stored)", "ok");
    run(() => cancelInvoice(supplierId, inv.id, why), done);
  };

  const field = (k: keyof BillDetails, label: string, opts: { placeholder?: string; area?: boolean; caps?: boolean; hint?: string } = {}) => {
    const g = k.endsWith("gstin") ? gstinStatus(draft[k]) : null;
    return (
      <label className="flex flex-col gap-1">
        <span className="text-[14px] font-semibold text-ink">{label}</span>
        {opts.area ? (
          <textarea className="input h-auto min-h-[64px] py-2" rows={2} placeholder={opts.placeholder} value={draft[k]} onChange={(e) => setDraft({ ...draft, [k]: e.target.value })} />
        ) : (
          <input className={`input ${opts.caps ? "uppercase" : ""}`} placeholder={opts.placeholder} value={draft[k]} onChange={(e) => setDraft({ ...draft, [k]: e.target.value })} />
        )}
        {g === "bad" ? (
          <span className="t-caption font-semibold text-bad">Not a GSTIN yet: 15 letters and numbers</span>
        ) : g === "check" ? (
          <span className="t-caption font-semibold text-warn">Check it once: the last letter doesn&apos;t match. {gstinState(draft[k])}</span>
        ) : g === "ok" ? (
          <span className="t-caption text-ok">{gstinState(draft[k])}</span>
        ) : opts.hint ? (
          <span className="t-caption">{opts.hint}</span>
        ) : null}
      </label>
    );
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-3 gap-2">
        {[
          { v: String(ready.length), l: "waiting for a bill" },
          { v: String(issued.length), l: "bills made" },
          { v: monthTotal ? rs(Math.round(monthTotal)).replace(".00", "") : "–", l: "billed this month" },
        ].map((s) => (
          <div key={s.l} className="sp-card px-3 py-3">
            <p className="text-[20px] font-semibold tabular-nums text-ink">{s.v}</p>
            <p className="t-caption">{s.l}</p>
          </div>
        ))}
      </div>

      {missing.length || noHsn.length || noGst.length || noPrice.length ? (
        <Card className="g-pad border-warn">
          <p className="t-card-title">Still needed for bills</p>
          <ul className="t-caption mt-1 list-disc pl-5">
            {missing.length ? <li>Bill details: add {missing.join(", ")}.</li> : null}
            {noHsn.length ? <li>HSN code missing for {noHsn.length} {noHsn.length === 1 ? "product" : "products"} (Products on the bill, below).</li> : null}
            {noGst.length ? <li>GST % missing for {noGst.length} {noGst.length === 1 ? "product" : "products"} (below, or on the Pricing page).</li> : null}
            {noPrice.length ? <li>Rate missing for {noPrice.length} {noPrice.length === 1 ? "product" : "products"}: fill it in Products on the bill (below) or on the Pricing page.</li> : null}
          </ul>
        </Card>
      ) : null}

      <Card className="g-pad">
        <p className="t-card-title">Waiting for a bill</p>
        <p className="t-caption">Dispatches that have left. The bill uses each product&apos;s price on the day the dispatch left, and the names on the bill set below.</p>
        {ready.length === 0 ? <p className="t-caption py-4">Every dispatch that left has a bill.</p> : null}
        <ul className="mt-2 divide-y divide-line-soft">
          {ready.map((d) => {
            const lines = sent(d, names);
            const onBill = linesOf(d);
            const noPrice = onBill.missing.price;
            const noCode = onBill.missing.hsn;
            const noTax = onBill.missing.gst;
            const about = invoiceSums(onBill.lines, interstate).total;
            const blocked = noPrice.length > 0 || noCode.length > 0 || noTax.length > 0 || missing.length > 0;
            return (
              <li key={d.id} className="py-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[15px] font-medium text-ink">{dispatchName(d)}</p>
                    <p className="t-caption tabular-nums">
                      {d.closed_at ? `Sent ${formatDate(day(d.closed_at))} · ` : ""}
                      {pcs(lines.reduce((n, l) => n + l.cartons, 0))} cartons · {pcs(lines.reduce((n, l) => n + l.qty, 0))} pcs · {lines.length} {lines.length === 1 ? "product" : "products"}
                    </p>
                    {noPrice.length ? <p className="t-caption font-semibold text-bad">No price: {noPrice.join(", ")}</p> : null}
                    {noCode.length ? <p className="t-caption font-semibold text-bad">No HSN: {noCode.join(", ")}</p> : null}
                    {noTax.length ? <p className="t-caption font-semibold text-bad">No GST %: {noTax.join(", ")}</p> : null}
                  </div>
                  <div className="text-right">
                    <p className="text-[17px] font-semibold tabular-nums text-ink">{noPrice.length ? "–" : `about ${rs(about).replace(".00", "")}`}</p>
                    <p className="t-caption">with GST</p>
                  </div>
                </div>
                {asking === d.id ? (
                  <form
                    noValidate
                    className="mt-2 flex flex-col gap-3 rounded-xl border border-frame p-3"
                    onSubmit={(e) => {
                      e.preventDefault();
                      make(d);
                    }}
                  >
                    <p className="text-[14px] font-semibold text-ink">On the bill for {dispatchName(d)}</p>
                    <ul className="divide-y divide-line-soft rounded-lg border border-line-soft">
                      {onBill.lines.map((l) => (
                        <li key={l.line_no} className="flex items-start justify-between gap-3 px-3 py-2">
                          <div className="min-w-0">
                            <p className="text-[14px] font-medium text-ink">{l.product}</p>
                            <p className="t-caption tabular-nums">
                              HSN {l.hsn} · {pcs(l.qty)} pcs × {rs(priceWithGst(l.rate, l.gst_pct))} with GST (rate {rs(l.rate)} + {l.gst_pct}%)
                            </p>
                            {(l.parts?.length ?? 0) > 1 ? <p className="t-caption">Adds up: {l.parts!.map((p) => `${p.product} ${pcs(p.qty)}`).join(" · ")}</p> : null}
                          </div>
                          <p className="text-[14px] font-semibold tabular-nums text-ink">{rs(l.amount)}</p>
                        </li>
                      ))}
                    </ul>
                    {d.challan_no ? (
                      <p className="text-[14px] text-ink">
                        Bill no. and challan no.: <b>{seriesCode(d.challan_no)}</b>, the same as the dispatch. It can&apos;t be changed later, only cancelled.
                      </p>
                    ) : (
                      <>
                        <label className="flex flex-col gap-1">
                          <span className="text-[14px] font-semibold text-ink">Challan no. of this dispatch</span>
                          <input autoFocus className="input max-w-xs" maxLength={60} placeholder="e.g. 1042" value={challan} onChange={(e) => setChallan(e.target.value)} />
                          <span className="t-caption">Printed on the bill next to the dispatch, so the bill and the challan match.</span>
                        </label>
                        <p className="t-caption">The bill gets the next number and can&apos;t be changed later, only cancelled.</p>
                      </>
                    )}
                    <div className="flex justify-end gap-2">
                      <button type="button" onClick={() => (setAsking(null), setChallan(""))} className={buttonClass("ghost")}>
                        Back
                      </button>
                      <button type="submit" disabled={pending || !challan.trim()} className={buttonClass("primary")}>
                        {pending ? "Making…" : "Make the bill"}
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="mt-1.5 flex justify-end">
                    <button
                      type="button"
                      onClick={() => (blocked ? toast.show(missing.length ? `Add ${missing.join(", ")} in the bill details first` : "Add the missing price, HSN or GST first", "bad") : (setAsking(d.id), setChallan(d.challan_no ? seriesCode(d.challan_no) : "")))}
                      className={buttonClass(blocked ? "row" : "primary")}
                    >
                      Make bill
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </Card>

      <Card className="g-pad">
        <p className="t-card-title">Bills</p>
        {invoices.length === 0 ? <p className="t-caption py-4">No bills yet.</p> : null}
        <ul className="mt-2 divide-y divide-line-soft">
          {invoices.map((inv) => (
            <li key={inv.id} className="py-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className={`text-[15px] font-medium ${inv.status === "cancelled" ? "text-muted line-through" : "text-ink"}`}>{inv.invoice_no}</p>
                  <p className="t-caption tabular-nums">
                    {formatDate(inv.invoice_day)} · {inv.challan_no && inv.invoice_no.startsWith(inv.challan_no) ? `dispatch no. ${inv.dispatch_number}` : `dispatch ${inv.dispatch_number}${inv.challan_no ? ` · challan ${inv.challan_no}` : ""}`} · {inv.interstate ? "IGST" : "CGST + SGST"}
                  </p>
                  {inv.status === "cancelled" ? <p className="t-caption font-semibold text-bad">Cancelled: {inv.cancel_reason}</p> : null}
                </div>
                <div className="text-right">
                  <p className={`text-[17px] font-semibold tabular-nums ${inv.status === "cancelled" ? "text-muted" : "text-ink"}`}>{rs(inv.total).replace(".00", "")}</p>
                  <p className="t-caption tabular-nums">GST {rs(inv.cgst + inv.sgst + inv.igst)}</p>
                </div>
              </div>
              {cancelling === inv.id ? (
                <form
                  noValidate
                  className="mt-2 flex flex-wrap items-center justify-end gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    cancel(inv);
                  }}
                >
                  <input autoFocus className="input min-w-0 flex-1" maxLength={200} placeholder="Why? (wrong rate, wrong quantity…)" aria-label="Why the bill is cancelled" value={reason} onChange={(e) => setReason(e.target.value)} />
                  <button type="button" onClick={() => (setCancelling(null), setReason(""))} className={buttonClass("ghost")}>
                    Back
                  </button>
                  <button type="submit" disabled={pending} className={buttonClass("danger")}>
                    {pending ? "Cancelling…" : "Cancel bill"}
                  </button>
                </form>
              ) : (
                <div className="mt-1.5 flex flex-wrap justify-end gap-2">
                  <a href={demo ? "/dev/supplier/invoice?inline=1" : `${base}/${inv.id}/pdf?inline=1`} target="_blank" rel="noreferrer" className={buttonClass("row")}>
                    Open
                  </a>
                  <a href={demo ? "/dev/supplier/invoice" : `${base}/${inv.id}/pdf`} download className={buttonClass("row")}>
                    Download PDF
                  </a>
                  {inv.status === "issued" ? (
                    <button type="button" onClick={() => (setCancelling(inv.id), setReason(""))} className={buttonClass("ghost")}>
                      Cancel bill
                    </button>
                  ) : null}
                </div>
              )}
            </li>
          ))}
        </ul>
        <p className="t-caption mt-3">A bill is never deleted. A wrong one is cancelled and keeps its number; then the dispatch can be billed again.</p>
      </Card>

      <Card className="g-pad">
        <button type="button" onClick={() => setShowDetails((v) => !v)} aria-expanded={showDetails} className="focus-ring flex w-full items-center justify-between text-left">
          <span>
            <span className="t-card-title block">Bill details</span>
            <span className="t-caption block">{details.seller_name ? `${details.seller_name} → ${details.buyer_name || "buyer not set"}` : "Not filled in yet"}</span>
          </span>
          <span className="t-caption underline underline-offset-4">{showDetails ? "Close" : "Change"}</span>
        </button>
        {showDetails ? (
          <form
            noValidate
            className="mt-4 flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              saveDetails();
            }}
          >
            <fieldset className="grid gap-3 sm:grid-cols-2">
              <legend className="t-caption mb-2 font-semibold uppercase tracking-wide">From (the seller)</legend>
              {field("seller_name", "Business name", { placeholder: "Rajesh Enterprises" })}
              {field("seller_gstin", "GSTIN", { placeholder: "27ABCDE1234F1Z5", caps: true })}
              <div className="sm:col-span-2">{field("seller_address", "Address", { area: true, placeholder: "Shop, street, city, PIN" })}</div>
              {field("seller_phone", "Phone", { placeholder: "98xxxxxxxx" })}
            </fieldset>
            <fieldset className="grid gap-3 sm:grid-cols-2">
              <legend className="t-caption mb-2 font-semibold uppercase tracking-wide">To (the buyer)</legend>
              {field("buyer_name", "Business name", { placeholder: "VRPRIME" })}
              {field("buyer_gstin", "GSTIN", { placeholder: "27ABCDE1234F1Z5", caps: true })}
              <div className="sm:col-span-2">{field("buyer_address", "Address", { area: true, placeholder: "Warehouse address, PIN" })}</div>
            </fieldset>
            <fieldset className="grid gap-3 sm:grid-cols-3">
              <legend className="t-caption mb-2 font-semibold uppercase tracking-wide">Bank (printed for payment)</legend>
              {field("bank_name", "Bank and branch")}
              {field("bank_account", "Account number")}
              {field("bank_ifsc", "IFSC", { caps: true, placeholder: "SBIN0001234" })}
            </fieldset>
            <fieldset className="grid gap-3 sm:grid-cols-3">
              <legend className="t-caption mb-2 font-semibold uppercase tracking-wide">The bill</legend>
              {field("prefix", "Number starts with", { caps: true, hint: `Bills read ${(draft.prefix || "INV").toUpperCase()}/26-27/001` })}
              <div className="sm:col-span-2">{field("terms", "Terms", { area: true, placeholder: "Payment within 30 days." })}</div>
            </fieldset>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => (setDraft(details), setShowDetails(false))} className={buttonClass("ghost")}>
                Cancel
              </button>
              <button type="submit" disabled={pending} className={buttonClass("primary")}>
                {pending ? "Saving…" : "Save details"}
              </button>
            </div>
            <p className="t-caption">A change is used on new bills. Bills already made keep the details they were made with.</p>
          </form>
        ) : null}
      </Card>

      <BillProducts supplierId={supplierId} products={products} prices={prices} groups={groups} bill={bill} onChange={(g, b) => (setGroups(g), setBill(b))} onPrices={setPrices} demo={demo} />
    </div>
  );
}
