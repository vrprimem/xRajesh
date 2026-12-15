"use client";

import { useState } from "react";
import { mainUnit, type UnitTotals } from "@/lib/stock-totals";
import { formatQty, UNIT_LABEL, type ItemUnit } from "@/lib/supplies";

/**
 * The sums of what is filtered, as big tiles: in stock (when given), came in (+), went out (−) and net, one unit at a
 * time; a switch picks the unit when the filter mixes pieces, kg, litres or metres. `caption` says what was summed
 * ("9 supplies · 16 Nov – 15 Dec").
 */
export function TotalsTiles({ totals, caption, label = "Totals" }: { totals: UnitTotals[]; caption: string; label?: string }) {
  const [picked, setPicked] = useState<ItemUnit | null>(null);
  const unit = picked && totals.some((t) => t.unit === picked) ? picked : mainUnit(totals);
  const t = totals.find((x) => x.unit === unit);
  if (!t) return null;
  const q = (n: number) => formatQty(Math.abs(n), t.unit);
  const tiles = [
    ...(t.stock !== null ? [{ key: "stock", label: "In stock now", value: q(t.stock), tone: "text-ink", sub: `${t.supplies} ${t.supplies === 1 ? "supply" : "supplies"}` }] : []),
    { key: "in", label: "Came in (+)", value: `+${q(t.cameIn)}`, tone: "text-ok", sub: "goods in, purchases, counts up" },
    { key: "out", label: "Went out (−)", value: `−${q(t.wentOut)}`, tone: "text-bad", sub: "used in production, counts down" },
    { key: "net", label: "Net", value: `${t.net > 0 ? "+" : t.net < 0 ? "−" : ""}${q(t.net)}`, tone: t.net > 0 ? "text-ok" : t.net < 0 ? "text-bad" : "text-ink", sub: t.net < 0 ? "stock went down" : t.net > 0 ? "stock went up" : "no change" },
  ];

  return (
    <section aria-label={label} className="rounded-2xl border border-line-soft bg-surface p-3">
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <p className="text-[14px] font-semibold">
          {label} <span className="font-normal text-muted">· {caption}</span>
        </p>
        {totals.length > 1 ? (
          <div role="radiogroup" aria-label="Unit" className="flex flex-wrap gap-1.5">
            {totals.map((x) => (
              <button
                key={x.unit}
                type="button"
                role="radio"
                aria-checked={x.unit === unit}
                onClick={() => setPicked(x.unit)}
                className={`focus-ring h-8 rounded-full border px-3 text-[13px] font-medium ${x.unit === unit ? "border-ink bg-ink text-canvas" : "border-frame bg-surface text-ink"}`}
              >
                {UNIT_LABEL[x.unit]}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      <div className={`grid grid-cols-2 gap-2 ${tiles.length === 4 ? "min-[700px]:grid-cols-4" : "min-[700px]:grid-cols-3"}`}>
        {tiles.map((x) => (
          <div key={x.key} className="sp-card px-3 py-2.5">
            <p className="t-caption">{x.label}</p>
            <p className={`mt-0.5 text-[20px] font-semibold leading-tight tabular-nums ${x.tone}`}>{x.value}</p>
            <p className="t-caption mt-0.5 text-[12px]">{x.sub}</p>
          </div>
        ))}
      </div>
      <p className="t-caption mt-2 text-[12px]">
        {t.changes} {t.changes === 1 ? "change" : "changes"} in {UNIT_LABEL[t.unit].toLowerCase()}
        {totals.length > 1 ? " · pieces, kg, litres and metres are added up separately" : ""}
      </p>
    </section>
  );
}
