"use server";

import { z } from "zod";
import { cleanCode, type ScanReply } from "@/lib/barcode";
import type { ActionResult } from "@/lib/types";
import { NOT_SIGNED_IN } from "@/server/action-helpers";
import { NOT_ALLOWED, UUID, actor, failed, refresh, supplierFor } from "@/server/supplier-actor";
import { supplierDb } from "@/server/supplier-data";

// The supplier's own barcodes for its supplies (20261221100000_barcode.sql). Who (the database checks each again):
//   make and cancel labels - the supplier's owner or VRPRIME
//   scan and undo - the warehouse person too (undo: his own scans of today)

const SERIAL = z.string().regex(/^201\d{13}$/);

export async function makeBoxLabels(itemId: unknown, count: unknown, qty: unknown): Promise<ActionResult<string[]>> {
  const who = await actor();
  if (!who) return NOT_SIGNED_IN;
  if (who.scanner) return NOT_ALLOWED;
  const id = UUID.safeParse(itemId);
  const n = z.number().int().min(1).max(500).safeParse(count);
  const q = z.number().positive().max(1e9).nullable().safeParse(qty ?? null);
  if (!id.success) return { ok: false, message: "Supply chuno." };
  if (!n.success) return { ok: false, message: "Kitne labels: 1 se 500 tak." };
  if (!q.success) return { ok: false, message: "1 box mein kitna hai, sahi likho." };
  const db = await supplierDb();
  const { data, error } = await db.rpc("supplier_boxes_make", { p_item: id.data, p_count: n.data, p_qty: q.data });
  if (error) return failed(error, "make the labels");
  refresh();
  return { ok: true, message: `${n.data} label ban gaye.`, data: (data as string[]) ?? [] };
}

export async function voidBoxLabel(serial: unknown): Promise<ActionResult> {
  const who = await actor();
  if (!who) return NOT_SIGNED_IN;
  if (who.scanner) return NOT_ALLOWED;
  const s = SERIAL.safeParse(serial);
  if (!s.success) return { ok: false, message: "Ye label nahi mila." };
  const db = await supplierDb();
  const { error } = await db.rpc("supplier_box_void", { p_serial: s.data });
  if (error) return failed(error, "cancel the label");
  refresh();
  return { ok: true, message: "Label cancel ho gaya." };
}

/** One scan. The answer says what happened, or why not, for the phone to show and sound. */
export async function scanBarcode(supplierId: unknown, code: unknown, action: unknown): Promise<ActionResult<ScanReply>> {
  const who = await actor();
  if (!who) return NOT_SIGNED_IN;
  const supplier = supplierFor(who, supplierId);
  const act = z.enum(["in", "used", "gone"]).safeParse(action);
  if (!supplier || !act.success || typeof code !== "string") return { ok: false, message: "Scan nahi hua. Dobara karo." };
  const db = await supplierDb();
  const { data, error } = await db.rpc("supplier_barcode_scan", { p_supplier: supplier, p_code: cleanCode(code), p_action: act.data });
  if (error) return failed(error, "save the scan");
  const reply = data as ScanReply;
  if (reply.ok) refresh();
  return { ok: true, message: "", data: reply };
}

export async function undoScan(scanId: unknown): Promise<ActionResult> {
  const who = await actor();
  if (!who) return NOT_SIGNED_IN;
  const id = z.number().int().positive().safeParse(scanId);
  if (!id.success) return { ok: false, message: "Ye scan nahi mila." };
  const db = await supplierDb();
  const { error } = await db.rpc("supplier_barcode_undo", { p_scan: id.data });
  if (error) return failed(error, "undo the scan");
  refresh();
  return { ok: true, message: "Scan wapas ho gaya." };
}
