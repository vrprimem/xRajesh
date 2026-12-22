import "server-only";
import { readBillDetails, readBillSettings, readInvoices, type BillDetails, type BillGroup, type Invoice, type ProductBill } from "@/lib/invoice";
import type { BillDispatch } from "@/components/supplier/invoice-panel";
import { notInstalled, soft, supplierDb, type DispatchSummary } from "@/server/supplier-data";

// What the tax invoice screens read. Every query runs as the signed-in person, so the database decides: the supplier's
// owner and VRPRIME's owner and admin get the rows, anyone else gets none.

/**
 * What the bills screen needs of the dispatches: those that have left, their loaded cartons counted by product and
 * pieces. The whole list would send every carton to the phone.
 */
export function billDispatches(dispatches: DispatchSummary[]): BillDispatch[] {
  return dispatches
    .filter((d) => d.status === "closed" || d.status === "received")
    .map((d) => {
      const kinds = new Map<string, { product_id: string; status: string; units: number; n: number }>();
      for (const c of d.cartons) {
        if (c.status !== "loaded") continue;
        const key = `${c.product_id}:${c.units}`;
        const k = kinds.get(key) ?? { product_id: c.product_id, status: c.status, units: c.units, n: 0 };
        k.n += 1;
        kinds.set(key, k);
      }
      return { id: d.id, number: d.number, challan_no: d.challan_no, status: d.status, closed_at: d.closed_at, cartons: [...kinds.values()] };
    });
}

export type Billing = { details: BillDetails; groups: BillGroup[]; bill: Record<string, ProductBill>; invoices: Invoice[]; installed: boolean };

/** The supplier's bill details, bill names, each product's bill settings and bills (the newest 200). */
export async function loadBilling(supplierId: string): Promise<Billing> {
  const db = await supplierDb();
  const [details, groups, bill, invoices] = await Promise.all([
    db.from("supplier_bill_details").select("*").eq("supplier_id", supplierId).maybeSingle(),
    db.from("supplier_bill_groups").select("id, title, hsn, gst_pct").eq("supplier_id", supplierId).limit(500),
    db.from("supplier_product_bill").select("product_id, bill_title, hsn, gst_pct, group_id").eq("supplier_id", supplierId).limit(5000),
    db.from("supplier_invoices").select("*").eq("supplier_id", supplierId).order("created_at", { ascending: false }).limit(200),
  ]);
  if (notInstalled(details.error) || notInstalled(invoices.error)) return { details: readBillDetails(null), groups: [], bill: {}, invoices: [], installed: false };
  const rows = soft("invoices", invoices.error, invoices.data as Record<string, unknown>[] | null, []);
  const ids = rows.map((r) => String(r.id));
  const lines = ids.length ? await db.from("supplier_invoice_lines").select("*").in("invoice_id", ids).limit(20000) : { data: [], error: null };
  return {
    details: readBillDetails(soft("bill details", details.error, details.data, null)),
    ...readBillSettings(soft("bill names", groups.error, groups.data, []), soft("product bill settings", bill.error, bill.data, [])),
    invoices: readInvoices(rows, soft("invoice lines", lines.error, lines.data, [])),
    installed: true,
  };
}

/** One bill with its lines, if the signed-in person may see it and it is this supplier's. */
export async function loadInvoice(supplierId: string, id: string): Promise<Invoice | null> {
  const db = await supplierDb();
  const { data } = await db.from("supplier_invoices").select("*").eq("id", id).eq("supplier_id", supplierId).maybeSingle();
  if (!data) return null;
  const { data: lines } = await db.from("supplier_invoice_lines").select("*").eq("invoice_id", id).limit(5000);
  return readInvoices([data], lines ?? [])[0] ?? null;
}

/** The bill in force for a dispatch (not a cancelled one), for the button beside its challan. None for the warehouse person. */
export async function loadDispatchBill(supplierId: string, dispatchId: string): Promise<{ id: string; no: string } | null> {
  const db = await supplierDb();
  const { data } = await db
    .from("supplier_invoices")
    .select("id, invoice_no")
    .eq("supplier_id", supplierId)
    .eq("dispatch_id", dispatchId)
    .eq("status", "issued")
    .maybeSingle();
  return data ? { id: String(data.id), no: String(data.invoice_no) } : null;
}
