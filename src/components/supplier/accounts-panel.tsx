"use client";

import { useMemo, useState, useTransition } from "react";
import { useToast } from "@/components/toast";
import { Card, buttonClass } from "@/components/ui";
import { billStates, monthName, monthOf, monthsWith, monthView, PAY_MODES, totals, type Dispatched, type Payment, type PayMode } from "@/lib/accounts";
import { formatDate } from "@/lib/format";
import { inr, type Invoice } from "@/lib/invoice";
import { addPayment, deletePayment } from "@/server/actions/accounts";

const rs = (n: number) => `₹${inr(n)}`;
const whole = (n: number) => rs(n).replace(/\.00$/, "");
const pcs = (n: number) => new Intl.NumberFormat("en-IN").format(n);
const MODE = Object.fromEntries(PAY_MODES.map((m) => [m.value, m.label])) as Record<PayMode, string>;
const chip = (on: boolean) => `focus-ring h-9 shrink-0 rounded-full border px-3.5 text-[13.5px] font-medium ${on ? "border-ink bg-ink text-canvas" : "border-frame bg-surface text-ink"}`;
const STATE = {
  paid: { label: "Paid", tone: "text-ok" },
  part: { label: "Part paid", tone: "text-warn" },
  due: { label: "To pay", tone: "text-bad" },
} as const;

function Tile({ label, value, sub, tone = "text-ink" }: { label: string; value: string; sub: string; tone?: string }) {
  return (
    <div className="sp-card px-3 py-3">
      <p className="t-caption">{label}</p>
      <p className={`text-[22px] font-semibold tabular-nums ${tone}`}>{value}</p>
      <p className="t-caption tabular-nums">{sub}</p>
    </div>
  );
}

/**
 * The supplier's accounts, for VRPRIME's owner and admins only: over all time what is billed, paid and still to pay;
 * in a month the bills made, what was dispatched and what was paid; every payment, typed in now and from the bank's
 * feed once it is set up. `today` is India's day. `demo`: the preview, which saves nothing.
 */
export function AccountsPanel({
  supplierId,
  supplierName,
  invoices,
  payments: start,
  dispatched,
  today,
  demo = false,
}: {
  supplierId: string;
  supplierName: string;
  invoices: Invoice[];
  payments: Payment[];
  dispatched: Dispatched[];
  today: string;
  demo?: boolean;
}) {
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const [payments, setPayments] = useState(start);
  const months = useMemo(() => monthsWith(today, invoices, payments, dispatched), [today, invoices, payments, dispatched]);
  const [month, setMonth] = useState(monthOf(today));
  const m = monthView(month, invoices, payments, dispatched);
  const all = totals(invoices, payments);
  const states = billStates(invoices, payments);
  const monthBills = states.filter((s) => monthOf(s.invoice.invoice_day) === month).reverse();
  const unpaid = states.filter((s) => s.state !== "paid");
  const monthPayments = payments.filter((p) => monthOf(p.paid_on) === month);

  const blank = { paid_on: today, amount: "", mode: "bank" as PayMode, reference: "", note: "" };
  const [form, setForm] = useState(blank);
  const [adding, setAdding] = useState(false);

  const save = () => {
    const amount = Number(form.amount.replace(/,/g, ""));
    if (!form.amount.trim() || !Number.isFinite(amount) || amount <= 0) return toast.show("Write the amount paid", "bad");
    if (!form.paid_on || form.paid_on > today) return toast.show("The day paid is today or before", "bad");
    const row: Payment = { id: `new-${Date.now()}`, paid_on: form.paid_on, amount: Math.round(amount * 100) / 100, mode: form.mode, reference: form.reference.trim() || null, note: form.note.trim() || null, source: "manual", created_at: new Date().toISOString() };
    const apply = (id: string) => {
      setPayments((p) => [{ ...row, id }, ...p].sort((a, b) => b.paid_on.localeCompare(a.paid_on) || b.created_at.localeCompare(a.created_at)));
      setForm(blank);
      setAdding(false);
      setMonth(monthOf(row.paid_on));
    };
    if (demo) return apply(row.id), toast.show("Payment saved (preview: not stored)", "ok");
    startTransition(async () => {
      const r = await addPayment(supplierId, { ...form, amount });
      toast.show(r.message, r.ok ? "ok" : "bad");
      if (r.ok && r.data) apply(r.data.id);
    });
  };
  const remove = (p: Payment) => {
    if (!window.confirm(`Take out the payment of ${rs(p.amount)} on ${formatDate(p.paid_on)}?`)) return;
    if (demo) return setPayments((all) => all.filter((x) => x.id !== p.id)), toast.show("Payment taken out (preview: not stored)", "ok");
    startTransition(async () => {
      const r = await deletePayment(supplierId, p.id);
      toast.show(r.message, r.ok ? "ok" : "bad");
      if (r.ok) setPayments((all) => all.filter((x) => x.id !== p.id));
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <section aria-label="All time" className="flex flex-col gap-2">
        <p className="text-[14px] font-semibold text-ink">
          All time <span className="font-normal text-muted">· {supplierName}</span>
        </p>
        <div className="grid grid-cols-1 gap-2 min-[560px]:grid-cols-3">
          <Tile label="Billed" value={whole(all.billed)} sub={`${states.length} ${states.length === 1 ? "bill" : "bills"}, with GST`} />
          <Tile label="Paid" value={whole(all.paid)} sub={`${payments.length} ${payments.length === 1 ? "payment" : "payments"}`} tone="text-ok" />
          {all.advance > 0 ? (
            <Tile label="Paid ahead" value={whole(all.advance)} sub="more than billed so far" tone="text-ok" />
          ) : (
            <Tile label="To pay" value={whole(all.pending)} sub={unpaid.length ? `${unpaid.length} ${unpaid.length === 1 ? "bill" : "bills"} open, oldest ${unpaid[0].invoice.invoice_no}` : "nothing open"} tone={all.pending > 0 ? "text-bad" : "text-ok"} />
          )}
        </div>
      </section>

      <Card className="g-pad">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[17px] font-semibold text-ink">{monthName(month)}</h2>
          <div role="radiogroup" aria-label="Month" className="flex flex-wrap gap-1.5">
            {months.slice(0, 12).map((x) => (
              <button key={x} type="button" role="radio" aria-checked={x === month} onClick={() => setMonth(x)} className={chip(x === month)}>
                {new Intl.DateTimeFormat("en-GB", { month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${x}-01T00:00:00Z`))}
              </button>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-1 gap-2 min-[560px]:grid-cols-3">
          <Tile label="Bills made" value={String(m.bills)} sub={m.bills ? `${whole(m.billed)} with GST (GST ${whole(m.gst)})` : "none this month"} />
          <Tile label="Dispatched" value={`${pcs(m.pieces)} pcs`} sub={`${m.dispatches} ${m.dispatches === 1 ? "dispatch" : "dispatches"} · ${pcs(m.cartons)} cartons`} />
          <Tile label="Paid" value={whole(m.paid)} sub={`${m.payments} ${m.payments === 1 ? "payment" : "payments"}`} tone={m.paid > 0 ? "text-ok" : "text-ink"} />
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 min-[860px]:grid-cols-2">
          <section aria-label="Bills this month">
            <h3 className="mb-1 text-[14.5px] font-semibold text-ink">Bills</h3>
            {monthBills.length === 0 ? <p className="t-caption py-2">No bills made this month.</p> : null}
            <ul className="divide-y divide-line-soft">
              {monthBills.map((s) => (
                <li key={s.invoice.id} className="flex items-start justify-between gap-3 py-2.5">
                  <div className="min-w-0">
                    <p className="text-[15px] font-semibold text-ink">{s.invoice.invoice_no}</p>
                    <p className="t-caption tabular-nums">
                      {formatDate(s.invoice.invoice_day)} · {pcs(s.invoice.lines.reduce((n, l) => n + l.qty, 0))} pcs
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-[15px] font-semibold tabular-nums text-ink">{whole(s.invoice.total)}</p>
                    <p className={`t-caption font-semibold tabular-nums ${STATE[s.state].tone}`}>
                      {STATE[s.state].label}
                      {s.state === "part" ? ` · ${whole(s.due)} left` : ""}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          </section>
          <section aria-label="Dispatched this month">
            <h3 className="mb-1 text-[14.5px] font-semibold text-ink">Dispatched, by product</h3>
            {m.byProduct.length === 0 ? <p className="t-caption py-2">Nothing dispatched this month.</p> : null}
            {m.byProduct.length ? (
              <table className="w-full text-[14px]">
                <thead>
                  <tr className="t-caption text-left">
                    <th className="py-1.5 font-medium">Product</th>
                    <th className="py-1.5 text-right font-medium">Cartons</th>
                    <th className="py-1.5 text-right font-medium">Pieces</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line-soft">
                  {m.byProduct.map((p) => (
                    <tr key={p.product}>
                      <td className="py-1.5 text-ink">{p.product}</td>
                      <td className="py-1.5 text-right tabular-nums">{pcs(p.cartons)}</td>
                      <td className="py-1.5 text-right font-semibold tabular-nums">{pcs(p.pieces)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : null}
          </section>
        </div>
      </Card>

      <Card className="g-pad">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[17px] font-semibold text-ink">Payments to {supplierName}</h2>
          {!adding ? (
            <button type="button" onClick={() => setAdding(true)} className={buttonClass("primary")}>
              Add a payment
            </button>
          ) : null}
        </div>
        {adding ? (
          <form
            noValidate
            className="mb-3 grid grid-cols-1 gap-3 rounded-xl border border-frame p-3 min-[640px]:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault();
              save();
            }}
          >
            <label className="flex flex-col gap-1">
              <span className="text-[14px] font-semibold text-ink">Amount paid</span>
              <span className="relative">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted">₹</span>
                <input autoFocus className="input w-full pl-7 tabular-nums" inputMode="decimal" placeholder="50,000" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value.replace(/[^\d.,]/g, "") })} />
              </span>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[14px] font-semibold text-ink">Day paid</span>
              <input type="date" className="input w-full" max={today} value={form.paid_on} onChange={(e) => setForm({ ...form, paid_on: e.target.value })} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[14px] font-semibold text-ink">How</span>
              <select className="input w-full" value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value as PayMode })}>
                {PAY_MODES.map((x) => (
                  <option key={x.value} value={x.value}>
                    {x.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-[14px] font-semibold text-ink">
                Reference <span className="font-normal text-muted">(UTR, cheque no.)</span>
              </span>
              <input className="input w-full" maxLength={80} value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} />
            </label>
            <label className="flex flex-col gap-1 min-[640px]:col-span-2">
              <span className="text-[14px] font-semibold text-ink">
                Note <span className="font-normal text-muted">(optional)</span>
              </span>
              <input className="input w-full" maxLength={300} placeholder="e.g. for B-01 and B-02" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
            </label>
            <p className="t-caption min-[640px]:col-span-2">A payment goes against the oldest bills still open first.</p>
            <div className="flex justify-end gap-2 min-[640px]:col-span-2">
              <button type="button" onClick={() => (setAdding(false), setForm(blank))} className={buttonClass("ghost")}>
                Cancel
              </button>
              <button type="submit" disabled={pending} className={buttonClass("primary")}>
                {pending ? "Saving…" : "Save payment"}
              </button>
            </div>
          </form>
        ) : null}
        <p className="t-caption mb-1">
          {monthPayments.length ? `${monthPayments.length} in ${monthName(month)} · ` : ""}
          {payments.length} in all
        </p>
        {payments.length === 0 ? <p className="t-caption py-3">No payments yet.</p> : null}
        <ul className="divide-y divide-line-soft">
          {payments.map((p) => (
            <li key={p.id} className="flex items-start justify-between gap-3 py-2.5">
              <div className="min-w-0">
                <p className="text-[15px] font-medium text-ink">
                  {formatDate(p.paid_on)} · {MODE[p.mode]}
                  <span className={`ml-2 rounded-full border px-2 py-0.5 text-[12px] font-semibold ${p.source === "bank" ? "border-ok text-ok" : "border-frame text-muted"}`}>{p.source === "bank" ? "From bank" : "Typed in"}</span>
                </p>
                {p.reference || p.note ? <p className="t-caption">{[p.reference ? `Ref ${p.reference}` : "", p.note ?? ""].filter(Boolean).join(" · ")}</p> : null}
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1">
                <p className="text-[15px] font-semibold tabular-nums text-ok">{rs(p.amount)}</p>
                {p.source === "manual" ? (
                  <button type="button" disabled={pending} onClick={() => remove(p)} className="focus-ring t-caption underline underline-offset-4">
                    Take out
                  </button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      </Card>

      <Card className="g-pad">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-[17px] font-semibold text-ink">Bank feed</h2>
            <p className="t-caption">Not connected yet.</p>
          </div>
          <span className="rounded-full border border-frame px-3 py-1 text-[13px] font-semibold text-muted">Coming later</span>
        </div>
        <p className="mt-2 text-[14px] text-ink">
          Once the bank is connected, each payment to {supplierName} from VRPRIME&apos;s account comes in here by itself, marked <b>From bank</b>, with its UTR. The same bank payment is never counted
          twice, and it can&apos;t be taken out by hand. Until then, add payments above.
        </p>
      </Card>
      <p className="t-caption">Only VRPRIME&apos;s owner and admins see this page. {supplierName} does not.</p>
    </div>
  );
}
