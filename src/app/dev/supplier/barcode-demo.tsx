"use client";

import { useRef, useState } from "react";
import { BarcodeLabels } from "@/components/supplier/barcode-labels";
import { BarcodeScan } from "@/components/supplier/barcode-scan";
import type { BarcodeItem, BoxRow, BoxState, ScanReply } from "@/lib/barcode";
import type { ActionResult } from "@/lib/types";
import { BARCODE_BOXES, BARCODE_ITEMS, BARCODE_LOG } from "./barcode-sample";

// The barcode screens on sample data, saving in this page only (there is no database in the preview).

export function BarcodeScanDemo({ who }: { who: "owner" | "scanner" }) {
  const boxes = useRef(new Map(BARCODE_BOXES.map((b) => [b.serial, { ...b }])));
  const stock = useRef(new Map(BARCODE_ITEMS.map((i) => [i.id, i.onHand])));
  const next = useRef(1000);
  const scans = useRef(new Map<number, { serial: string | null; before: BoxState | null; itemId: string; qty: number }>());

  async function scan(_s: unknown, code: unknown, action: unknown): Promise<ActionResult<ScanReply>> {
    const c = String(code).replace(/\s+/g, "");
    const reply = (r: ScanReply): ActionResult<ScanReply> => ({ ok: true, message: "", data: r });
    const box = boxes.current.get(c);
    const item = BARCODE_ITEMS.find((i) => (box ? i.id === box.itemId : i.pieceCode === c));
    if (!item) return reply({ ok: false, reason: /^1\d{15}$/.test(c) ? "vrprime" : "unknown" });
    const id = next.current++;
    let qty = 0;
    if (box) {
      if (box.state === "void") return reply({ ok: false, reason: "void", name: item.name });
      if (action === "in") {
        if (box.state === "in") return reply({ ok: false, reason: "already_in", name: item.name });
        if (box.state !== "printed") return reply({ ok: false, reason: "already_out", name: item.name });
        qty = box.qty;
      } else {
        if (box.state === "printed") return reply({ ok: false, reason: "not_in", name: item.name });
        if (box.state !== "in") return reply({ ok: false, reason: "already_out", name: item.name });
        qty = action === "gone" ? -box.qty : 0;
      }
      scans.current.set(id, { serial: c, before: box.state, itemId: item.id, qty });
      box.state = action === "in" ? "in" : action === "used" ? "used" : "gone";
    } else {
      if (action === "used") return reply({ ok: false, reason: "piece_used", name: item.name });
      qty = action === "in" ? 1 : -1;
      scans.current.set(id, { serial: null, before: null, itemId: item.id, qty });
    }
    const now = (stock.current.get(item.id) ?? 0) + qty;
    stock.current.set(item.id, now);
    return reply({ ok: true, kind: box ? "box" : "piece", scan: id, item: item.id, name: item.simple ?? item.name, qty: box ? box.qty : 1, unit: item.unit, stock: now });
  }

  async function undo(id: unknown): Promise<ActionResult> {
    const s = scans.current.get(Number(id));
    if (!s) return { ok: false, message: "Preview mein sirf abhi ke scan wapas hote hain." };
    if (s.serial && s.before) boxes.current.get(s.serial)!.state = s.before;
    stock.current.set(s.itemId, (stock.current.get(s.itemId) ?? 0) - s.qty);
    scans.current.delete(Number(id));
    return { ok: true, message: "Scan wapas ho gaya." };
  }

  return (
    <>
      <p className="mx-auto mb-3 max-w-[560px] rounded-[12px] border border-line-soft bg-surface2 px-3 py-2 text-[13px]">
        Preview: try box <span className="font-mono">{BARCODE_BOXES.find((b) => b.state === "printed")?.serial}</span>, piece{" "}
        <span className="font-mono">{BARCODE_ITEMS[0].pieceCode}</span>, or a VRPRIME label <span className="font-mono">1010001081005768</span>.
      </p>
      <BarcodeScan
        supplierId="preview"
        items={BARCODE_ITEMS.map((i) => ({ id: i.id, name: i.simple ?? i.name, unit: i.unit }))}
        log={BARCODE_LOG.filter((r) => who === "owner" || r.mine)}
        undoAll={who === "owner"}
        labelsHref={who === "owner" ? "/dev/supplier?view=barcodelabels" : undefined}
        scan={scan}
        undo={undo}
      />
    </>
  );
}

export function BarcodeLabelsDemo({ item }: { item?: string }) {
  const [extra, setExtra] = useState<BoxRow[]>([]);
  const chosen: BarcodeItem = BARCODE_ITEMS.find((i) => i.id === item) ?? BARCODE_ITEMS[0];
  async function make(_item: unknown, count: unknown, qty: unknown): Promise<ActionResult<string[]>> {
    const made = Array.from({ length: Number(count) }, (_, n) => `201${String(chosen.itemNo).padStart(5, "0")}${String(70000000 + extra.length + n).padStart(8, "0")}`);
    setExtra((old) => [...made.map((serial) => ({ serial, qty: Number(qty ?? chosen.perBox ?? 1), state: "printed" as const, printedAt: new Date().toISOString(), inAt: null, outAt: null })), ...old]);
    return { ok: true, message: `${made.length} label ban gaye.`, data: made };
  }
  const boxes = [...extra, ...BARCODE_BOXES.filter((b) => b.itemId === chosen.id)];
  return <BarcodeLabels items={BARCODE_ITEMS} chosen={chosen} boxes={boxes} printHref="/dev/supplier/barcode-pdf" base="/dev/supplier?view=barcodelabels" scanHref="/dev/supplier?view=barcode" make={make} />;
}
