// Development only: a supplier's tax invoices for the preview (/dev/supplier?view=invoices). Made-up names, GSTINs
// and prices; the pieces are dispatch 13's.

import { EMPTY_DETAILS, gstinCheck, invoiceSums, priceLine, type BillDetails, type Invoice } from "@/lib/invoice";
import type { PriceRow } from "@/lib/pricing";
import type { BillDispatch } from "@/components/supplier/invoice-panel";

const gstin = (first14: string) => first14 + gstinCheck(first14);

export const INVOICE_PRODUCTS = [
  { id: "ip1", name: "Blank Bottle Repellent", active: true, rate: 6.5, upc: 100 },
  { id: "ip2", name: "New Scratch 250ml", active: true, rate: 11, upc: 60 },
  { id: "ip3", name: "New Rat Repellent", active: true, rate: 9, upc: 82 },
  { id: "ip4", name: "Rat 100ml", active: true, rate: 7.5, upc: 40 },
  { id: "ip5", name: "New Lizard Repellent", active: true, rate: 9, upc: 82 },
];

export const INVOICE_DETAILS: BillDetails = {
  ...EMPTY_DETAILS,
  seller_name: "Rajesh Enterprises",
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

export const INVOICE_HSN: Record<string, string> = { ip1: "3808", ip2: "3808", ip3: "3808", ip4: "3808" };

export const INVOICE_PRICES: PriceRow[] = INVOICE_PRODUCTS.map((p) => ({ kind: "product", id: p.id, name: p.name, unit: "pcs", active: true, price: p.rate, gst_pct: 18, from_day: "2026-12-01", prev_price: null, prev_from: null }));

const cartons = (product_id: string, count: number, units: number) => Array.from({ length: count }, () => ({ product_id, status: "loaded", units }));

export const INVOICE_DISPATCHES: BillDispatch[] = [
  {
    id: "id13",
    number: 13,
    status: "closed",
    closed_at: "2026-12-10T11:30:00Z",
    cartons: [...cartons("ip1", 84, 100), ...cartons("ip2", 28, 60), ...cartons("ip3", 18, 82), ...cartons("ip4", 15, 40), ...cartons("ip5", 5, 82)],
  },
  { id: "id12", number: 12, status: "received", closed_at: "2026-12-03T10:00:00Z", cartons: [...cartons("ip1", 40, 100), ...cartons("ip3", 10, 82)] },
  { id: "id14", number: 14, status: "loading", closed_at: null, cartons: cartons("ip1", 3, 100) },
];

function bill(seq: number, d: BillDispatch, status: Invoice["status"], day: string): Invoice {
  const by = new Map<string, { qty: number; cartons: number }>();
  for (const c of d.cartons) {
    const x = by.get(c.product_id) ?? { qty: 0, cartons: 0 };
    x.qty += c.units;
    x.cartons += 1;
    by.set(c.product_id, x);
  }
  const lines = [...by].map(([id, x], i) => {
    const p = INVOICE_PRODUCTS.find((q) => q.id === id)!;
    return priceLine({ line_no: i + 1, product_id: id, product: p.name, hsn: INVOICE_HSN[id] ?? "3808", cartons: x.cartons, qty: x.qty, rate: p.rate, gst_pct: 18 });
  });
  return {
    id: `inv${seq}`,
    dispatch_id: d.id,
    dispatch_number: d.number,
    invoice_no: `RE/26-27/${String(seq).padStart(3, "0")}`,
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

/** The bill the sample PDF shows: dispatch 13's, as it would be made. */
export const SAMPLE_INVOICE: Invoice = { ...bill(3, INVOICE_DISPATCHES[0], "issued", "2026-12-12"), sent_day: "2026-12-10" };
