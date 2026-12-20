// The supplier's accounts, for VRPRIME's admins (the user, 2026-12-20): in a month, the bills made, what was dispatched
// and what was paid; over all time, what is billed, paid and still to pay. Payments settle the oldest bills first, so
// each bill shows paid, part paid or due without a payment having to name its bill. Plain TypeScript for `node --test`.

import { paisa, type Invoice } from "./invoice.ts";

export type PayMode = "bank" | "upi" | "cheque" | "cash" | "other";
export const PAY_MODES: { value: PayMode; label: string }[] = [
  { value: "bank", label: "Bank transfer" },
  { value: "upi", label: "UPI" },
  { value: "cheque", label: "Cheque" },
  { value: "cash", label: "Cash" },
  { value: "other", label: "Other" },
];

export type Payment = {
  id: string;
  paid_on: string;
  amount: number;
  mode: PayMode;
  reference: string | null;
  note: string | null;
  /** "manual": typed in by an admin; "bank": from the bank's feed, once it is set up. */
  source: "manual" | "bank";
  created_at: string;
};

/** What one dispatch that left carried of one product. */
export type Dispatched = {
  dispatch_id: string;
  number: number;
  challan_no: number | null;
  sent_day: string;
  product_id: string;
  product: string;
  cartons: number;
  pieces: number;
};

export type BillState = { invoice: Invoice; paid: number; due: number; state: "paid" | "part" | "due" };

export type MonthView = {
  month: string;
  bills: number;
  billed: number;
  gst: number;
  dispatches: number;
  cartons: number;
  pieces: number;
  byProduct: { product: string; cartons: number; pieces: number }[];
  paid: number;
  payments: number;
};

export type Totals = { billed: number; paid: number; pending: number; advance: number };

const str = (v: unknown) => (typeof v === "string" ? v : v === null || v === undefined ? "" : String(v));
const num = (v: unknown) => Number(v ?? 0);

export function readPayments(rows: unknown[]): Payment[] {
  return rows.map((x) => {
    const r = x as Record<string, unknown>;
    const mode = str(r.mode);
    return {
      id: str(r.id),
      paid_on: str(r.paid_on),
      amount: num(r.amount),
      mode: (PAY_MODES.some((m) => m.value === mode) ? mode : "other") as PayMode,
      reference: r.reference ? str(r.reference) : null,
      note: r.note ? str(r.note) : null,
      source: r.source === "bank" ? "bank" : "manual",
      created_at: str(r.created_at),
    };
  });
}

export function readDispatched(rows: unknown[]): Dispatched[] {
  return rows.map((x) => {
    const r = x as Record<string, unknown>;
    return {
      dispatch_id: str(r.dispatch_id),
      number: num(r.number),
      challan_no: r.challan_no === null || r.challan_no === undefined ? null : num(r.challan_no),
      sent_day: str(r.sent_day),
      product_id: str(r.product_id),
      product: str(r.product),
      cartons: num(r.cartons),
      pieces: num(r.pieces),
    };
  });
}

/** "2026-12" from "2026-12-20". */
export const monthOf = (day: string) => day.slice(0, 7);

/** "December 2026" from "2026-12". */
export function monthName(month: string): string {
  const d = new Date(`${month}-01T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return month;
  return new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(d);
}

/** The months with anything in them, newest first, always with this month. */
export function monthsWith(today: string, invoices: Invoice[], payments: Payment[], dispatched: Dispatched[]): string[] {
  const all = new Set<string>([monthOf(today)]);
  for (const i of invoices) if (i.status === "issued") all.add(monthOf(i.invoice_day));
  for (const p of payments) all.add(monthOf(p.paid_on));
  for (const d of dispatched) if (d.sent_day) all.add(monthOf(d.sent_day));
  return [...all].sort().reverse();
}

/** One month: bills made in it (cancelled ones left out), what left in it, and what was paid in it. */
export function monthView(month: string, invoices: Invoice[], payments: Payment[], dispatched: Dispatched[]): MonthView {
  const bills = invoices.filter((i) => i.status === "issued" && monthOf(i.invoice_day) === month);
  const sent = dispatched.filter((d) => monthOf(d.sent_day) === month);
  const paidIn = payments.filter((p) => monthOf(p.paid_on) === month);
  const byProduct = new Map<string, { product: string; cartons: number; pieces: number }>();
  for (const d of sent) {
    const row = byProduct.get(d.product_id) ?? { product: d.product, cartons: 0, pieces: 0 };
    row.cartons += d.cartons;
    row.pieces += d.pieces;
    byProduct.set(d.product_id, row);
  }
  return {
    month,
    bills: bills.length,
    billed: paisa(bills.reduce((n, i) => n + i.total, 0)),
    gst: paisa(bills.reduce((n, i) => n + i.cgst + i.sgst + i.igst, 0)),
    dispatches: new Set(sent.map((d) => d.dispatch_id)).size,
    cartons: sent.reduce((n, d) => n + d.cartons, 0),
    pieces: sent.reduce((n, d) => n + d.pieces, 0),
    byProduct: [...byProduct.values()].sort((a, b) => b.pieces - a.pieces || a.product.localeCompare(b.product)),
    paid: paisa(paidIn.reduce((n, p) => n + p.amount, 0)),
    payments: paidIn.length,
  };
}

/** All time: billed (live bills), paid, still to pay, and paid ahead of the bills. */
export function totals(invoices: Invoice[], payments: Payment[]): Totals {
  const billed = paisa(invoices.filter((i) => i.status === "issued").reduce((n, i) => n + i.total, 0));
  const paid = paisa(payments.reduce((n, p) => n + p.amount, 0));
  return { billed, paid, pending: paisa(Math.max(0, billed - paid)), advance: paisa(Math.max(0, paid - billed)) };
}

/** Each live bill, oldest first, with what of it is paid: all payments settle the oldest bills first. */
export function billStates(invoices: Invoice[], payments: Payment[]): BillState[] {
  let left = payments.reduce((n, p) => n + p.amount, 0);
  return invoices
    .filter((i) => i.status === "issued")
    .sort((a, b) => a.invoice_day.localeCompare(b.invoice_day) || a.created_at.localeCompare(b.created_at))
    .map((invoice) => {
      const paid = paisa(Math.min(invoice.total, Math.max(0, left)));
      left -= paid;
      const due = paisa(invoice.total - paid);
      return { invoice, paid, due, state: due <= 0 ? "paid" : paid > 0 ? "part" : "due" };
    });
}
