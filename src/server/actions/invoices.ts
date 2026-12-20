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

const gstOf = (v: unknown): number | null | "bad" => {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) && n >= 0 && n <= 40 ? Math.round(n * 100) / 100 : "bad";
};

/** A product's own bill settings: its name on the bill, HSN and GST (each may be empty). */
export async function saveProductBill(supplierId: unknown, productId: unknown, input: unknown): Promise<ActionResult> {
  const supplier = who(await actor(), supplierId);
  if (typeof supplier !== "string") return supplier;
  const product = idOf(productId);
  const i = (input ?? {}) as { title?: unknown; hsn?: unknown; gst?: unknown };
  const title = typeof i.title === "string" ? i.title.trim() : "";
  const hsn = typeof i.hsn === "string" ? i.hsn.trim() : "";
  const gst = gstOf(i.gst);
  if (!product) return { ok: false, message: "That product was not found." };
  if (title.length > 120) return { ok: false, message: "A name for the bill is up to 120 letters." };
  if (hsn && !/^[0-9]{4,8}$/.test(hsn)) return { ok: false, message: "An HSN code is 4 to 8 digits." };
  if (gst === "bad") return { ok: false, message: "GST is 0 to 40 %." };
  const db = await supplierDb();
  const { error } = await db.rpc("supplier_product_bill_set", { p_supplier: supplier, p_product: product, p_title: title, p_hsn: hsn, p_gst: gst });
  if (error) return failed(error, "save the product's bill settings");
  refresh(supplier);
  return { ok: true, message: "Saved" };
}

/** Makes or changes a bill name: its title, HSN, GST and the products billed under it. */
export async function saveBillGroup(supplierId: unknown, groupId: unknown, input: unknown): Promise<ActionResult<{ id: string }>> {
  const supplier = who(await actor(), supplierId);
  if (typeof supplier !== "string") return supplier;
  const group = groupId == null || groupId === "" ? null : idOf(groupId);
  const i = (input ?? {}) as { title?: unknown; hsn?: unknown; gst?: unknown; products?: unknown };
  const title = typeof i.title === "string" ? i.title.trim() : "";
  const hsn = typeof i.hsn === "string" ? i.hsn.trim() : "";
  const gst = gstOf(i.gst);
  const products = Array.isArray(i.products) ? i.products.map(idOf) : [];
  if (groupId != null && groupId !== "" && !group) return { ok: false, message: "That bill name was not found." };
  if (!title || title.length > 120) return { ok: false, message: "Write the name for the bill (up to 120 letters)." };
  if (!/^[0-9]{4,8}$/.test(hsn)) return { ok: false, message: "An HSN code is 4 to 8 digits." };
  if (gst === null || gst === "bad") return { ok: false, message: "Pick the GST %." };
  if (!products.length || products.some((p) => !p)) return { ok: false, message: "Pick the products billed under this name." };
  const db = await supplierDb();
  const { data, error } = await db.rpc("supplier_bill_group_save", { p_supplier: supplier, p_group: group, p_title: title, p_hsn: hsn, p_gst: gst, p_products: products });
  if (error) return failed(error, "save the bill name");
  refresh(supplier);
  return { ok: true, message: "Bill name saved", data: { id: String(data) } };
}

export async function deleteBillGroup(supplierId: unknown, groupId: unknown): Promise<ActionResult> {
  const supplier = who(await actor(), supplierId);
  if (typeof supplier !== "string") return supplier;
  const group = idOf(groupId);
  if (!group) return { ok: false, message: "That bill name was not found." };
  const db = await supplierDb();
  const { error } = await db.rpc("supplier_bill_group_delete", { p_supplier: supplier, p_group: group });
  if (error) return failed(error, "delete the bill name");
  refresh(supplier);
  return { ok: true, message: "Bill name deleted" };
}

export async function makeInvoice(supplierId: unknown, dispatchId: unknown, challanNo: unknown): Promise<ActionResult<{ id: string }>> {
  const supplier = who(await actor(), supplierId);
  if (typeof supplier !== "string") return supplier;
  const dispatch = idOf(dispatchId);
  const challan = typeof challanNo === "string" ? challanNo.trim() : "";
  if (!dispatch) return { ok: false, message: "That dispatch was not found." };
  if (!challan || challan.length > 60) return { ok: false, message: "Write the challan number of this dispatch." };
  const db = await supplierDb();
  const { data, error } = await db.rpc("supplier_invoice_make", { p_supplier: supplier, p_dispatch: dispatch, p_challan: challan });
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
