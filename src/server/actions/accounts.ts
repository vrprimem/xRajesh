"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { PAY_MODES } from "@/lib/accounts";
import type { ActionResult } from "@/lib/types";
import { NOT_SIGNED_IN } from "@/server/action-helpers";
import { actor, failed, idOf, NOT_ALLOWED } from "@/server/supplier-actor";
import { supplierDb } from "@/server/supplier-data";

// VRPRIME's payments to a supplier: its owner and admins only. A supplier login never gets here, and the database
// refuses anyone else too.

async function staffFor(supplierId: unknown): Promise<string | ActionResult<never>> {
  const a = await actor();
  if (!a) return NOT_SIGNED_IN;
  if (a.supplierOnly) return NOT_ALLOWED;
  return idOf(supplierId) ?? NOT_ALLOWED;
}

const paymentSchema = z.object({
  paid_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the day it was paid"),
  amount: z.coerce.number({ message: "Write the amount" }).positive("The amount is more than 0").max(1000000000, "That is too much"),
  mode: z.enum(PAY_MODES.map((m) => m.value) as [string, ...string[]], { message: "Choose how it was paid" }),
  reference: z.string().trim().max(80, "The reference is up to 80 letters").optional().default(""),
  note: z.string().trim().max(300, "The note is up to 300 letters").optional().default(""),
});

export async function addPayment(supplierId: unknown, input: unknown): Promise<ActionResult<{ id: string }>> {
  const supplier = await staffFor(supplierId);
  if (typeof supplier !== "string") return supplier;
  const parsed = paymentSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Check the payment." };
  const p = parsed.data;
  const db = await supplierDb();
  const { data, error } = await db.rpc("vrprime_payment_add", {
    p_supplier: supplier,
    p_paid_on: p.paid_on,
    p_amount: p.amount,
    p_mode: p.mode,
    p_reference: p.reference,
    p_note: p.note,
  });
  if (error) return failed(error, "save the payment");
  revalidatePath(`/suppliers/${supplier}/accounts`);
  return { ok: true, message: "Payment saved", data: { id: String(data) } };
}

export async function deletePayment(supplierId: unknown, paymentId: unknown): Promise<ActionResult> {
  const supplier = await staffFor(supplierId);
  if (typeof supplier !== "string") return supplier;
  const payment = idOf(paymentId);
  if (!payment) return { ok: false, message: "That payment was not found." };
  const db = await supplierDb();
  const { error } = await db.rpc("vrprime_payment_delete", { p_supplier: supplier, p_payment: payment });
  if (error) return failed(error, "take out the payment");
  revalidatePath(`/suppliers/${supplier}/accounts`);
  return { ok: true, message: "Payment taken out" };
}
