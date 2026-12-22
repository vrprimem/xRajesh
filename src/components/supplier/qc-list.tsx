import Link from "next/link";
import { QcWeightList } from "@/components/supplier/qc-weights";
import { Card, Chip, EmptyState, SectionHead } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { qcSums, type QcDispatch, type QcProduct } from "@/lib/qc";
import { QC_TEXT, whenText, type QcLang } from "@/lib/qc-text";
import type { setQcWeights } from "@/server/actions/qc";

/** The dispatches that have left the supplier, each with how far its check is, and what each product weighs. */
export function QcList({ lang, dispatches, products, base, save }: { lang: QcLang; dispatches: (QcDispatch & { closedAt: string | null })[]; products: QcProduct[]; base: string; save?: typeof setQcWeights }) {
  const t = QC_TEXT[lang];
  const missing = products.filter((p) => !p.weights).length;
  return (
    <div className="flex flex-col gap-4">
      {dispatches.length ? (
        <Card className="g-pad">
          <SectionHead title={t.dispatches} sub={t.dispatchesSub} />
          <ul className="divide-y divide-line-soft">
            {dispatches.map((d) => {
              const s = qcSums(d.cartons);
              const found = [
                s.short ? t.piecesShort(s.short) : "",
                s.extra ? t.piecesExtra(s.extra) : "",
                s.rejected ? t.rejectedCount(s.rejected) : "",
                d.finishedAt && s.left ? t.missingCount(s.left) : "",
              ].filter(Boolean);
              return (
                <li key={d.id}>
                  <Link href={`${base}/${d.id}`} className="focus-ring flex flex-wrap items-center gap-x-3 gap-y-1 rounded-[10px] py-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-[15px] font-semibold">{d.name}</p>
                      <p className="t-caption">
                        {d.closedAt ? `${t.left(whenText(lang, formatDateTime(d.closedAt)))} · ` : ""}
                        {d.startedAt ? t.cartonsWeighed(s.loaded - s.left, s.loaded) : t.cartons(s.loaded)}
                        {found.length ? ` · ${found.join(", ")}` : ""}
                      </p>
                    </div>
                    {d.finishedAt ? found.length ? <Chip tone="bad">{t.finishedBad}</Chip> : <Chip tone="ok">{t.finishedOk}</Chip> : d.startedAt ? <Chip tone="info">{t.checking}</Chip> : <Chip>{t.notChecked}</Chip>}
                  </Link>
                </li>
              );
            })}
          </ul>
        </Card>
      ) : (
        <EmptyState title={t.empty} body={t.emptyBody} />
      )}
      <Card className="g-pad">
        <SectionHead title={t.weights} sub={missing ? t.weightsMissing(missing) : t.weightsOk} />
        <p className="t-caption">{t.weightsHelp}</p>
        <QcWeightList lang={lang} products={products} save={save} />
      </Card>
    </div>
  );
}
