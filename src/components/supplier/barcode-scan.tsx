"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { makeReader, signal } from "@/components/supplier/scanner";
import { buttonClass } from "@/components/ui";
import { ACTIONS, ACTION_HINT, ACTION_WORD, LOG_WORD, REASON_TEXT, cleanCode, istTime, qtyText, type ScanAction, type ScanLogRow } from "@/lib/barcode";
import { scanBarcode, undoScan } from "@/server/actions/barcode";

type Feedback = { tone: "ok" | "warn" | "bad"; title: string; detail: string } | null;
type ItemName = { id: string; name: string; unit: string };

/**
 * The godown's barcode screen, in Hinglish (Rajesh and Mahesh). Pick what is happening (maal aaya, khatam, bahar),
 * then scan: with the phone camera, or a USB / Bluetooth scanner (it types the number and presses Enter in the box).
 * Each scan is saved at once; today's scans are listed under it, each with "Wapas" (undo).
 */
export function BarcodeScan({
  supplierId,
  items,
  log,
  undoAll,
  labelsHref,
  scan = scanBarcode,
  undo: undoIt = undoScan,
}: {
  supplierId: string;
  items: ItemName[];
  log: ScanLogRow[];
  /** The owner and VRPRIME may undo anyone's scan; the warehouse person only his own. */
  undoAll: boolean;
  labelsHref?: string;
  /** The preview's stand-ins (no database there); the real ones otherwise. */
  scan?: typeof scanBarcode;
  undo?: typeof undoScan;
}) {
  const [action, setAction] = useState<ScanAction>("in");
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [camera, setCamera] = useState<"off" | "starting" | "on" | "blocked">("off");
  const [qrOnly, setQrOnly] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [rows, setRows] = useState(log);
  const [names, setNames] = useState(() => new Map(items.map((i) => [i.id, i])));
  const lastSeen = useRef<{ code: string; at: number }>({ code: "", at: 0 });
  const video = useRef<HTMLVideoElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const actionRef = useRef(action);
  useEffect(() => {
    actionRef.current = action;
  }, [action]);

  const take = useCallback(
    async (raw: string) => {
      const code = cleanCode(raw);
      const now = Date.now();
      if (!code || (code === lastSeen.current.code && now - lastSeen.current.at < 2500)) return;
      lastSeen.current = { code, at: now };
      const act = actionRef.current;
      setBusy(true);
      try {
        const result = await scan(supplierId, code, act);
        if (!result.ok || !result.data) {
          signal(false);
          return setFeedback({ tone: "bad", title: "Scan save nahi hua", detail: result.message });
        }
        const r = result.data;
        if (!r.ok) {
          signal(false);
          return setFeedback({ tone: r.reason === "already_in" ? "warn" : "bad", title: REASON_TEXT[r.reason], detail: r.name ? `${r.name} · ${code}` : code });
        }
        signal(true);
        const what = r.kind === "box" ? `Box ${qtyText(r.qty, r.unit)}` : "1 piece";
        const title = act === "in" ? `${what} aaya` : act === "used" ? `${what} khatam` : `${what} bahar`;
        setFeedback({ tone: "ok", title, detail: `${r.name} · ab stock: ${qtyText(r.stock, r.unit)}` });
        const logAction = r.kind === "box" ? (act === "in" ? "box_in" : act === "used" ? "box_used" : "box_gone") : act === "in" ? "piece_in" : "piece_gone";
        setRows((old) => [
          { id: r.scan, at: new Date().toISOString(), who: "Aap", mine: true, itemId: r.item, serial: r.kind === "box" ? code : null, action: logAction, qty: act === "in" ? r.qty : act === "gone" ? -r.qty : 0, undone: false },
          ...old,
        ]);
        setNames((old) => (old.has(r.item) ? old : new Map(old).set(r.item, { id: r.item, name: r.name, unit: r.unit })));
      } catch {
        signal(false);
        setFeedback({ tone: "bad", title: "Internet nahi hai", detail: "Scan save nahi hua. Signal aane par dobara scan karo." });
      } finally {
        setBusy(false);
      }
    },
    [supplierId, scan],
  );

  const takeRef = useRef(take);
  useEffect(() => {
    takeRef.current = take;
  }, [take]);
  const [starts, setStarts] = useState(0);
  useEffect(() => {
    if (!starts) return;
    let stop = false;
    let timer = 0;
    let media: MediaStream | null = null;
    (async () => {
      try {
        media = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 } }, audio: false });
        if (stop) return media.getTracks().forEach((t) => t.stop());
        if (video.current) {
          video.current.srcObject = media;
          await video.current.play();
        }
        const reader = await makeReader();
        if (stop) return;
        setQrOnly(reader.qrOnly);
        setCamera("on");
        const tick = async () => {
          if (stop) return;
          try {
            const value = video.current ? await reader.read(video.current) : null;
            if (value && !stop) await takeRef.current(value);
          } catch {
            // A frame that could not be read: try the next one.
          }
          if (!stop) timer = window.setTimeout(() => void tick(), 200);
        };
        void tick();
      } catch {
        if (!stop) setCamera("blocked");
      }
    })();
    return () => {
      stop = true;
      window.clearTimeout(timer);
      media?.getTracks().forEach((t) => t.stop());
    };
  }, [starts]);

  async function undo(row: ScanLogRow) {
    if (!window.confirm(`${LOG_WORD[row.action]} wapas karna hai?`)) return;
    const result = await undoIt(row.id);
    if (!result.ok) {
      signal(false);
      return setFeedback({ tone: "bad", title: "Wapas nahi hua", detail: result.message });
    }
    setRows((old) => old.map((r) => (r.id === row.id ? { ...r, undone: true } : r)));
    setFeedback({ tone: "warn", title: "Scan wapas ho gaya", detail: names.get(row.itemId)?.name ?? "" });
  }

  const tone = feedback?.tone === "ok" ? "border-ok bg-ok-soft" : feedback?.tone === "warn" ? "border-warn bg-warn-soft" : "border-bad bg-bad-soft";
  const actionTone: Record<ScanAction, string> = { in: "border-ok bg-ok-soft", used: "border-info bg-info-soft", gone: "border-bad bg-bad-soft" };

  return (
    <div className="mx-auto flex max-w-[560px] flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <h1 className="t-card-title">Barcode scan</h1>
        {labelsHref ? (
          <Link href={labelsHref} className={buttonClass("row")}>
            Labels banao
          </Link>
        ) : null}
      </div>

      <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Kya ho raha hai">
        {ACTIONS.map((a) => (
          <button
            key={a}
            type="button"
            role="radio"
            aria-checked={action === a}
            onClick={() => {
              setAction(a);
              lastSeen.current = { code: "", at: 0 };
              input.current?.focus();
            }}
            className={`focus-ring min-h-[64px] rounded-[14px] border-2 px-2 py-2 text-center text-[16px] font-semibold leading-tight ${action === a ? actionTone[a] : "border-line-soft bg-surface"}`}
          >
            {ACTION_WORD[a]}
          </button>
        ))}
      </div>
      <p className="t-caption -mt-1">{ACTION_HINT[action]}</p>

      <div className={`min-h-[76px] rounded-[14px] border-2 px-4 py-3 ${feedback ? tone : "border-line-soft"}`} role="status" aria-live="assertive">
        {feedback ? (
          <>
            <p className="t-card-title">{feedback.title}</p>
            <p className="text-[15px]">{feedback.detail}</p>
          </>
        ) : (
          <p className="t-caption">Camera label par rakho, ya scanner se scan karo. Har scan ka result yahan dikhega.</p>
        )}
      </div>

      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          lastSeen.current = { code: "", at: 0 };
          void take(typed);
          setTyped("");
        }}
      >
        <input
          ref={input}
          className="input"
          inputMode="numeric"
          autoComplete="off"
          autoFocus
          placeholder="Scanner yahan scan karega, ya number likho"
          aria-label="Barcode number"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
        />
        <button type="submit" className={buttonClass("secondary")} disabled={!typed.trim() || busy}>
          Scan
        </button>
      </form>

      <div className="overflow-hidden rounded-[14px] border border-line bg-black">
        <video ref={video} playsInline muted className={`aspect-[4/3] w-full object-cover ${camera === "on" || camera === "starting" ? "" : "hidden"}`} />
        {camera === "off" || camera === "blocked" ? (
          <div className="flex aspect-[16/7] flex-col items-center justify-center gap-3 bg-surface2 p-4 text-center">
            {camera === "blocked" ? <p className="text-[15px] font-semibold text-bad">Camera nahi khula. Browser mein is site ko camera ki permission do, ya scanner use karo.</p> : null}
            <button
              type="button"
              onClick={() => {
                setCamera("starting");
                setStarts((n) => n + 1);
              }}
              className={buttonClass("primary")}
            >
              {camera === "blocked" ? "Camera phir se try karo" : "Phone camera chalu karo"}
            </button>
          </div>
        ) : null}
      </div>
      {camera === "on" && qrOnly ? <p className="t-caption">Ye phone sirf chokor code (QR) padhta hai. Camera label ke QR par rakho.</p> : null}

      <section className="sp-card p-3">
        <h2 className="t-card-title">Aaj ke scan</h2>
        {rows.length ? (
          <ul className="mt-2 divide-y divide-line-soft">
            {rows.map((r) => {
              const item = names.get(r.itemId);
              const canUndo = !r.undone && (undoAll || r.mine);
              return (
                <li key={r.id} className={`flex items-center gap-3 py-2 ${r.undone ? "opacity-50" : ""}`}>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[15px] font-semibold">
                      {LOG_WORD[r.action]}
                      {r.qty ? ` ${r.qty > 0 ? "+" : ""}${qtyText(r.qty, item?.unit ?? "pcs")}` : ""}
                      {r.undone ? " (wapas)" : ""}
                    </p>
                    <p className="t-caption truncate">
                      {item?.name ?? "Supply"} · {istTime(r.at)} · {r.who}
                    </p>
                  </div>
                  {canUndo ? (
                    <button type="button" className={buttonClass("row")} onClick={() => void undo(r)}>
                      Wapas
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="t-caption mt-1">Aaj abhi tak koi scan nahi hua.</p>
        )}
      </section>
    </div>
  );
}
