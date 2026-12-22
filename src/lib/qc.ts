// QC of a supplier's cartons at VRPRIME (20261222100000_qc.sql): types and sums for the screens (the words are in qc-text.ts). The database
// decides the light; `judge` is the same rule, for the preview and its test. Plain TypeScript with relative imports,
// so `node --test` can run it.

export type QcLight = "green" | "yellow" | "red";
export type QcVerdict = "open" | "approved" | "rejected";
export const PROBLEMS = ["leaking", "broken", "sticker", "wrong_product", "carton_damaged", "other"] as const;
export type QcProblem = (typeof PROBLEMS)[number];

export type QcCheck = {
  weightKg: number;
  /** What the carton should weigh, by the weights it was judged by. */
  expectedKg: number;
  pieceKg: number;
  byWeight: number;
  light: QcLight;
  /** Picked at random to be opened. */
  picked: boolean;
  weighed: number;
  counted: number | null;
  problems: QcProblem[];
  note: string | null;
  photo: string | null;
  verdict: QcVerdict;
};
export type QcCarton = { id: string; no: number; barcode: string; productId: string; product: string; units: number; check: QcCheck | null };
export type QcWeights = { pieces: number; kg: number; emptyKg: number; variation: number };
export type QcProduct = { id: string; name: string; units: number; weights: QcWeights | null };
export type QcDispatch = { id: string; name: string; startedAt: string | null; finishedAt: string | null; cartons: QcCarton[] };

export type WeighReason = "unknown" | "other_dispatch" | "not_loaded" | "void" | "no_weights" | "done";
export type WeighReply =
  | { ok: true; carton: string; light: QcLight; by_weight: number; picked: boolean }
  | { ok: false; reason: WeighReason; number?: number; challan_no?: number | null; product_id?: string };

/** The same rule as the database's supplier_qc_weigh. */
export function judge(kg: number, units: number, w: QcWeights): { light: QcLight; byWeight: number; expectedKg: number; pieceKg: number } {
  const pieceKg = w.kg / w.pieces;
  const expectedKg = w.emptyKg + units * pieceKg;
  const off = Math.abs(kg - expectedKg);
  const spread = (units * pieceKg * w.variation) / 100;
  const slack = 1e-9;
  return {
    pieceKg,
    expectedKg,
    byWeight: Math.max(0, Math.round((kg - w.emptyKg) / pieceKg)),
    light: off <= pieceKg / 2 + slack ? "green" : off > pieceKg / 2 + spread + slack ? "red" : "yellow",
  };
}

/** From how many pieces short a carton of `units` is surely red: fewer than that is yellow, to be counted. */
export function redFrom(units: number, variation: number): number {
  return Math.floor(0.5 + (units * variation) / 100 + 1e-9) + 1;
}

/** Whether approving needs a count by hand. */
export const needsCount = (c: Pick<QcCheck, "light" | "picked">): boolean => c.light !== "green" || c.picked;

/** The pieces a decided carton really has: counted, else its label's. */
export const realPieces = (c: QcCarton): number => c.check?.counted ?? c.units;

export type QcSums = {
  loaded: number;
  approved: number;
  rejected: number;
  /** Weighed, not yet approved or rejected. */
  open: number;
  /** Not weighed: still to come while checking, missing once finished. */
  left: number;
  leftPieces: number;
  /** Pieces short and extra by count, in the decided cartons. */
  short: number;
  extra: number;
  rejectedPieces: number;
  goodPieces: number;
};

export function qcSums(cartons: QcCarton[]): QcSums {
  const s: QcSums = { loaded: cartons.length, approved: 0, rejected: 0, open: 0, left: 0, leftPieces: 0, short: 0, extra: 0, rejectedPieces: 0, goodPieces: 0 };
  for (const c of cartons) {
    if (!c.check) {
      s.left += 1;
      s.leftPieces += c.units;
    } else if (c.check.verdict === "open") s.open += 1;
    else {
      const real = realPieces(c);
      s.short += Math.max(0, c.units - real);
      s.extra += Math.max(0, real - c.units);
      if (c.check.verdict === "approved") {
        s.approved += 1;
        s.goodPieces += real;
      } else {
        s.rejected += 1;
        s.rejectedPieces += real;
      }
    }
  }
  return s;
}

/** "20.5 kg", "12.345 kg": as many decimals as it has, at most 3. */
export function kgText(kg: number): string {
  return `${kg.toLocaleString("en-IN", { maximumFractionDigits: 3 })} kg`;
}

/** What someone typed as kg, or null. Takes a comma as the decimal point. */
export function kgOf(text: string): number | null {
  const t = text.trim().replace(",", ".");
  if (!/^\d{1,4}(\.\d{1,3})?$/.test(t)) return null;
  return Number(t);
}
