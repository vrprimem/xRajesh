"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/lib/types";
import { NOT_SIGNED_IN } from "@/server/action-helpers";
import { actor, failed, NOT_ALLOWED, supplierFor } from "@/server/supplier-actor";
import { supplierDb } from "@/server/supplier-data";

const priceSchema = z.object({
  kind: z.enum(["item", "product"]),
  id: z.string().uuid(),
  price: z.number().min(0, "The price must be 0 or more").max(100000000, "That price is too big"),
  gst: z.number().min(0, "GST is 0 to 40%").max(40, "GST is 0 to 40%"),
});

/**
 * Today's price of a supply (per its unit) or a product (per piece), with its GST. The supplier's owner for his own
 * supplier, and VRPRIME's owner and admin; the database refuses anyone else.
 */
export async function savePrice(supplierId: unknown, input: unknown): Promise<ActionResult> {
  const who = await actor();
  if (!who) return NOT_SIGNED_IN;
  if (who.scanner || (who.supplierOnly && !who.supplierOwner)) return NOT_ALLOWED;
  const supplier = supplierFor(who, supplierId);
  if (!supplier) return NOT_ALLOWED;
  const parsed = priceSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Check the price and GST." };
  const p = parsed.data;
  const db = await supplierDb();
  const { error } = await db.rpc("supplier_price_set", {
    p_supplier: supplier,
    p_item: p.kind === "item" ? p.id : null,
    p_product: p.kind === "product" ? p.id : null,
    p_price: p.price,
    p_gst: p.gst,
  });
  if (error) return failed(error, "save the price");
  revalidatePath("/supplier/pricing");
  revalidatePath(`/suppliers/${supplier}/pricing`);
  revalidatePath("/supplier/invoices");
  revalidatePath(`/suppliers/${supplier}/invoices`);
  return { ok: true, message: "Price saved" };
}
