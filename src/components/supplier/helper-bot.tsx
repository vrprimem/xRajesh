"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { SignalLight } from "@/components/supplier/signal-list";
import { answer, BOT_CHIPS, type BotAnswer, type BotData } from "@/lib/helper-bot";
import { helperData } from "@/server/actions/helper";

type Turn = { q: string; a: BotAnswer };

/**
 * "Pucho": a small helper in the corner of Rajesh's screens. He types (or taps) a question in Hinglish and gets a short
 * answer from his own data, with a link to the page. `data`: sample answers for the preview; otherwise his data is read
 * when he opens it.
 */
export function HelperBot({ data: sample }: { data?: BotData }) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<BotData | null>(sample ?? null);
  const [failed, setFailed] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [q, setQ] = useState("");
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open || data) return;
    let live = true;
    helperData()
      .then((d) => live && (d ? setData(d) : setFailed(true)))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [open, data]);

  useEffect(() => {
    if (turns.length) end.current?.scrollIntoView({ block: "end" });
  }, [turns]);

  const ask = (text: string) => {
    if (!text.trim() || !data) return;
    setTurns((t) => [...t.slice(-9), { q: text.trim(), a: answer(text, data) }]);
    setQ("");
  };

  return (
    <>
      {/* Room under the page, so the button never covers its last line. */}
      <div aria-hidden className="h-14 print:hidden" />
      {open ? (
        <section
          aria-label="Pucho helper"
          className="fixed bottom-[calc(5.25rem+env(safe-area-inset-bottom))] right-3 left-3 z-40 flex max-h-[70vh] flex-col overflow-hidden rounded-[18px] border border-frame bg-canvas shadow-2xl min-[700px]:left-auto min-[700px]:bottom-6 min-[700px]:w-[380px]"
        >
          <header className="flex items-center justify-between border-b border-line-soft px-4 py-3">
            <p className="text-[15px] font-semibold text-ink">Pucho · jaldi dekho</p>
            <button type="button" onClick={() => setOpen(false)} aria-label="Close helper" className="h-8 w-8 rounded-full text-[18px] text-muted hover:bg-row-hover">
              ×
            </button>
          </header>
          <div className="flex-1 overflow-y-auto px-4 py-3 text-[14.5px]">
            <p className="text-muted">Namaste Rajesh ji! Kuch bhi pucho, ya neeche se chuno.</p>
            {!data && !failed ? <p className="t-caption mt-2">Data aa raha hai…</p> : null}
            {failed ? <p className="mt-2 text-bad">Abhi data nahi mila. Thodi der baad try karo.</p> : null}
            {turns.map((t, i) => (
              <div key={i} className="mt-3 flex flex-col gap-2">
                <p className="self-end rounded-[14px] rounded-br-[4px] bg-ink px-3 py-1.5 text-canvas">{t.q}</p>
                <div className="self-start rounded-[14px] rounded-bl-[4px] bg-surface2 px-3 py-2 text-ink">
                  <p>{t.a.text}</p>
                  {t.a.lines?.length ? (
                    <ul className="mt-1.5 flex flex-col gap-1">
                      {t.a.lines.map((l, j) => (
                        <li key={j} className="flex items-start gap-2 text-[13.5px]">
                          {l.light ? <span className="mt-1"><SignalLight light={l.light} /></span> : null}
                          <span>{l.text}</span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {t.a.links?.length ? (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {t.a.links.map((l) => (
                        <Link key={l.href} href={l.href} onClick={() => setOpen(false)} className="rounded-full border border-frame px-3 py-1 text-[13px] font-medium text-ink hover:bg-row-hover">
                          {l.label} →
                        </Link>
                      ))}
                    </div>
                  ) : null}
                </div>
              </div>
            ))}
            <div ref={end} />
          </div>
          <div className="flex shrink-0 gap-1.5 overflow-x-auto border-t border-line-soft px-3 pb-1 pt-2.5">
            {BOT_CHIPS.map((c) => (
              <button key={c} type="button" disabled={!data} onClick={() => ask(c)} className="shrink-0 rounded-full border border-frame px-3 py-1 text-[12.5px] text-ink hover:bg-row-hover disabled:opacity-50">
                {c}
              </button>
            ))}
          </div>
          <form
            className="flex gap-2 p-3"
            onSubmit={(e) => {
              e.preventDefault();
              ask(q);
            }}
          >
            <input className="input min-w-0 flex-1" placeholder="Jaise: trigger kitne bache?" aria-label="Apna sawal" value={q} onChange={(e) => setQ(e.target.value)} disabled={!data} />
            <button type="submit" disabled={!data || !q.trim()} className="g-btn-primary rounded-[12px] px-4 text-[14px] font-semibold disabled:opacity-50">
              Pucho
            </button>
          </form>
        </section>
      ) : null}
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-label={open ? "Close helper" : "Open helper: Pucho"}
        aria-expanded={open}
        className={`fixed right-4 z-40 flex h-12 items-center gap-2 rounded-full border border-frame bg-ink px-4 text-[14px] font-semibold text-canvas shadow-xl bottom-[calc(5.25rem+env(safe-area-inset-bottom))] min-[700px]:bottom-6 ${open ? "hidden" : ""}`}
      >
        <span aria-hidden>💬</span> Pucho
      </button>
    </>
  );
}
