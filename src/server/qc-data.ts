import "server-only";
import type { QcCarton, QcDispatch, QcLight, QcProblem, QcProduct, QcVerdict } from "@/lib/qc";
import { dispatchName } from "@/lib/series";
import { everyRow, notInstalled, signedPhotos, soft, supplierDb } from "@/server/supplier-data";

// What the QC pages read: VRPRIME's owner and admins only (the database gives a supplier login no QC rows).

type WeightDb = { product_id: string; sample_pieces: number; sample_kg: number | string; empty_kg: number | string; variation_pct: number | string };
type CheckDb = {
  carton_id: string;
  dispatch_id: string;
  units: number;
  piece_kg: number | string;
  empty_kg: number | string;
  weight_kg: number | string;
  by_weight: number;
  light: QcLight;
  picked: boolean;
  weighed: number;
  counted: number | null;
  problems: QcProblem[];
  note: string | null;
  photo_path: string | null;
  verdict: QcVerdict;
};
type CartonDb = { id: string; dispatch_id: string; product_id: string; units: number; carton_no: number; barcode: string };
type DispatchDb = { id: string; number: number; challan_no: number | null; closed_at: string | null };
const CHECK = "carton_id, dispatch_id, units, piece_kg, empty_kg, weight_kg, by_weight, light, picked, weighed, counted, problems, note, photo_path, verdict";

export type QcData = { installed: boolean; products: QcProduct[]; dispatches: (QcDispatch & { closedAt: string | null })[] };

/** Products with what they weigh, and the dispatches that have left with every loaded carton's check: one, or the newest 30. */
export async function loadQc(supplierId: string, dispatchId?: string): Promise<QcData> {
  const db = await supplierDb();
  let q = db.from("supplier_dispatches").select("id, number, challan_no, closed_at").eq("supplier_id", supplierId).in("status", ["closed", "received"]);
  if (dispatchId) q = q.eq("id", dispatchId);
  const [weights, products, dispatches] = await Promise.all([
    db.from("supplier_qc_weights").select("product_id, sample_pieces, sample_kg, empty_kg, variation_pct").eq("supplier_id", supplierId).limit(1000),
    db.from("supplier_products").select("id, name, units_per_carton, active").eq("supplier_id", supplierId).order("name").limit(1000),
    q.order("number", { ascending: false }).limit(30),
  ]);
  if (notInstalled(weights.error)) return { installed: false, products: [], dispatches: [] };
  const byProduct = new Map(soft("QC weights", weights.error, weights.data as WeightDb[] | null, []).map((w) => [w.product_id, w]));
  const productRows = soft("products", products.error, products.data as { id: string; name: string; units_per_carton: number; active: boolean }[] | null, []);
  const names = new Map(productRows.map((p) => [p.id, p.name]));
  const rows = soft("dispatches", dispatches.error, dispatches.data as DispatchDb[] | null, []);
  const ids = rows.map((d) => d.id);
  const none = { data: [], error: null };
  const [cartons, checks, begun] = await Promise.all([
    ids.length ? everyRow<CartonDb>((a, b) => db.from("supplier_cartons").select("id, dispatch_id, product_id, units, carton_no, barcode").in("dispatch_id", ids).eq("status", "loaded").order("id").range(a, b)) : none,
    ids.length ? everyRow<CheckDb>((a, b) => db.from("supplier_qc_checks").select(CHECK).in("dispatch_id", ids).order("carton_id").range(a, b)) : none,
    ids.length ? db.from("supplier_qc_dispatches").select("dispatch_id, started_at, finished_at").in("dispatch_id", ids).limit(100) : none,
  ]);
  const checkRows = soft<CheckDb[]>("QC checks", checks.error, checks.data, []);
  const photos = dispatchId ? await signedPhotos(checkRows.map((c) => c.photo_path)) : new Map<string, string>();
  const byCarton = new Map(checkRows.map((c) => [c.carton_id, c]));
  const states = new Map(((begun.data ?? []) as { dispatch_id: string; started_at: string; finished_at: string | null }[]).map((s) => [s.dispatch_id, s]));
  const all = soft<CartonDb[]>("cartons", cartons.error, cartons.data, []);
  const cartonOf = (c: CartonDb): QcCarton => {
    const k = byCarton.get(c.id);
    return {
      id: c.id,
      no: c.carton_no,
      barcode: c.barcode,
      productId: c.product_id,
      product: names.get(c.product_id) ?? "Unknown product",
      units: c.units,
      check: k
        ? {
            weightKg: Number(k.weight_kg),
            expectedKg: Number(k.empty_kg) + k.units * Number(k.piece_kg),
            pieceKg: Number(k.piece_kg),
            byWeight: k.by_weight,
            light: k.light,
            picked: k.picked,
            weighed: k.weighed,
            counted: k.counted,
            problems: k.problems ?? [],
            note: k.note,
            photo: (k.photo_path && photos.get(k.photo_path)) || null,
            verdict: k.verdict,
          }
        : null,
    };
  };
  return {
    installed: true,
    products: productRows
      .filter((p) => p.active || byProduct.has(p.id) || all.some((c) => c.product_id === p.id))
      .map((p) => {
        const w = byProduct.get(p.id);
        return { id: p.id, name: p.name, units: p.units_per_carton, weights: w ? { pieces: w.sample_pieces, kg: Number(w.sample_kg), emptyKg: Number(w.empty_kg), variation: Number(w.variation_pct) } : null };
      }),
    dispatches: rows.map((d) => ({
      id: d.id,
      name: dispatchName(d),
      closedAt: d.closed_at,
      startedAt: states.get(d.id)?.started_at ?? null,
      finishedAt: states.get(d.id)?.finished_at ?? null,
      cartons: all.filter((c) => c.dispatch_id === d.id).map(cartonOf).sort((a, b) => a.no - b.no),
    })),
  };
}
