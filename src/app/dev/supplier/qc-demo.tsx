"use client";

import { useState } from "react";
import { QcDispatch, type QcActions } from "@/components/supplier/qc-dispatch";
import { QcLangSwitch } from "@/components/supplier/qc-lang";
import { QcList } from "@/components/supplier/qc-list";
import { PageTitle } from "@/components/ui";
import { judge, type QcCarton, type QcDispatch as Dispatch, type QcProduct } from "@/lib/qc";
import { QC_TEXT, type QcLang } from "@/lib/qc-text";

// The QC screens on sample data, saving in this page only (there is no database in the preview).

const PRODUCTS: QcProduct[] = [
  { id: "rat", name: "Rat Repellent 100ml", units: 148, weights: { pieces: 20, kg: 2.66, emptyKg: 0.8, variation: 1 } },
  { id: "kc", name: "Kitchen Cleaner 400ml", units: 24, weights: { pieces: 20, kg: 9.2, emptyKg: 0.6, variation: 1 } },
  { id: "tap", name: "Tap Cleaner 400ml", units: 24, weights: null },
];
const carton = (no: number, productId: string): QcCarton => {
  const p = PRODUCTS.find((x) => x.id === productId)!;
  return { id: `c${no}`, no, barcode: `10100010810050${String(no).padStart(2, "0")}`, productId, product: p.name, units: p.units, check: null };
};
const START: Dispatch = { id: "d", name: "B-04", startedAt: null, finishedAt: null, cartons: [1, 2, 3, 4].map((n) => carton(n, "rat")).concat([5, 6, 7].map((n) => carton(n, "kc")), [carton(8, "tap")]) };
// Picked to be opened, as the database picks at random.
const PICKED = ["c2", "c6"];

export function QcDemo({ list, lang }: { list: boolean; lang: QcLang }) {
  const [d, setD] = useState(START);
  const [products, setProducts] = useState(PRODUCTS);
  const patch = (id: string, check: (c: QcCarton) => QcCarton["check"]) => setD((old) => ({ ...old, startedAt: old.startedAt ?? new Date().toISOString(), cartons: old.cartons.map((c) => (c.id === id ? { ...c, check: check(c) } : c)) }));
  const actions: QcActions = {
    weigh: async (_d, code, kg) => {
      const c = d.cartons.find((x) => x.barcode === code);
      if (!c) return { ok: true, message: "", data: code === "1010001081009901" ? { ok: false, reason: "other_dispatch", number: 21, challan_no: 3 } : { ok: false, reason: "unknown" } };
      const w = products.find((p) => p.id === c.productId)!.weights;
      if (!w) return { ok: true, message: "", data: { ok: false, reason: "no_weights", product_id: c.productId } };
      const j = judge(Number(kg), c.units, w);
      const picked = PICKED.includes(c.id);
      patch(c.id, (old) => ({ weightKg: Number(kg), ...j, picked, weighed: (old.check?.weighed ?? 0) + 1, counted: null, problems: [], note: null, photo: null, verdict: "open" }));
      return { ok: true, message: "", data: { ok: true, carton: c.id, light: j.light, by_weight: j.byWeight, picked } };
    },
    decide: async (id, input) => {
      const i = input as { approve: boolean; counted: number | null; problems: []; note: string };
      patch(String(id), (c) => ({ ...c.check!, counted: i.counted, problems: i.problems, note: i.note || null, verdict: i.approve ? "approved" : "rejected" }));
      return { ok: true, message: i.approve ? "Carton approved" : "Carton rejected" };
    },
    undo: async (id) => {
      patch(String(id), (c) => ({ ...c.check!, verdict: "open" }));
      return { ok: true, message: "Opened again" };
    },
    finish: async (_d, done) => {
      setD((old) => ({ ...old, finishedAt: done ? new Date().toISOString() : null }));
      return { ok: true, message: done ? "QC finished" : "QC opened again" };
    },
    save: async (id, input) => {
      const w = input as { pieces: number; kg: number; emptyKg: number; variation: number };
      setProducts((old) => old.map((p) => (p.id === id ? { ...p, weights: w } : p)));
      return { ok: true, message: "Weights saved" };
    },
  };
  if (list) {
    const k = (c: QcCarton, short: number): QcCarton => ({ ...c, check: { weightKg: 20, expectedKg: 20.5, pieceKg: 0.133, byWeight: c.units - short, light: short ? "red" : "green", picked: false, weighed: 1, counted: short ? c.units - short : null, problems: [], note: null, photo: null, verdict: "approved" } });
    const at = "2026-12-21T11:30:00Z";
    return (
      <>
        <PageTitle title="Rajesh Industries: QC" sub={QC_TEXT[lang].listSub} action={<QcLangSwitch lang={lang} />} />
        <QcList
          lang={lang}
          base="/dev/supplier?view=qc&d="
          save={actions.save}
          products={products}
          dispatches={[
            { ...d, closedAt: at },
            { ...START, id: "x3", name: "B-03", startedAt: at, finishedAt: at, closedAt: at, cartons: START.cartons.map((c, n) => k(c, n === 1 ? 3 : 0)) },
            { ...START, id: "x2", name: "B-02", startedAt: at, finishedAt: at, closedAt: at, cartons: START.cartons.map((c) => k(c, 0)) },
          ]}
        />
      </>
    );
  }
  return (
    <>
      <PageTitle title="QC: B-04" sub="Rajesh Industries" action={<QcLangSwitch lang={lang} />} />
      <p className="mb-3 rounded-[12px] border border-line-soft bg-surface2 px-3 py-2 text-[13px]">
        Preview, sample data. Cartons 1010001081005001 to 5008; 5001 to 5004 should weigh 20.484 kg, 5005 to 5007 11.64 kg. 5002 and 5006 are picked to open. 1010001081009901 is of another dispatch.
      </p>
      <QcDispatch lang={lang} supplierId="preview" dispatch={d} products={products} actions={actions} />
    </>
  );
}
