// Development only: a supplier's tax invoices for the preview (/dev/supplier?view=invoices). Made-up names, GSTINs
// and prices; the pieces are dispatch 13's.

import { billLines, EMPTY_DETAILS, gstinCheck, invoiceSums, type BillDetails, type BillGroup, type Invoice, type ProductBill } from "@/lib/invoice";
import type { Dispatched, Payment } from "@/lib/accounts";
import { seriesCode } from "@/lib/series";
import type { PriceRow } from "@/lib/pricing";
import type { BillDispatch } from "@/components/supplier/invoice-panel";

const gstin = (first14: string) => first14 + gstinCheck(first14);

export const INVOICE_PRODUCTS = [
  { id: "ip1", name: "Blank Bottle Repellent", active: true, rate: 6.5, upc: 100 },
  { id: "ip2", name: "Bed Bug Repellent", active: true, rate: 30, upc: 82 },
  { id: "ip3", name: "New Rat Repellent", active: true, rate: 30, upc: 82 },
  { id: "ip4", name: "Rat Repellent 100ml", active: true, rate: 20, upc: 150 },
  { id: "ip5", name: "New Lizard", active: true, rate: 30, upc: 82 },
  { id: "ip6", name: "Ant Repellent", active: true, rate: 30, upc: 82 },
  { id: "ip7", name: "Cockroach Repellent", active: true, rate: 30, upc: 82 },
];

export const INVOICE_DETAILS: BillDetails = {
  ...EMPTY_DETAILS,
  seller_name: "Bigicon",
  seller_address: "Gala 12, Sample Industrial Estate, Bhiwandi, Thane 421302",
  seller_gstin: gstin("27ABCDE1234F1Z"),
  seller_phone: "98200 00000",
  buyer_name: "VRPRIME",
  buyer_address: "Warehouse, Sample Logistics Park, Bhiwandi, Thane 421302",
  buyer_gstin: gstin("27AAACV5678B1Z"),
  bank_name: "Sample Bank, Bhiwandi",
  bank_account: "000000000000",
  bank_ifsc: "SAMP0000123",
  prefix: "RE",
  terms: "Payment within 30 days of the bill. Goods once sent are counted at VRPRIME's warehouse.",
};

export const INVOICE_GROUPS: BillGroup[] = [
  { id: "g100", title: "Neem Oil Pest Repellent Spray (100Ml)", hsn: "15159020", gst_pct: 5, products: ["ip4"] },
  { id: "g250", title: "Neem Oil Pest Repellent Spray (250Ml)", hsn: "15159020", gst_pct: 5, products: ["ip2", "ip3", "ip5", "ip6", "ip7"] },
];

const none = { bill_title: "", hsn: "", gst_pct: null };
export const INVOICE_BILL: Record<string, ProductBill> = {
  ip1: { ...none, hsn: "3808", group_id: null },
  ...Object.fromEntries(INVOICE_GROUPS.flatMap((g) => g.products.map((p) => [p, { ...none, group_id: g.id }]))),
};

export const INVOICE_PRICES: PriceRow[] = INVOICE_PRODUCTS.map((p) => ({ kind: "product", id: p.id, name: p.name, unit: "pcs", active: true, price: p.rate, gst_pct: p.id === "ip1" ? 18 : 5, from_day: "2026-12-01", prev_price: null, prev_from: null }));

const cartons = (product_id: string, count: number, units: number) => Array.from({ length: count }, () => ({ product_id, status: "loaded", units }));

export const INVOICE_DISPATCHES: BillDispatch[] = [
  {
    id: "id13",
    number: 19,
    challan_no: 1,
    status: "closed",
    closed_at: "2026-12-10T11:30:00Z",
    cartons: [...cartons("ip1", 84, 100), ...cartons("ip2", 28, 82), ...cartons("ip3", 18, 82), ...cartons("ip4", 15, 150), ...cartons("ip5", 5, 82), ...cartons("ip6", 6, 82)],
  },
  { id: "id12", number: 12, status: "received", closed_at: "2026-12-03T10:00:00Z", cartons: [...cartons("ip1", 40, 100), ...cartons("ip3", 10, 82)] },
  { id: "id14", number: 20, challan_no: 2, status: "loading", closed_at: null, cartons: cartons("ip1", 3, 100) },
];

function bill(seq: number, d: BillDispatch, status: Invoice["status"], day: string): Invoice {
  const by = new Map<string, { product_id: string; product: string; qty: number; cartons: number }>();
  for (const c of d.cartons) {
    const x = by.get(c.product_id) ?? { product_id: c.product_id, product: INVOICE_PRODUCTS.find((q) => q.id === c.product_id)!.name, qty: 0, cartons: 0 };
    x.qty += c.units;
    x.cartons += 1;
    by.set(c.product_id, x);
  }
  const { lines } = billLines([...by.values()], INVOICE_BILL, INVOICE_GROUPS, (id) => ({ price: INVOICE_PRODUCTS.find((q) => q.id === id)!.rate, gst_pct: 18 }));
  return {
    id: `inv${seq}`,
    dispatch_id: d.id,
    dispatch_number: d.number,
    challan_no: d.challan_no ? seriesCode(d.challan_no) : String(1030 + d.number),
    invoice_no: d.challan_no ? seriesCode(d.challan_no) : `RE/26-27/${String(seq).padStart(3, "0")}`,
    invoice_day: day,
    sent_day: day,
    parties: INVOICE_DETAILS,
    interstate: false,
    ...invoiceSums(lines, false),
    status,
    cancel_reason: status === "cancelled" ? "Wrong rate for New Rat Repellent" : null,
    created_at: `${day}T0${seq}:00:00Z`,
    lines,
  };
}

/** Dispatch 12 billed twice: the first bill cancelled, the second live. */
export const INVOICES: Invoice[] = [bill(2, INVOICE_DISPATCHES[1], "issued", "2026-12-04"), bill(1, INVOICE_DISPATCHES[1], "cancelled", "2026-12-03")];

/** The bill the sample PDF shows: B-01 (dispatch 19), as it would be made. */
export const SAMPLE_INVOICE: Invoice = { ...bill(3, INVOICE_DISPATCHES[0], "issued", "2026-12-12"), sent_day: "2026-12-10" };

/** The accounts page's sample: B-01 billed and part paid, the older bill paid; what each dispatch carried. */
export const ACCOUNT_INVOICES: Invoice[] = [{ ...SAMPLE_INVOICE, invoice_day: "2026-12-20", created_at: "2026-12-20T10:00:00Z" }, ...INVOICES];
export const ACCOUNT_PAYMENTS: Payment[] = [
  { id: "pay2", paid_on: "2026-12-18", amount: 50000, mode: "bank", reference: "UTR 412345678901", note: "Against the December bills", source: "bank", created_at: "2026-12-18T09:00:00Z" },
  { id: "pay1", paid_on: "2026-12-06", amount: 6000, mode: "upi", reference: "UPI 6123", note: null, source: "manual", created_at: "2026-12-06T09:00:00Z" },
];
export const ACCOUNT_DISPATCHED: Dispatched[] = INVOICE_DISPATCHES.filter((d) => d.closed_at).flatMap((d) => {
  const by = new Map<string, { cartons: number; pieces: number }>();
  for (const c of d.cartons) {
    const x = by.get(c.product_id) ?? { cartons: 0, pieces: 0 };
    x.cartons += 1;
    x.pieces += c.units;
    by.set(c.product_id, x);
  }
  return [...by].map(([product_id, x]) => ({
    dispatch_id: d.id,
    number: d.number,
    challan_no: d.challan_no ?? null,
    sent_day: d.closed_at!.slice(0, 10),
    product_id,
    product: INVOICE_PRODUCTS.find((q) => q.id === product_id)!.name,
    ...x,
  }));
});
