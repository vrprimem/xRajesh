"use client";

import { useState } from "react";
import { useToast } from "@/components/toast";
import { Chip, buttonClass } from "@/components/ui";
import { kgOf, kgText, redFrom, type QcProduct } from "@/lib/qc";
import { QC_TEXT, answer, type QcLang } from "@/lib/qc-text";
import { setQcWeights } from "@/server/actions/qc";

const grams = (kg: number) => (kg * 1000).toLocaleString("en-IN", { maximumFractionDigits: 1 });

/** What one piece and one empty carton of a product weigh, by VRPRIME's own scale. */
export function QcWeightForm({ lang, product, onDone, save = setQcWeights }: { lang: QcLang; product: QcProduct; onDone?: () => void; save?: typeof setQcWeights }) {
  const toast = useToast();
  const t = QC_TEXT[lang];
  const w = product.weights;
  const [pieces, setPieces] = useState(String(w?.pieces ?? 20));
  const [kg, setKg] = useState(w ? String(w.kg) : "");
  const [empty, setEmpty] = useState(w ? String(w.emptyKg) : "");
  const [variation, setVariation] = useState(String(w?.variation ?? 1));
  const [busy, setBusy] = useState(false);
  const n = /^\d{1,5}$/.test(pieces.trim()) ? Number(pieces) : 0;
  const total = kgOf(kg);
  const box = kgOf(empty);
  const pct = kgOf(variation);
  const ready = n > 0 && total !== null && total > 0 && box !== null && pct !== null;

  async function submit() {
    setBusy(true);
    try {
      const result = await save(product.id, { pieces: n, kg: total, emptyKg: box, variation: pct });
      if (toast.result({ ...result, message: answer(lang, result.message) })) onDone?.();
    } catch {
      toast.show(t.offline, "bad");
    } finally {
      setBusy(false);
    }
  }

  const id = `w-${product.id}`;
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready && !busy) void submit();
      }}
    >
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <label className="flex flex-col gap-1" htmlFor={`${id}-n`}>
          <span className="t-caption">{t.piecesTogether}</span>
          <input id={`${id}-n`} className="input" inputMode="numeric" value={pieces} onChange={(e) => setPieces(e.target.value)} />
        </label>
        <label className="flex flex-col gap-1" htmlFor={`${id}-kg`}>
          <span className="t-caption">{t.theyWeigh}</span>
          <input id={`${id}-kg`} className="input" inputMode="decimal" placeholder={t.eg("2.640")} value={kg} onChange={(e) => setKg(e.target.value)} />
        </label>
        <label className="flex flex-col gap-1" htmlFor={`${id}-e`}>
          <span className="t-caption">{t.emptyCarton}</span>
          <input id={`${id}-e`} className="input" inputMode="decimal" placeholder={t.eg("0.850")} value={empty} onChange={(e) => setEmpty(e.target.value)} />
        </label>
        <label className="flex flex-col gap-1" htmlFor={`${id}-v`}>
          <span className="t-caption">{t.variation}</span>
          <input id={`${id}-v`} className="input" inputMode="decimal" value={variation} onChange={(e) => setVariation(e.target.value)} />
        </label>
      </div>
      <p className="t-caption">
        {ready ? `${t.works(grams(total / n), product.units, kgText(box + (product.units * total) / n))} ${t.redFrom(redFrom(product.units, pct))}` : t.weighHelp}
      </p>
      <div className="flex gap-2">
        <button type="submit" className={buttonClass("primary")} disabled={!ready || busy}>
          {busy ? t.saving : t.saveWeights}
        </button>
        {onDone && w ? (
          <button type="button" className={buttonClass("secondary")} onClick={onDone}>
            {t.cancel}
          </button>
        ) : null}
      </div>
    </form>
  );
}

/** Every product with its weights, to set or weigh again. */
export function QcWeightList({ lang, products, save }: { lang: QcLang; products: QcProduct[]; save?: typeof setQcWeights }) {
  const t = QC_TEXT[lang];
  const [open, setOpen] = useState<string | null>(null);
  return (
    <ul className="divide-y divide-line-soft">
      {products.map((p) => (
        <li key={p.id} className="py-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <div className="min-w-0 flex-1">
              <p className="text-[15px] font-semibold">{p.name}</p>
              <p className="t-caption">
                {p.weights ? t.weightLine(grams(p.weights.kg / p.weights.pieces), kgText(p.weights.emptyKg), p.units, kgText(p.weights.emptyKg + (p.units * p.weights.kg) / p.weights.pieces)) : t.cartonOf(p.units)}
              </p>
            </div>
            {p.weights ? null : <Chip tone="warn">{t.notWeighed}</Chip>}
            {open === p.id ? null : (
              <button type="button" className={buttonClass("row")} onClick={() => setOpen(p.id)} aria-label={`${p.weights ? t.weighAgain : t.setWeights}: ${p.name}`}>
                {p.weights ? t.weighAgain : t.setWeights}
              </button>
            )}
          </div>
          {open === p.id ? (
            <div className="mt-3">
              <QcWeightForm lang={lang} product={p} save={save} onDone={() => setOpen(null)} />
            </div>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
