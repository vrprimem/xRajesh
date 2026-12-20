"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { ProductPhoto } from "@/components/supplier/product-photo";
import { ProductPicker } from "@/components/supplier/product-picker";
import { useToast } from "@/components/toast";
import { Card, Field, buttonClass } from "@/components/ui";
import { formatNumber, noun } from "@/lib/format";
import { cartonWeightFor } from "@/lib/supplier";
import { createDispatch } from "@/server/actions/supplier";
import type { ProductRow } from "@/server/supplier-data";

/** One line of the form. `weightSet`: the weight was typed in, so it no longer follows the pieces. */
export type Line = { key: number; product_id: string; cartons: string; units: string; weight: string; weightSet: boolean };
/** A product already on the dispatch: its cartons, and its line's pieces and weight. More of the same pieces join it. */
export type OnDispatch = { cartons: number; units: number; weight: number | null };
export type CleanLine = { product_id: string; cartons: number; units_per_carton: number; weight_per_carton?: number };

const whole = (v: string) => (/^\d+$/.test(v.trim()) ? Number(v.trim()) : NaN);
const kg = (v: string) => {
  const t = v.trim().replace(",", ".");
  return /^\d+(\.\d{1,3})?$/.test(t) ? Number(t) : NaN;
};

/** A new line for a product: its usual pieces and weight, or, when it is already on the dispatch, those of its line. */
export const freshLine = (p: ProductRow, key: number, on?: OnDispatch): Line => ({
  key,
  product_id: p.id,
  cartons: "",
  units: String(on ? on.units : p.units_per_carton),
  weight: on ? (on.weight ? String(on.weight) : "") : p.weight_per_carton ? String(p.weight_per_carton) : "",
  weightSet: false,
});

/** The lines ready to send, or what is wrong with them. */
export function checkLines(lines: Line[], existing?: Map<string, OnDispatch>): { problem: string } | { clean: CleanLine[] } {
  const clean: CleanLine[] = lines.map((l) => ({
    product_id: l.product_id,
    cartons: Number(l.cartons),
    units_per_carton: whole(l.units),
    weight_per_carton: l.weight.trim() ? kg(l.weight) : undefined,
  }));
  if (!clean.length) return { problem: "Add at least one product." };
  if (clean.some((l) => !Number.isInteger(l.cartons) || l.cartons < 1)) return { problem: "Every line needs a number of cartons, from 1." };
  if (clean.some((l) => !(l.units_per_carton >= 1 && l.units_per_carton <= 100000))) return { problem: "Every line needs its pieces per carton, a whole number from 1." };
  if (clean.some((l) => l.weight_per_carton !== undefined && !(l.weight_per_carton > 0 && l.weight_per_carton <= 1000))) return { problem: "A carton weight is in kg, above 0, for example 8.5. Or leave it empty." };
  // A product may come twice with other pieces (each gets its own labels), but the same pieces go with one weight:
  // labels are made by product and pieces.
  const weightOf = new Map<string, string>();
  for (const l of clean) {
    const key = `${l.product_id}:${l.units_per_carton}`;
    const w = l.weight_per_carton === undefined ? "" : String(l.weight_per_carton);
    if (weightOf.has(key) && weightOf.get(key) !== w) return { problem: "A product is on two lines with the same pieces but another weight. The same pieces go with one weight: make it one line, or change the pieces." };
    weightOf.set(key, w);
    const on = existing?.get(l.product_id);
    if (on && on.units === l.units_per_carton && on.weight && l.weight_per_carton !== undefined && Number(on.weight) !== l.weight_per_carton) {
      return { problem: `A product already on this dispatch has ${on.units} pieces a carton at ${on.weight} kg. Add those pieces at ${on.weight} kg, or other pieces with their own weight.` };
    }
  }
  return { clean };
}

/**
 * The products of a dispatch, a line each: product, cartons, pieces per carton and carton weight (the product's,
 * unless the boxes hold a different count or weigh differently this time: the weight follows the pieces until one is
 * typed in), with the totals. The same product can come again on its own line when some cartons hold other pieces
 * ("Same product, other pieces"). `existing`: products already on the dispatch; their line's pieces and weight are filled
 * in, and other pieces make their own labels.
 */
export function LinesEditor({
  products,
  photos,
  lines,
  onChange,
  existing,
  totalLabel = "Total",
}: {
  products: ProductRow[];
  photos: Record<string, string>;
  lines: Line[];
  onChange: (next: Line[]) => void;
  existing?: Map<string, OnDispatch>;
  totalLabel?: string;
}) {
  const byId = new Map(products.map((p) => [p.id, p]));
  const set = (key: number, patch: Partial<Line>) => onChange(lines.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const setPieces = (l: Line, units: string) => {
    const p = byId.get(l.product_id);
    if (l.weightSet || !p) return set(l.key, { units });
    const w = cartonWeightFor(p.weight_per_carton, p.units_per_carton, whole(units));
    set(l.key, { units, weight: w === null ? "" : String(w) });
  };
  // A new line starts with a product not on the form yet (and not on the dispatch), when there is one.
  const nextProduct = () => products.find((p) => !lines.some((l) => l.product_id === p.id) && !existing?.has(p.id)) ?? products[0];
  const totals = lines.reduce(
    (t, l) => {
      const n = Number(l.cartons);
      if (Number.isInteger(n) && n > 0) {
        t.cartons += n;
        t.units += n * (whole(l.units) || 0);
        const w = kg(l.weight);
        if (w > 0) t.kg += n * w;
        else t.unweighed += n;
      }
      return t;
    },
    { cartons: 0, units: 0, kg: 0, unweighed: 0 },
  );

  return (
    <>
      <div className="flex flex-col gap-3">
        {lines.map((l, i) => {
          const p = byId.get(l.product_id);
          const on = existing?.get(l.product_id);
          const n = Number(l.cartons);
          const pieces = whole(l.units);
          const w = kg(l.weight);
          return (
            <div key={l.key} className="grid grid-cols-2 items-end gap-2 rounded-[12px] border border-line-soft p-3 sm:grid-cols-[2fr_1fr_1fr_1fr_auto]">
              <div className="col-span-2 flex flex-col gap-1 text-[14px] text-muted sm:col-span-1">
                Product
                <span className="flex items-center gap-2">
                  <ProductPhoto src={photos[l.product_id]} name={p?.name ?? "the product"} size={48} />
                  <ProductPicker
                    products={products}
                    photos={photos}
                    label={`Product, line ${i + 1}`}
                    value={l.product_id}
                    note={(id) => (existing?.has(id) ? "on this dispatch" : lines.some((x) => x.product_id === id && x.key !== l.key) ? "already added" : null)}
                    onPick={(id) => {
                      const next = byId.get(id);
                      if (next) set(l.key, { ...freshLine(next, l.key, existing?.get(next.id)), cartons: l.cartons });
                    }}
                  />
                </span>
              </div>
              <label className="flex flex-col gap-1 text-[14px] text-muted">
                Cartons
                <input className="input" inputMode="numeric" aria-label={`Cartons, line ${i + 1}`} value={l.cartons} onChange={(e) => set(l.key, { cartons: e.target.value.replace(/\D/g, "") })} />
              </label>
              <label className="flex flex-col gap-1 text-[14px] text-muted">
                Pieces per carton
                <input className="input" inputMode="numeric" aria-label={`Pieces per carton, line ${i + 1}`} value={l.units} onChange={(e) => setPieces(l, e.target.value.replace(/\D/g, ""))} />
              </label>
              <label className="flex flex-col gap-1 text-[14px] text-muted">
                Carton weight (kg)
                <input
                  className="input"
                  inputMode="decimal"
                  placeholder="e.g. 8.5"
                  aria-label={`Carton weight in kg, line ${i + 1}`}
                  value={l.weight}
                  onChange={(e) => set(l.key, { weight: e.target.value.replace(/[^\d.,]/g, ""), weightSet: true })}
                />
              </label>
              <button type="button" aria-label={`Remove line ${i + 1}`} disabled={lines.length === 1} onClick={() => onChange(lines.filter((x) => x.key !== l.key))} className={buttonClass("ghost", "justify-self-end")}>
                Remove
              </button>
              {on ? (
                <p className="t-caption col-span-full">
                  Already on this dispatch: {formatNumber(on.cartons)} {noun(on.cartons, "carton")} with {on.units} pieces
                  {on.weight ? ` at ${formatNumber(on.weight)} kg` : ""}.{" "}
                  {pieces === on.units ? "These cartons join them." : `These ${pieces > 0 ? pieces : "other"} pieces get labels of their own.`}
                </p>
              ) : null}
              {/* Some cartons of this product hold another count this time: the same product again, on a line of its own. */}
              <button
                type="button"
                onClick={() => {
                  const k = Math.max(0, ...lines.map((x) => x.key)) + 1;
                  const at = lines.findIndex((x) => x.key === l.key);
                  onChange([...lines.slice(0, at + 1), { ...l, key: k, cartons: "", weightSet: false }, ...lines.slice(at + 1)]);
                }}
                className={buttonClass("ghost", "col-span-full justify-self-start text-[14px]")}
              >
                + Same product, other pieces
              </button>
              {p && Number.isInteger(n) && n > 0 && pieces > 0 ? (
                <p className="t-caption col-span-full">
                  {formatNumber(n * pieces)} {noun(n * pieces, "unit")}
                  {w > 0 ? ` · ${formatNumber(Math.round(n * w * 10) / 10)} kg in all` : " · no carton weight"}
                  {!on && pieces !== p.units_per_carton
                    ? ` · ${pieces} pieces a carton this time (usually ${p.units_per_carton})${!l.weightSet && w > 0 ? `: weight worked out from ${p.weight_per_carton} kg for ${p.units_per_carton}, check it on the scale` : ""}`
                    : ""}
                </p>
              ) : null}
            </div>
          );
        })}
        <div>
          <button
            type="button"
            onClick={() => {
              const p = nextProduct();
              if (p) onChange([...lines, freshLine(p, Math.max(0, ...lines.map((l) => l.key)) + 1, existing?.get(p.id))]);
            }}
            className={buttonClass("outline")}
          >
            Add another product
          </button>
        </div>
      </div>

      <p className="text-[15px]">
        {totalLabel}: <span className="font-semibold tabular-nums">{formatNumber(totals.cartons)}</span> {noun(totals.cartons, "carton")} ·{" "}
        <span className="tabular-nums">{formatNumber(totals.units)}</span> {noun(totals.units, "unit")}
        {totals.kg > 0 ? (
          <>
            {" "}
            · <span className="tabular-nums">{formatNumber(Math.round(totals.kg * 10) / 10)}</span> kg{totals.unweighed ? ` (and ${totals.unweighed} ${noun(totals.unweighed, "carton")} with no weight)` : ""}
          </>
        ) : null}
        . One label is issued per carton, printed with its pieces and weight.
      </p>
    </>
  );
}

/**
 * A new dispatch plan: the date, and products with the number of cartons, pieces per carton and carton weight.
 * Saving it issues exactly one label per carton, printed with its pieces and weight.
 * `base` is where dispatches live for this person (/supplier/dispatches, or VRPRIME's own page).
 */
export function DispatchForm({ supplierId, products, base, tomorrow, photos = {} }: { supplierId: string; products: ProductRow[]; base: string; tomorrow: string; photos?: Record<string, string> }) {
  const router = useRouter();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const active = products.filter((p) => p.active);
  const first = active[0];
  const [due, setDue] = useState(tomorrow);
  const [note, setNote] = useState("");
  const [lines, setLines] = useState<Line[]>(first ? [freshLine(first, 1)] : []);
  const [problem, setProblem] = useState("");

  const submit = () => {
    const checked = checkLines(lines);
    if ("problem" in checked) return setProblem(checked.problem);
    setProblem("");
    startTransition(async () => {
      const result = await createDispatch(supplierId, { due, note, lines: checked.clean });
      if (toast.result(result) && result.ok && result.data) router.push(`${base}/${result.data}`);
      else if (!result.ok) setProblem(result.message);
    });
  };

  if (!first) {
    return (
      <Card className="g-pad">
        <p className="t-card-title">No active products</p>
        <p className="t-caption mt-1">Add products first; a dispatch plan is made from them.</p>
      </Card>
    );
  }

  return (
    <Card className="g-pad">
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Dispatch date" htmlFor="sd-due" required>
            <input id="sd-due" type="date" className="input" value={due} onChange={(e) => setDue(e.target.value)} />
          </Field>
          <Field label="Note" htmlFor="sd-note" hint="Vehicle, driver or anything VRPRIME should know.">
            <input id="sd-note" className="input" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
        </div>

        <div className="flex flex-col gap-3">
          <p className="text-[15px] font-semibold">Products and cartons</p>
          <LinesEditor products={active} photos={photos} lines={lines} onChange={setLines} />
        </div>

        {problem ? <p className="t-caption font-semibold text-bad">{problem}</p> : null}
        <div className="flex gap-2">
          <button type="submit" disabled={pending} className={buttonClass("primary")}>
            {pending ? "Creating..." : "Create dispatch and labels"}
          </button>
          <button type="button" disabled={pending} onClick={() => router.push(base)} className={buttonClass("outline")}>
            Cancel
          </button>
        </div>
      </form>
    </Card>
  );
}
