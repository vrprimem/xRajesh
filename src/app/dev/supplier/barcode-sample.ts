import type { BarcodeItem, BoxRow, ScanLogRow } from "@/lib/barcode";

// Sample supplies, box labels and today's scans for the barcode screens in the preview (not real data).

const today = new Date();
const at = (h: number, m: number) => {
  const d = new Date(today);
  d.setUTCHours(h - 5, m - 30, 0, 0);
  return d.toISOString();
};

export const BARCODE_ITEMS: BarcodeItem[] = [
  { id: "bc-bottle", name: "PET Bottle 500ml Clear", simple: "500ml Bottle", unit: "pcs", itemNo: 1, pieceCode: "90418273", perBox: 300, onHand: 900, lowLevel: 500, boxes: { printed: 2, in: 3, used: 4, gone: 0 } },
  { id: "bc-trigger", name: "Trigger Spray Head White 28mm", simple: "Trigger", unit: "pcs", itemNo: 2, pieceCode: "97730512", perBox: 500, onHand: 500, lowLevel: 1000, boxes: { printed: 0, in: 1, used: 2, gone: 1 } },
  { id: "bc-chem", name: "Kitchen Degreaser Concentrate", simple: null, unit: "kg", itemNo: 3, pieceCode: "93306641", perBox: 25, onHand: 50, lowLevel: 25, boxes: { printed: 1, in: 2, used: 0, gone: 0 } },
  { id: "bc-label", name: "Front Sticker Kitchen Cleaner", simple: "Kitchen sticker", unit: "pcs", itemNo: 4, pieceCode: "95127780", perBox: 1000, onHand: 0, lowLevel: 500, boxes: { printed: 0, in: 0, used: 0, gone: 0 } },
];

const box = (itemId: string, no: number, rand: string, qty: number, state: BoxRow["state"], h: number): BoxRow & { itemId: string } => ({
  serial: `201${String(no).padStart(5, "0")}${rand}`,
  itemId,
  qty,
  state,
  printedAt: at(h, 5),
  inAt: state === "printed" || state === "void" ? null : at(h + 1, 10),
  outAt: state === "used" || state === "gone" ? at(h + 2, 40) : null,
});

export const BARCODE_BOXES = [
  box("bc-bottle", 1, "48213907", 300, "printed", 10),
  box("bc-bottle", 1, "48213908", 300, "printed", 10),
  box("bc-bottle", 1, "11930245", 300, "in", 9),
  box("bc-bottle", 1, "11930246", 300, "in", 9),
  box("bc-bottle", 1, "11930247", 300, "in", 9),
  box("bc-bottle", 1, "60028114", 300, "used", 8),
  box("bc-bottle", 1, "60028115", 300, "used", 8),
  box("bc-bottle", 1, "60028116", 300, "used", 8),
  box("bc-bottle", 1, "60028117", 300, "used", 8),
  box("bc-bottle", 1, "60028118", 300, "void", 8),
  box("bc-trigger", 2, "25510390", 500, "in", 9),
  box("bc-trigger", 2, "25510391", 500, "used", 9),
  box("bc-trigger", 2, "25510392", 500, "used", 9),
  box("bc-trigger", 2, "25510393", 500, "gone", 9),
  box("bc-chem", 3, "88104420", 25, "printed", 11),
  box("bc-chem", 3, "88104421", 25, "in", 10),
  box("bc-chem", 3, "88104422", 25, "in", 10),
];

export const BARCODE_LOG: ScanLogRow[] = [
  { id: 9, at: at(12, 40), who: "Mahesh", mine: true, itemId: "bc-bottle", serial: BARCODE_BOXES[5].serial, action: "box_used", qty: 0, undone: false },
  { id: 8, at: at(12, 15), who: "Mahesh", mine: true, itemId: "bc-trigger", serial: BARCODE_BOXES[13].serial, action: "box_gone", qty: -500, undone: false },
  { id: 7, at: at(11, 50), who: "Rajesh", mine: false, itemId: "bc-chem", serial: BARCODE_BOXES[15].serial, action: "box_in", qty: 25, undone: false },
  { id: 6, at: at(11, 2), who: "Mahesh", mine: true, itemId: "bc-bottle", serial: null, action: "piece_in", qty: 1, undone: true },
  { id: 5, at: at(10, 30), who: "Mahesh", mine: true, itemId: "bc-bottle", serial: BARCODE_BOXES[2].serial, action: "box_in", qty: 300, undone: false },
];
