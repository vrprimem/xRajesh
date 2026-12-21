// The supplier's own barcodes for its supplies (20261221100000_barcode.sql): types, the words on the screens (Hinglish,
// for Rajesh and Mahesh: the user, 2026-12-21) and small helpers. Plain TypeScript with relative imports, so
// `node --test` can run it.
//
// A box label's serial is 16 digits: 2, the place (01, the factory), the supply's number (5 digits), 8 random digits.
// A supply's piece barcode is 8 digits starting with 9. VRPRIME's inventory labels start with 1: never scanned here.

export type ScanAction = "in" | "used" | "gone";
export type BoxState = "printed" | "in" | "used" | "gone" | "void";
export type ScanReason = "unknown" | "vrprime" | "void" | "already_in" | "not_in" | "already_out" | "piece_used";
export type LogAction = "box_in" | "box_used" | "box_gone" | "piece_in" | "piece_gone";

export type ScanReply =
  | { ok: true; kind: "box" | "piece"; scan: number; item: string; name: string; qty: number; unit: string; stock: number }
  | { ok: false; reason: ScanReason; name?: string; at?: string };

export type BarcodeItem = {
  id: string;
  name: string;
  simple: string | null;
  unit: string;
  itemNo: number;
  pieceCode: string;
  perBox: number | null;
  onHand: number;
  lowLevel: number | null;
  boxes: Record<"printed" | "in" | "used" | "gone", number>;
};

export type BoxRow = { serial: string; qty: number; state: BoxState; printedAt: string; inAt: string | null; outAt: string | null };

export type ScanLogRow = { id: number; at: string; who: string; mine: boolean; itemId: string; serial: string | null; action: LogAction; qty: number; undone: boolean };

export const ACTIONS: ScanAction[] = ["in", "used", "gone"];

export const ACTION_WORD: Record<ScanAction, string> = {
  in: "Maal aaya",
  used: "Khatam hua",
  gone: "Bahar / Kharab",
};

export const ACTION_HINT: Record<ScanAction, string> = {
  in: "Box ya piece stock mein judega",
  used: "Box production mein khatam. Stock recipe se kam hota hai",
  gone: "Box wapas gaya ya kharab hua. Stock se kam hoga",
};

export const REASON_TEXT: Record<ScanReason, string> = {
  unknown: "Ye barcode nahi mila. Sahi label scan karo.",
  vrprime: "Ye VRPRIME ka label hai, aapka nahi. Isse yahan scan mat karo.",
  void: "Ye label cancel ho chuka hai. Box par naya label lagao.",
  already_in: "Ye box pehle hi stock mein hai. Do baar scan hua?",
  not_in: "Ye box abhi stock mein aaya hi nahi. Pehle 'Maal aaya' mein scan karo.",
  already_out: "Ye box pehle hi nikal chuka hai.",
  piece_used: "Piece ke liye 'Bahar / Kharab' chuno. 'Khatam hua' sirf box ke liye hai.",
};

export const STATE_WORD: Record<BoxState, string> = {
  printed: "Scan baaki",
  in: "Stock mein",
  used: "Khatam",
  gone: "Bahar gaya",
  void: "Cancel",
};

export const LOG_WORD: Record<LogAction, string> = {
  box_in: "Box aaya",
  box_used: "Box khatam",
  box_gone: "Box bahar",
  piece_in: "Piece aaya",
  piece_gone: "Piece bahar",
};

const UNIT_WORD: Record<string, string> = { pcs: "pcs", kg: "kg", litre: "L", metre: "m" };

/** "300 pcs", "12.5 kg". */
export function qtyText(qty: number, unit: string): string {
  const n = Number.isInteger(qty) ? qty.toLocaleString("en-IN") : qty.toLocaleString("en-IN", { maximumFractionDigits: 3 });
  return `${n} ${UNIT_WORD[unit] ?? unit}`;
}

/** What a scanner or a person typed, without spaces. */
export function cleanCode(raw: string): string {
  return raw.replace(/\s+/g, "").slice(0, 40);
}

export const isBoxSerial = (code: string) => /^201\d{13}$/.test(code);
export const isPieceCode = (code: string) => /^9\d{7}$/.test(code);

/** Serials as the label PDF route takes them: at most 500, each a box serial. */
export function serialList(raw: string | null | undefined): string[] {
  const list = (raw ?? "").split(",").map((s) => s.trim()).filter(isBoxSerial);
  return [...new Set(list)].slice(0, 500);
}

export type BoxFormat = "a4" | "4x6";
export type PieceFormat = "a4" | "4x6";
export const formatOf = (raw: string | null | undefined): BoxFormat => (raw === "a4" ? "a4" : "4x6");

/** How many piece labels make full pages: 8 a 4x6 label, 48 an A4 sheet. */
export const PIECES_PER_PAGE: Record<PieceFormat, number> = { "4x6": 8, a4: 48 };
export const BOXES_PER_PAGE: Record<BoxFormat, number> = { "4x6": 1, a4: 16 };

/** The day (in India) a moment falls on, as YYYY-MM-DD. */
export function istDay(iso: string): string {
  return new Date(Date.parse(iso) + 330 * 60000).toISOString().slice(0, 10);
}

/** "2:05 pm" in India. */
export function istTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });
}
