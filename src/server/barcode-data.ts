import "server-only";
import type { BarcodeItem, BoxRow, BoxState, LogAction, ScanLogRow } from "@/lib/barcode";
import { staffItemName } from "@/lib/supplies";
import { notInstalled, soft, supplierDb } from "@/server/supplier-data";
import { loadItemStock } from "@/server/supplies-data";

// What the barcode screens read, as the signed-in person (the supplier's logins and VRPRIME; the database checks).

type CodeRow = { id: string; item_no: number; piece_code: string };
type BoxDb = { serial: string; item_id: string; qty: number | string; state: BoxState; printed_at: string; in_at: string | null; out_at: string | null };
type LogDb = { id: number | string; at: string; who: string; mine: boolean; item_id: string; serial: string | null; action: LogAction; qty: number | string; undone: boolean };

export type BarcodeData = { items: BarcodeItem[]; installed: boolean };

/** The supplier's supplies in use, each with its codes, stock and how many of its boxes are where. */
export async function loadBarcodeItems(supplierId: string): Promise<BarcodeData> {
  const db = await supplierDb();
  const [stock, codes, boxes] = await Promise.all([
    loadItemStock(supplierId),
    db.from("supplier_items").select("id, item_no, piece_code").eq("supplier_id", supplierId).limit(5000),
    db.from("supplier_boxes").select("item_id, state").eq("supplier_id", supplierId).in("state", ["printed", "in", "used", "gone"]).limit(100000),
  ]);
  if (!stock.installed || notInstalled(codes.error) || notInstalled(boxes.error)) return { items: [], installed: false };
  const code = new Map(soft("item codes", codes.error, codes.data as CodeRow[] | null, []).map((c) => [c.id, c]));
  const counts = new Map<string, BarcodeItem["boxes"]>();
  for (const b of soft("boxes", boxes.error, boxes.data as { item_id: string; state: BoxState }[] | null, [])) {
    const c = counts.get(b.item_id) ?? { printed: 0, in: 0, used: 0, gone: 0 };
    if (b.state !== "void") c[b.state] += 1;
    counts.set(b.item_id, c);
  }
  const items = stock.items
    .filter((i) => i.active && code.has(i.id))
    .map((i) => {
      const simple = staffItemName(i);
      return {
        id: i.id,
        name: i.name,
        simple: simple !== i.name ? simple : null,
        unit: i.unit,
        itemNo: code.get(i.id)!.item_no,
        pieceCode: code.get(i.id)!.piece_code,
        perBox: i.box_qty ?? null,
        onHand: i.on_hand,
        lowLevel: i.low_level,
        boxes: counts.get(i.id) ?? { printed: 0, in: 0, used: 0, gone: 0 },
      } satisfies BarcodeItem;
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  return { items, installed: true };
}

/** One supply's box labels, newest first (cancelled ones too, at the end of what is shown). */
export async function loadBoxes(supplierId: string, itemId: string): Promise<BoxRow[]> {
  const db = await supplierDb();
  const { data, error } = await db
    .from("supplier_boxes")
    .select("serial, item_id, qty, state, printed_at, in_at, out_at")
    .eq("supplier_id", supplierId)
    .eq("item_id", itemId)
    .order("printed_at", { ascending: false })
    .order("serial", { ascending: true })
    .limit(1000);
  return soft("boxes", error, data as BoxDb[] | null, []).map((b) => ({ serial: b.serial, qty: Number(b.qty), state: b.state, printedAt: b.printed_at, inAt: b.in_at, outAt: b.out_at }));
}

/** Box labels by serial, for printing; only this supplier's. */
export async function loadBoxesBySerial(supplierId: string, serials: string[]): Promise<(BoxRow & { itemId: string })[]> {
  if (!serials.length) return [];
  const db = await supplierDb();
  const { data, error } = await db.from("supplier_boxes").select("serial, item_id, qty, state, printed_at, in_at, out_at").eq("supplier_id", supplierId).in("serial", serials).limit(500);
  const rows = soft("boxes", error, data as BoxDb[] | null, []);
  const order = new Map(serials.map((s, i) => [s, i]));
  return rows
    .map((b) => ({ serial: b.serial, itemId: b.item_id, qty: Number(b.qty), state: b.state, printedAt: b.printed_at, inAt: b.in_at, outAt: b.out_at }))
    .sort((a, b) => (order.get(a.serial) ?? 0) - (order.get(b.serial) ?? 0));
}

/** Scans of the last `days` days, newest first, with who scanned. */
export async function loadScanLog(supplierId: string, days = 1): Promise<ScanLogRow[]> {
  const db = await supplierDb();
  const { data, error } = await db.rpc("supplier_barcode_log", { p_supplier: supplierId, p_days: days });
  return soft("barcode log", error, data as LogDb[] | null, []).map((r) => ({
    id: Number(r.id),
    at: r.at,
    who: r.who || "-",
    mine: Boolean(r.mine),
    itemId: r.item_id,
    serial: r.serial,
    action: r.action,
    qty: Number(r.qty),
    undone: Boolean(r.undone),
  }));
}
