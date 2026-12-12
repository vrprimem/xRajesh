import "server-only";
import { readBillDetails, readInvoices, type BillDetails, type Invoice } from "@/lib/invoice";
import { notInstalled, soft, supplierDb } from "@/server/supplier-data";

// What the tax invoice screens read. Every query runs as the signed-in person, so the database decides: the supplier's
// owner and VRPRIME's owner and admin get the rows, anyone else gets none.

export type Billing = { details: BillDetails; hsn: Record<string, string>; invoices: Invoice[]; installed: boolean };

/** The supplier's bill details, HSN codes and bills (the newest 200). */
export async function loadBilling(supplierId: string): Promise<Billing> {
  const db = await supplierDb();
  const [details, hsn, invoices] = await Promise.all([
    db.from("supplier_bill_details").select("*").eq("supplier_id", supplierId).maybeSingle(),
    db.from("supplier_product_hsn").select("product_id, hsn").eq("supplier_id", supplierId).limit(5000),
    db.from("supplier_invoices").select("*").eq("supplier_id", supplierId).order("created_at", { ascending: false }).limit(200),
  ]);
  if (notInstalled(details.error) || notInstalled(invoices.error)) return { details: readBillDetails(null), hsn: {}, invoices: [], installed: false };
  const rows = soft("invoices", invoices.error, invoices.data as Record<string, unknown>[] | null, []);
  const ids = rows.map((r) => String(r.id));
  const lines = ids.length ? await db.from("supplier_invoice_lines").select("*").in("invoice_id", ids).limit(20000) : { data: [], error: null };
  return {
    details: readBillDetails(soft("bill details", details.error, details.data, null)),
    hsn: Object.fromEntries(soft("HSN codes", hsn.error, hsn.data as { product_id: string; hsn: string }[] | null, []).map((h) => [h.product_id, h.hsn])),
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
