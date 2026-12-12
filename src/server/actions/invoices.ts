"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { BILL_FIELDS } from "@/lib/invoice";
import type { ActionResult } from "@/lib/types";
import { NOT_SIGNED_IN } from "@/server/action-helpers";
import { actor, failed, idOf, NOT_ALLOWED, supplierFor, type Actor } from "@/server/supplier-actor";
import { supplierDb } from "@/server/supplier-data";

// Tax invoices: the supplier's owner for his own supplier, and VRPRIME's owner and admin. The warehouse person never;
// the database refuses anyone else too.

function who(a: Actor | null, supplierId: unknown): string | ActionResult<never> {
  if (!a) return NOT_SIGNED_IN;
  if (a.scanner || (a.supplierOnly && !a.supplierOwner)) return NOT_ALLOWED;
  return supplierFor(a, supplierId) ?? NOT_ALLOWED;
}

function refresh(supplier: string) {
  revalidatePath("/supplier/invoices");
  revalidatePath(`/suppliers/${supplier}/invoices`);
}

const detailsSchema = z.object(Object.fromEntries(BILL_FIELDS.map((k) => [k, z.string().max(400, "That is too long")])) as Record<(typeof BILL_FIELDS)[number], z.ZodString>);

export async function saveBillDetails(supplierId: unknown, input: unknown): Promise<ActionResult> {
  const supplier = who(await actor(), supplierId);
  if (typeof supplier !== "string") return supplier;
  const parsed = detailsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Check the details." };
  const db = await supplierDb();
  const { error } = await db.rpc("supplier_bill_details_set", { p_supplier: supplier, p: parsed.data });
  if (error) return failed(error, "save the bill details");
  refresh(supplier);
  return { ok: true, message: "Bill details saved" };
}

export async function saveHsn(supplierId: unknown, productId: unknown, hsn: unknown): Promise<ActionResult> {
  const supplier = who(await actor(), supplierId);
  if (typeof supplier !== "string") return supplier;
  const product = idOf(productId);
  if (!product || typeof hsn !== "string") return { ok: false, message: "Check the HSN code." };
  const code = hsn.trim();
  if (code && !/^[0-9]{4,8}$/.test(code)) return { ok: false, message: "An HSN code is 4 to 8 digits." };
  const db = await supplierDb();
  const { error } = await db.rpc("supplier_hsn_set", { p_supplier: supplier, p_product: product, p_hsn: code });
  if (error) return failed(error, "save the HSN code");
  refresh(supplier);
  return { ok: true, message: code ? "HSN saved" : "HSN removed" };
}

export async function makeInvoice(supplierId: unknown, dispatchId: unknown): Promise<ActionResult<{ id: string }>> {
  const supplier = who(await actor(), supplierId);
  if (typeof supplier !== "string") return supplier;
  const dispatch = idOf(dispatchId);
  if (!dispatch) return { ok: false, message: "That dispatch was not found." };
  const db = await supplierDb();
  const { data, error } = await db.rpc("supplier_invoice_make", { p_supplier: supplier, p_dispatch: dispatch });
  if (error) return failed(error, "make the bill");
  refresh(supplier);
  return { ok: true, message: "Bill made", data: { id: String(data) } };
}

export async function cancelInvoice(supplierId: unknown, invoiceId: unknown, reason: unknown): Promise<ActionResult> {
  const supplier = who(await actor(), supplierId);
  if (typeof supplier !== "string") return supplier;
  const invoice = idOf(invoiceId);
  const why = typeof reason === "string" ? reason.trim() : "";
  if (!invoice) return { ok: false, message: "That bill was not found." };
  if (!why) return { ok: false, message: "Write why the bill is cancelled." };
  const db = await supplierDb();
  const { error } = await db.rpc("supplier_invoice_cancel", { p_supplier: supplier, p_invoice: invoice, p_reason: why.slice(0, 200) });
  if (error) return failed(error, "cancel the bill");
  refresh(supplier);
  return { ok: true, message: "Bill cancelled" };
}
