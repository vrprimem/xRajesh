"use server";

import { z } from "zod";
import { PROBLEMS, type WeighReply } from "@/lib/qc";
import type { ActionResult } from "@/lib/types";
import { NOT_SIGNED_IN } from "@/server/action-helpers";
import { NOT_ALLOWED, UUID, actor, failed, refresh } from "@/server/supplier-actor";
import { supplierDb } from "@/server/supplier-data";

// QC of a supplier's cartons (20261222100000_qc.sql): VRPRIME's owner and admins only; the database checks again.

async function run<T>(fn: string, args: Record<string, unknown>, what: string, done: string): Promise<ActionResult<T>> {
  const db = await supplierDb();
  const { data, error } = await db.rpc(fn, args);
  if (error) return failed(error, what);
  refresh();
  return { ok: true, message: done, data: data as T };
}

async function refused(): Promise<ActionResult<never> | null> {
  const who = await actor();
  if (!who) return NOT_SIGNED_IN;
  return who.supplierOnly ? NOT_ALLOWED : null;
}

const NOT_UNDERSTOOD: ActionResult<never> = { ok: false, message: "That was not understood. Refresh the page and try again." };
const weightsSchema = z.object({
  pieces: z.number({ message: "Enter how many pieces you weighed together" }).int("Whole pieces only").min(1, "Weigh at least 1 piece").max(10000),
  kg: z.number({ message: "Enter what those pieces weigh, in kg" }).positive("Enter what those pieces weigh, in kg").max(1000),
  emptyKg: z.number({ message: "Enter what one empty carton weighs, in kg" }).min(0).max(100, "An empty carton is at most 100 kg"),
  variation: z.number({ message: "The normal variation is 0 to 10 percent" }).min(0, "The normal variation is 0 to 10 percent").max(10, "The normal variation is 0 to 10 percent"),
});

export async function setQcWeights(productId: unknown, input: unknown): Promise<ActionResult> {
  const no = await refused();
  if (no) return no;
  const id = UUID.safeParse(productId);
  if (!id.success) return NOT_UNDERSTOOD;
  const p = weightsSchema.safeParse(input);
  if (!p.success) return { ok: false, message: p.error.issues[0]?.message ?? "Check the weights." };
  return run("supplier_qc_weight_set", { p_product: id.data, p_pieces: p.data.pieces, p_kg: p.data.kg, p_empty_kg: p.data.emptyKg, p_variation: p.data.variation }, "save the weights", "Weights saved");
}

/** One carton weighed. With no kg it only says what a label is, and saves nothing. */
export async function weighCarton(dispatchId: unknown, code: unknown, kg: unknown): Promise<ActionResult<WeighReply>> {
  const no = await refused();
  if (no) return no;
  const p = z.object({ id: UUID, code: z.string().min(1).max(60), kg: z.number().positive().max(1000).nullable() }).safeParse({ id: dispatchId, code, kg });
  if (!p.success) return { ok: false, message: "Enter the carton's weight in kg." };
  return run<WeighReply>("supplier_qc_weigh", { p_dispatch: p.data.id, p_code: p.data.code, p_kg: p.data.kg }, "save the weight", "");
}

const decisionSchema = z.object({
  approve: z.boolean(),
  counted: z.number().int().min(0).max(100000).nullable(),
  problems: z.array(z.enum(PROBLEMS)).max(PROBLEMS.length),
  note: z.string().trim().max(500, "The note is up to 500 letters"),
  photo: z.string().max(300).nullable(),
});
export type QcDecision = z.infer<typeof decisionSchema>;

export async function decideCarton(cartonId: unknown, input: unknown): Promise<ActionResult> {
  const no = await refused();
  if (no) return no;
  const id = UUID.safeParse(cartonId);
  const p = decisionSchema.safeParse(input);
  if (!id.success) return NOT_UNDERSTOOD;
  if (!p.success) return { ok: false, message: p.error.issues[0]?.message ?? "Check the count." };
  return run(
    "supplier_qc_decide",
    { p_carton: id.data, p_approve: p.data.approve, p_counted: p.data.counted, p_problems: p.data.problems, p_note: p.data.note || null, p_photo: p.data.photo },
    "save the decision",
    p.data.approve ? "Carton approved" : "Carton rejected",
  );
}

export async function undoDecision(cartonId: unknown): Promise<ActionResult> {
  const no = await refused();
  if (no) return no;
  const id = UUID.safeParse(cartonId);
  if (!id.success) return NOT_UNDERSTOOD;
  return run("supplier_qc_undo", { p_carton: id.data }, "undo the decision", "Opened again");
}

export async function finishQc(dispatchId: unknown, done: unknown): Promise<ActionResult> {
  const no = await refused();
  if (no) return no;
  const id = UUID.safeParse(dispatchId);
  if (!id.success || typeof done !== "boolean") return NOT_UNDERSTOOD;
  return run("supplier_qc_finish", { p_dispatch: id.data, p_done: done }, "finish the QC", done ? "QC finished" : "QC opened again");
}
