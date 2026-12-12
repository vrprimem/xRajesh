// Tax invoices: the supplier's GST bill to VRPRIME for one dispatch. The database makes and keeps them
// (supabase/migrations/20261213100000_supplier_invoices.sql); this file reads them, checks the bill details as they are
// typed, and does the sums the same way, for samples and for the HSN summary printed on the bill. Plain TypeScript for
// `node --test`.

export type BillDetails = {
  seller_name: string;
  seller_address: string;
  seller_gstin: string;
  seller_phone: string;
  buyer_name: string;
  buyer_address: string;
  buyer_gstin: string;
  bank_name: string;
  bank_account: string;
  bank_ifsc: string;
  prefix: string;
  terms: string;
};

export const BILL_FIELDS = [
  "seller_name",
  "seller_address",
  "seller_gstin",
  "seller_phone",
  "buyer_name",
  "buyer_address",
  "buyer_gstin",
  "bank_name",
  "bank_account",
  "bank_ifsc",
  "prefix",
  "terms",
] as const satisfies readonly (keyof BillDetails)[];

export const EMPTY_DETAILS: BillDetails = {
  seller_name: "",
  seller_address: "",
  seller_gstin: "",
  seller_phone: "",
  buyer_name: "",
  buyer_address: "",
  buyer_gstin: "",
  bank_name: "",
  bank_account: "",
  bank_ifsc: "",
  prefix: "INV",
  terms: "",
};

export type InvoiceLine = {
  line_no: number;
  product_id: string | null;
  product: string;
  hsn: string;
  cartons: number;
  qty: number;
  rate: number;
  gst_pct: number;
  amount: number;
  tax: number;
};

export type Invoice = {
  id: string;
  dispatch_id: string | null;
  dispatch_number: number;
  invoice_no: string;
  invoice_day: string;
  sent_day: string;
  parties: BillDetails;
  interstate: boolean;
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  round_off: number;
  total: number;
  status: "issued" | "cancelled";
  cancel_reason: string | null;
  created_at: string;
  lines: InvoiceLine[];
};

const str = (v: unknown) => (typeof v === "string" ? v : v === null || v === undefined ? "" : String(v));
const num = (v: unknown) => Number(v ?? 0);

/** The details row as the database gives it; the empty details when there is none yet. */
export function readBillDetails(row: unknown): BillDetails {
  if (!row || typeof row !== "object") return { ...EMPTY_DETAILS };
  const r = row as Record<string, unknown>;
  const d = { ...EMPTY_DETAILS };
  for (const k of BILL_FIELDS) d[k] = str(r[k]);
  if (!d.prefix) d.prefix = EMPTY_DETAILS.prefix;
  return d;
}

/** Invoices with their lines (the lines may come in any order), newest first. */
export function readInvoices(rows: unknown, lineRows: unknown): Invoice[] {
  if (!Array.isArray(rows)) return [];
  const lines = new Map<string, InvoiceLine[]>();
  for (const l of Array.isArray(lineRows) ? lineRows : []) {
    const list = lines.get(String(l.invoice_id)) ?? [];
    list.push({
      line_no: num(l.line_no),
      product_id: l.product_id ?? null,
      product: str(l.product),
      hsn: str(l.hsn),
      cartons: num(l.cartons),
      qty: num(l.qty),
      rate: num(l.rate),
      gst_pct: num(l.gst_pct),
      amount: num(l.amount),
      tax: num(l.tax),
    });
    lines.set(String(l.invoice_id), list);
  }
  return rows
    .map((r) => ({
      id: String(r.id),
      dispatch_id: r.dispatch_id ?? null,
      dispatch_number: num(r.dispatch_number),
      invoice_no: str(r.invoice_no),
      invoice_day: str(r.invoice_day),
      sent_day: str(r.sent_day),
      parties: readBillDetails(r.parties),
      interstate: r.interstate === true,
      taxable: num(r.taxable),
      cgst: num(r.cgst),
      sgst: num(r.sgst),
      igst: num(r.igst),
      round_off: num(r.round_off),
      total: num(r.total),
      status: r.status === "cancelled" ? ("cancelled" as const) : ("issued" as const),
      cancel_reason: r.cancel_reason ?? null,
      created_at: str(r.created_at),
      lines: (lines.get(String(r.id)) ?? []).sort((a, b) => a.line_no - b.line_no),
    }))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

/** Rounds to the paisa the way the database does (half away from zero), without float drift. */
export function paisa(n: number): number {
  const r = Math.round(Math.abs(n) * 100 + 1e-7) / 100;
  return n < 0 ? -r : r;
}

/**
 * A bill's sums from its lines, as the database works them out: each line's amount and GST to the paisa, CGST half of
 * each line's GST and SGST the rest (or all of it IGST across states), the total rounded to the rupee.
 */
export function invoiceSums(lines: Pick<InvoiceLine, "qty" | "rate" | "gst_pct">[], interstate: boolean) {
  let taxable = 0;
  let tax = 0;
  let cgst = 0;
  for (const l of lines) {
    const amount = paisa(l.qty * l.rate);
    const t = paisa((amount * l.gst_pct) / 100);
    taxable += amount;
    tax += t;
    cgst += paisa(t / 2);
  }
  taxable = paisa(taxable);
  tax = paisa(tax);
  cgst = interstate ? 0 : paisa(cgst);
  const raw = paisa(taxable + tax);
  const total = Math.round(raw);
  return { taxable, cgst, sgst: interstate ? 0 : paisa(tax - cgst), igst: interstate ? tax : 0, round_off: paisa(total - raw), total };
}

/** A bill's lines priced: amount and GST to the paisa. */
export function priceLine<L extends Pick<InvoiceLine, "qty" | "rate" | "gst_pct">>(l: L): L & { amount: number; tax: number } {
  const amount = paisa(l.qty * l.rate);
  return { ...l, amount, tax: paisa((amount * l.gst_pct) / 100) };
}

/** GST on the bill by HSN and rate, as the bill prints it under the lines. */
export function hsnSummary(lines: Pick<InvoiceLine, "hsn" | "gst_pct" | "amount" | "tax">[]) {
  const by = new Map<string, { hsn: string; gst_pct: number; taxable: number; tax: number }>();
  for (const l of lines) {
    const key = `${l.hsn}|${l.gst_pct}`;
    const s = by.get(key) ?? { hsn: l.hsn, gst_pct: l.gst_pct, taxable: 0, tax: 0 };
    s.taxable = paisa(s.taxable + l.amount);
    s.tax = paisa(s.tax + l.tax);
    by.set(key, s);
  }
  return [...by.values()];
}

const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const B36 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** The check letter a GSTIN's first 14 characters call for. */
export function gstinCheck(first14: string): string {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const p = B36.indexOf(first14[i]) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(p / 36) + (p % 36);
  }
  return B36[(36 - (sum % 36)) % 36];
}

/**
 * How a typed GSTIN stands: "empty", "bad" (not a GSTIN's shape: the database refuses it), "check" (the shape is right
 * but the last letter does not match, most likely a typing slip), or "ok".
 */
export function gstinStatus(raw: string): "empty" | "bad" | "check" | "ok" {
  const g = raw.trim().toUpperCase();
  if (!g) return "empty";
  if (!GSTIN.test(g)) return "bad";
  return gstinCheck(g.slice(0, 14)) === g[14] ? "ok" : "check";
}

const STATES: Record<string, string> = {
  "01": "Jammu and Kashmir", "02": "Himachal Pradesh", "03": "Punjab", "04": "Chandigarh", "05": "Uttarakhand",
  "06": "Haryana", "07": "Delhi", "08": "Rajasthan", "09": "Uttar Pradesh", "10": "Bihar", "11": "Sikkim",
  "12": "Arunachal Pradesh", "13": "Nagaland", "14": "Manipur", "15": "Mizoram", "16": "Tripura", "17": "Meghalaya",
  "18": "Assam", "19": "West Bengal", "20": "Jharkhand", "21": "Odisha", "22": "Chhattisgarh", "23": "Madhya Pradesh",
  "24": "Gujarat", "26": "Dadra and Nagar Haveli and Daman and Diu", "27": "Maharashtra", "29": "Karnataka", "30": "Goa",
  "31": "Lakshadweep", "32": "Kerala", "33": "Tamil Nadu", "34": "Puducherry", "35": "Andaman and Nicobar Islands",
  "36": "Telangana", "37": "Andhra Pradesh", "38": "Ladakh", "97": "Other Territory",
};

/** "27 Maharashtra" from a GSTIN; empty when there is none. */
export function gstinState(gstin: string): string {
  const code = gstin.trim().slice(0, 2);
  if (!/^[0-9]{2}$/.test(code)) return "";
  return STATES[code] ? `${code} ${STATES[code]}` : code;
}

/** What is still missing before a bill can be made, in the order the form asks. */
export function detailsMissing(d: BillDetails): string[] {
  const out: string[] = [];
  if (!d.seller_name.trim()) out.push("your business name");
  if (gstinStatus(d.seller_gstin) === "empty") out.push("your GSTIN");
  if (!d.buyer_name.trim()) out.push("the buyer's name");
  if (gstinStatus(d.buyer_gstin) === "empty") out.push("the buyer's GSTIN");
  return out;
}

const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen",
  "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function upTo99(n: number): string {
  if (n < 20) return ONES[n];
  return TENS[Math.floor(n / 10)] + (n % 10 ? ` ${ONES[n % 10]}` : "");
}

function upTo999(n: number): string {
  const h = Math.floor(n / 100);
  const rest = n % 100;
  return [h ? `${ONES[h]} Hundred` : "", rest ? upTo99(rest) : ""].filter(Boolean).join(" ");
}

/** A whole rupee amount in words, the Indian way: "One Lakh Eleven Thousand Two Hundred Twenty Seven Rupees Only". */
export function rupeesInWords(amount: number): string {
  let n = Math.round(Math.abs(amount));
  if (n === 0) return "Zero Rupees Only";
  const parts: string[] = [];
  const crore = Math.floor(n / 10000000);
  n %= 10000000;
  const lakh = Math.floor(n / 100000);
  n %= 100000;
  const thousand = Math.floor(n / 1000);
  n %= 1000;
  if (crore) parts.push(`${crore >= 100 ? upTo999(crore) : upTo99(crore)} Crore`);
  if (lakh) parts.push(`${upTo99(lakh)} Lakh`);
  if (thousand) parts.push(`${upTo99(thousand)} Thousand`);
  if (n) parts.push(upTo999(n));
  return `${parts.join(" ")} Rupees Only`;
}

/** An amount with Indian grouping and two decimals: 111227 -> "1,11,227.00". */
export function inr(n: number): string {
  return new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
}

/** Dispatches that have left and have no live bill yet, newest first. */
export function readyToBill<D extends { id: string; number: number; status: string }>(dispatches: D[], invoices: Pick<Invoice, "dispatch_id" | "status">[]): D[] {
  const billed = new Set(invoices.filter((i) => i.status === "issued").map((i) => i.dispatch_id));
  return dispatches.filter((d) => (d.status === "closed" || d.status === "received") && !billed.has(d.id)).sort((a, b) => b.number - a.number);
}
