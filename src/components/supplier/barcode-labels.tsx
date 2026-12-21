"use client";

import { useState } from "react";
import { Chip, PageTitle, buttonClass } from "@/components/ui";
import { PIECES_PER_PAGE, STATE_WORD, istDay, qtyText, type BarcodeItem, type BoxFormat, type BoxRow } from "@/lib/barcode";
import { formatDate } from "@/lib/format";
import { makeBoxLabels, voidBoxLabel } from "@/server/actions/barcode";

const FORMAT_WORD: Record<BoxFormat, string> = { "4x6": "4 × 6 thermal", a4: "A4 sheet" };
const BOX_COUNTS = [1, 4, 8, 16, 32, 48];
const PIECE_COUNTS = { "4x6": [8, 16, 40, 80], a4: [48, 96, 192] } as const;

/**
 * Rajesh's labels page (Hinglish): every supply with its stock and boxes; for one, make box labels and print them,
 * print its piece barcodes, and see or cancel its box labels.
 */
export function BarcodeLabels({
  items,
  chosen,
  boxes,
  printHref,
  base,
  scanHref,
  make = makeBoxLabels,
}: {
  items: BarcodeItem[];
  chosen: BarcodeItem | null;
  boxes: BoxRow[];
  printHref: string;
  base: string;
  scanHref?: string;
  /** The preview's stand-in (no database there); the real one otherwise. */
  make?: typeof makeBoxLabels;
}) {
  return (
    <div className="flex flex-col gap-4">
      <PageTitle title="Barcode labels" sub="Supply chuno, box ke labels banao aur print karo. Ye labels sirf aapke hain, VRPRIME ke labels se alag." action={scanHref ? <a href={scanHref} className={buttonClass("primary")}>Scan karo</a> : undefined} />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,340px)_minmax(0,1fr)]">
        <ul className="sp-card divide-y divide-line-soft self-start" aria-label="Supplies">
          {items.map((i) => (
            <li key={i.id}>
              <a href={`${base}${base.includes("?") ? "&" : "?"}item=${i.id}`} className={`flex items-center gap-3 px-3 py-2.5 ${chosen?.id === i.id ? "bg-accent-soft" : "hover:bg-surface2"}`} aria-current={chosen?.id === i.id ? "true" : undefined}>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[15px] font-semibold">{i.name}</p>
                  <p className="t-caption truncate">
                    Stock {qtyText(i.onHand, i.unit)} · {i.boxes.in} box andar
                  </p>
                </div>
                {i.boxes.printed ? <Chip tone="warn">{i.boxes.printed} scan baaki</Chip> : null}
              </a>
            </li>
          ))}
          {!items.length ? <li className="t-caption p-3">Abhi koi supply nahi hai. Pehle Supplies mein supply jodo.</li> : null}
        </ul>
        {chosen ? <ItemPanel key={chosen.id} item={chosen} boxes={boxes} printHref={printHref} make={make} /> : <p className="t-caption sp-card p-4">Left se ek supply chuno.</p>}
      </div>
    </div>
  );
}

function ItemPanel({ item, boxes, printHref, make }: { item: BarcodeItem; boxes: BoxRow[]; printHref: string; make: typeof makeBoxLabels }) {
  const [format, setFormat] = useState<BoxFormat>("4x6");
  // Any number, typed or picked (the user, 2026-12-21: "need a custom box as well").
  const [countText, setCountText] = useState(String(BOX_COUNTS[2]));
  const count = /^\d{1,3}$/.test(countText.trim()) ? Number(countText.trim()) : 0;
  const countOk = count >= 1 && count <= 500;
  const [pieceText, setPieceText] = useState("");
  const pieces = /^\d{1,4}$/.test(pieceText.trim()) ? Number(pieceText.trim()) : 0;
  const piecesOk = pieces >= 1 && pieces <= 2000;
  const [qty, setQty] = useState(item.perBox ? String(item.perBox) : "");
  const [made, setMade] = useState<string[]>([]);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [pieceFormat, setPieceFormat] = useState<BoxFormat>("4x6");
  const [showAll, setShowAll] = useState(false);

  const q = printHref.includes("?") ? "&" : "?";
  const boxHref = (serials: string[]) => `${printHref}${q}format=${format}&serials=${serials.join(",")}`;
  const waiting = boxes.filter((b) => b.state === "printed");
  const shown = showAll ? boxes : boxes.slice(0, 30);

  async function makeNow() {
    setBusy(true);
    setMessage(null);
    const result = await make(item.id, count, qty.trim() ? Number(qty) : null);
    setBusy(false);
    if (!result.ok) return setMessage({ ok: false, text: result.message });
    setMade(result.data ?? []);
    setMessage({ ok: true, text: result.message });
  }

  async function cancel(serial: string) {
    if (!window.confirm(`Label ${serial} cancel karna hai? Ye wapas nahi hoga.`)) return;
    const result = await voidBoxLabel(serial);
    setMessage({ ok: result.ok, text: result.message });
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <section className="sp-card p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="t-card-title">{item.name}</h2>
            {item.simple ? <p className="t-caption">{item.simple}</p> : null}
          </div>
          <p className="text-right">
            <span className="t-caption block">Stock</span>
            <span className="text-[22px] font-bold">{qtyText(item.onHand, item.unit)}</span>
          </p>
        </div>
        <dl className="mt-3 grid grid-cols-4 gap-2 text-center">
          {(["printed", "in", "used", "gone"] as const).map((s) => (
            <div key={s} className="rounded-[10px] bg-surface2 px-1 py-2">
              <dt className="t-caption">{STATE_WORD[s]}</dt>
              <dd className="text-[18px] font-bold">{item.boxes[s]}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="sp-card p-4">
        <h3 className="t-card-title">Naye box labels</h3>
        <p className="t-caption mt-1">Har box par ek label. Maal aane par box scan karo, stock apne aap judega.</p>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1">
            <span className="t-caption">1 box mein ({item.unit})</span>
            <input className="input w-[130px]" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} placeholder="jaise 300" />
          </label>
          <div className="flex flex-col gap-1">
            <span className="t-caption">Kitne labels</span>
            <div className="flex flex-wrap gap-1.5">
              {BOX_COUNTS.map((n) => (
                <button key={n} type="button" onClick={() => setCountText(String(n))} className={buttonClass(count === n ? "primary" : "row")} aria-pressed={count === n}>
                  {n}
                </button>
              ))}
              <input
                className="input w-[110px]"
                inputMode="numeric"
                aria-label="Kitne labels, apna number"
                placeholder="Apna no."
                value={BOX_COUNTS.includes(count) ? "" : countText}
                onChange={(e) => setCountText(e.target.value.replace(/\D/g, "").slice(0, 3))}
              />
            </div>
            {countText && !countOk ? <span className="text-[13px] font-semibold text-bad">1 se 500 tak likho.</span> : null}
          </div>
        </div>
        <FormatPick value={format} onChange={setFormat} note={format === "a4" ? "A4 par 16 labels (2 × 8), ready-cut sticker sheet ke hisaab se." : "Ek page par ek bada label, 4 × 6 inch."} />
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className={buttonClass("primary")} disabled={busy || !qty.trim() || !countOk} onClick={() => void makeNow()}>
            {busy ? "Ban rahe hain..." : countOk ? `${count} label banao` : "Label banao"}
          </button>
          {made.length ? (
            <a href={boxHref(made)} target="_blank" rel="noopener" className={buttonClass("secondary")}>
              Ye {made.length} print karo ({FORMAT_WORD[format]})
            </a>
          ) : null}
          {waiting.length && !made.length ? (
            <a href={boxHref(waiting.slice(0, 500).map((b) => b.serial))} target="_blank" rel="noopener" className={buttonClass("outline")}>
              Scan baaki {Math.min(waiting.length, 500)} labels phir se print karo
            </a>
          ) : null}
        </div>
        {message ? (
          <p className={`mt-2 text-[14px] font-semibold ${message.ok ? "text-ok" : "text-bad"}`} role="status">
            {message.text}
          </p>
        ) : null}
      </section>

      <section className="sp-card p-4">
        <h3 className="t-card-title">Piece barcode</h3>
        <p className="t-caption mt-1">
          Har piece par ek hi barcode: <span className="font-mono font-semibold">{item.pieceCode}</span>. Labels ke beech jagah aur katne ki line hai, aaram se kaato.
        </p>
        <FormatPick value={pieceFormat} onChange={setPieceFormat} note={`${PIECES_PER_PAGE[pieceFormat]} piece labels ek page par.`} />
        <div className="mt-3 flex flex-wrap gap-1.5">
          {PIECE_COUNTS[pieceFormat].map((n) => (
            <a key={n} href={`${printHref}${q}piece=${item.id}&format=${pieceFormat}&count=${n}`} target="_blank" rel="noopener" className={buttonClass("row")}>
              {n} print karo
            </a>
          ))}
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <input
            className="input w-[130px]"
            inputMode="numeric"
            aria-label="Kitne piece labels, apna number"
            placeholder="Apna no., jaise 37"
            value={pieceText}
            onChange={(e) => setPieceText(e.target.value.replace(/\D/g, "").slice(0, 4))}
          />
          {piecesOk ? (
            <a href={`${printHref}${q}piece=${item.id}&format=${pieceFormat}&count=${pieces}`} target="_blank" rel="noopener" className={buttonClass("primary")}>
              {pieces} print karo
            </a>
          ) : (
            <span className={`${buttonClass("primary")} pointer-events-none opacity-50`} aria-disabled="true">
              Print karo
            </span>
          )}
        </div>
        {pieceText && !piecesOk ? <p className="mt-1 text-[13px] font-semibold text-bad">1 se 2000 tak likho.</p> : null}
        {piecesOk && pieces % PIECES_PER_PAGE[pieceFormat] ? (
          <p className="t-caption mt-1">
            {Math.ceil(pieces / PIECES_PER_PAGE[pieceFormat])} page. Aakhri page par {pieces % PIECES_PER_PAGE[pieceFormat]} label honge, baaki jagah khaali.
          </p>
        ) : null}
      </section>

      <section className="sp-card p-4">
        <h3 className="t-card-title">Is supply ke box labels</h3>
        {boxes.length ? (
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-[14px]">
              <thead>
                <tr className="t-caption text-left">
                  <th className="py-1.5 pr-3 font-medium">Serial</th>
                  <th className="py-1.5 pr-3 font-medium">Box mein</th>
                  <th className="py-1.5 pr-3 font-medium">Kahan</th>
                  <th className="py-1.5 pr-3 font-medium">Bana</th>
                  <th className="py-1.5" />
                </tr>
              </thead>
              <tbody className="divide-y divide-line-soft">
                {shown.map((b) => (
                  <tr key={b.serial}>
                    <td className="py-1.5 pr-3 font-mono">{b.serial}</td>
                    <td className="py-1.5 pr-3">{qtyText(b.qty, item.unit)}</td>
                    <td className="py-1.5 pr-3">
                      <Chip tone={b.state === "in" ? "ok" : b.state === "printed" ? "warn" : b.state === "void" ? "bad" : "neutral"}>{STATE_WORD[b.state]}</Chip>
                    </td>
                    <td className="py-1.5 pr-3 whitespace-nowrap">{formatDate(istDay(b.printedAt))}</td>
                    <td className="py-1.5 text-right whitespace-nowrap">
                      {b.state !== "void" ? (
                        <a href={boxHref([b.serial])} target="_blank" rel="noopener" className="underline underline-offset-2">
                          Print
                        </a>
                      ) : null}
                      {b.state === "printed" ? (
                        <button type="button" className="ml-3 text-bad underline underline-offset-2" onClick={() => void cancel(b.serial)}>
                          Cancel
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {boxes.length > shown.length ? (
              <button type="button" className={`${buttonClass("row")} mt-2`} onClick={() => setShowAll(true)}>
                Sab {boxes.length} dikhao
              </button>
            ) : null}
          </div>
        ) : (
          <p className="t-caption mt-1">Abhi koi label nahi bana.</p>
        )}
      </section>
    </div>
  );
}

function FormatPick({ value, onChange, note }: { value: BoxFormat; onChange: (f: BoxFormat) => void; note: string }) {
  return (
    <div className="mt-3">
      <span className="t-caption">Printer</span>
      <div className="mt-1 flex flex-wrap gap-1.5">
        {(["4x6", "a4"] as const).map((f) => (
          <button key={f} type="button" onClick={() => onChange(f)} className={buttonClass(value === f ? "primary" : "row")} aria-pressed={value === f}>
            {FORMAT_WORD[f]}
          </button>
        ))}
      </div>
      <p className="t-caption mt-1">{note}</p>
    </div>
  );
}
