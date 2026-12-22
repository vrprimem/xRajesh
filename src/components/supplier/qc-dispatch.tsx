"use client";

import { useEffect, useRef, useState } from "react";
import { CameraBox } from "@/components/supplier/camera-box";
import { QcWeightForm } from "@/components/supplier/qc-weights";
import { signal } from "@/components/supplier/scanner";
import { useToast } from "@/components/toast";
import { Card, Chip, SectionHead, buttonClass, type Tone } from "@/components/ui";
import { formatNumber } from "@/lib/format";
import { PROBLEMS, kgOf, kgText, needsCount, qcSums, realPieces, type QcCarton, type QcDispatch as Dispatch, type QcLight, type QcProblem, type QcProduct } from "@/lib/qc";
import { QC_TEXT, answer, resultText, type QcLang, type QcText } from "@/lib/qc-text";
import { dispatchName } from "@/lib/series";
import { uploadSupplierPhoto } from "@/lib/supplier-photo-upload";
import { decideCarton, finishQc, setQcWeights, undoDecision, weighCarton } from "@/server/actions/qc";

const TONE: Record<QcLight, Tone> = { green: "ok", yellow: "warn", red: "bad" };
const BOX: Record<QcLight, string> = { green: "border-ok bg-ok-soft", yellow: "border-warn bg-warn-soft", red: "border-bad bg-bad-soft" };
export type QcActions = { weigh: typeof weighCarton; decide: typeof decideCarton; undo: typeof undoDecision; finish: typeof finishQc; save: typeof setQcWeights };
const REAL: QcActions = { weigh: weighCarton, decide: decideCarton, undo: undoDecision, finish: finishQc, save: setQcWeights };

/**
 * Checking one dispatch: scan a carton, type what it weighs, and see green, yellow or red. Green is approved with one
 * press (Enter); yellow, red and the cartons picked at random are opened and counted first. Then the next carton.
 */
export function QcDispatch({ lang, supplierId, dispatch, products, actions = REAL }: { lang: QcLang; supplierId: string; dispatch: Dispatch; products: QcProduct[]; actions?: QcActions }) {
  const toast = useToast();
  const t = QC_TEXT[lang];
  const [code, setCode] = useState("");
  const [current, setCurrent] = useState<string | null>(null);
  const [kg, setKg] = useState("");
  const [again, setAgain] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState<"todo" | "problems" | "all">("todo");
  const scanBox = useRef<HTMLInputElement>(null);
  const sums = qcSums(dispatch.cartons);
  const done = Boolean(dispatch.finishedAt);
  const carton = dispatch.cartons.find((c) => c.id === current) ?? null;
  const product = carton ? products.find((p) => p.id === carton.productId) : undefined;

  /** Runs one action; true when it worked. A lost connection says so. */
  async function act<T>(go: () => Promise<{ ok: boolean; message: string; data?: T }>): Promise<{ ok: boolean; message: string; data?: T } | null> {
    setBusy(true);
    try {
      const result = await go();
      return { ...result, message: answer(lang, result.message) };
    } catch {
      signal(false);
      toast.show(t.offline, "bad");
      return null;
    } finally {
      setBusy(false);
    }
  }

  const next = () => {
    setCurrent(null);
    setCode("");
    setKg("");
    setAgain(false);
    window.setTimeout(() => scanBox.current?.focus(), 0);
  };

  const open = (c: QcCarton) => {
    setMessage(null);
    setKg("");
    setAgain(false);
    setCurrent(c.id);
  };

  async function scan(raw: string) {
    const clean = raw.replace(/\s+/g, "");
    if (!clean || busy) return;
    const hit = dispatch.cartons.find((c) => c.barcode === clean);
    setCode("");
    if (hit) {
      signal(!hit.check || hit.check.verdict === "open");
      open(hit);
      if (hit.check && hit.check.verdict !== "open") setMessage(t.already(hit.no, hit.check.verdict === "approved"));
      return;
    }
    // Not a loaded carton of this dispatch: the database says what it is (no weight: nothing is saved).
    const result = await act(() => actions.weigh(dispatch.id, clean, null));
    if (!result) return;
    signal(false);
    setCurrent(null);
    if (!result.ok || !result.data) return setMessage(result.message);
    const r = result.data;
    if (r.ok) return setMessage(t.isNew);
    setMessage(r.reason === "other_dispatch" && r.number ? `${t.reason.other_dispatch}: ${dispatchName({ number: r.number, challan_no: r.challan_no })}` : t.reason[r.reason]);
  }

  async function weigh() {
    const value = kgOf(kg);
    if (!carton || !value || busy) return;
    const result = await act(() => actions.weigh(dispatch.id, carton.barcode, value));
    if (!result) return;
    if (!result.ok || !result.data) {
      signal(false);
      return setMessage(result.message);
    }
    if (!result.data.ok) {
      signal(false);
      return setMessage(t.reason[result.data.reason]);
    }
    signal(result.data.light === "green" && !result.data.picked);
    setMessage(null);
    setAgain(false);
    setKg("");
  }

  async function finish(isDone: boolean) {
    if (isDone) {
      const text = sums.left ? t.finishMissing(sums.left, sums.leftPieces) : t.finishAll;
      if (!window.confirm(text)) return;
    }
    const result = await act(() => actions.finish(dispatch.id, isDone));
    if (result) toast.result(result as Parameters<typeof toast.result>[0]);
  }

  async function undo(c: QcCarton) {
    const result = await act(() => actions.undo(c.id));
    if (result && toast.result(result as Parameters<typeof toast.result>[0])) open(c);
  }

  const problem = (c: QcCarton) => (c.check ? c.check.verdict === "rejected" || c.check.problems.length > 0 || realPieces(c) !== c.units || (c.check.verdict === "open" && c.check.light !== "green") : done);
  const listed = dispatch.cartons.filter((c) => (filter === "all" ? true : filter === "problems" ? problem(c) : !c.check || c.check.verdict === "open"));

  return (
    <div className="flex flex-col gap-4">
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Num label={done ? t.received : t.weighed} value={`${formatNumber(sums.loaded - sums.left)} / ${formatNumber(sums.loaded)}`} />
        <Num label={t.approved} value={formatNumber(sums.approved)} tone="ok" />
        <Num label={t.short} value={formatNumber(sums.short)} tone={sums.short ? "bad" : undefined} />
        <Num label={done ? t.rejectedMissing : t.rejected} value={done ? `${formatNumber(sums.rejected)} / ${formatNumber(sums.left)}` : formatNumber(sums.rejected)} tone={sums.rejected || (done && sums.left) ? "bad" : undefined} />
      </dl>

      {done ? (
        <Card className="g-pad">
          <SectionHead
            title={t.finished}
            sub={sums.short || sums.rejected || sums.left ? t.settle : t.allGood}
            action={
              <button type="button" className={buttonClass("row")} disabled={busy} onClick={() => void finish(false)}>
                {t.openAgain}
              </button>
            }
          />
          <ul className="flex flex-col gap-1 text-[15px]">
            <li>{t.sumApproved(sums.goodPieces, sums.approved)}</li>
            {sums.short ? <li className="text-bad">{t.sumShort(sums.short)}</li> : null}
            {sums.extra ? <li>{t.sumExtra(sums.extra)}</li> : null}
            {sums.rejected ? <li className="text-bad">{t.sumRejected(sums.rejected, sums.rejectedPieces)}</li> : null}
            {sums.left ? <li className="text-bad">{t.sumMissing(sums.left, sums.leftPieces)}</li> : null}
          </ul>
          <p className="t-caption mt-2">{t.bills}</p>
        </Card>
      ) : (
        <Card className="g-pad">
          <div className="mx-auto flex max-w-[560px] flex-col gap-3">
            {message ? (
              <p className="rounded-[12px] border border-warn bg-warn-soft px-3 py-2 text-[15px] font-semibold" role="alert">
                {message}
              </p>
            ) : null}
            {!carton ? (
              <>
                <h2 className="t-card-title">{t.scanNext}</h2>
                <form
                  className="flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void scan(code);
                  }}
                >
                  <input ref={scanBox} className="input" autoFocus inputMode="numeric" autoComplete="off" placeholder={t.scanHint} aria-label={t.scanLabel} value={code} onChange={(e) => setCode(e.target.value)} />
                  <button type="submit" className={buttonClass("primary")} disabled={!code.trim() || busy}>
                    {t.next}
                  </button>
                </form>
                <CameraBox t={t} onCode={(c) => void scan(c)} />
              </>
            ) : (
              <>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="t-card-title">{t.carton(carton.no, carton.product)}</h2>
                    <p className="t-caption">{t.labelSays(carton.units)}</p>
                  </div>
                  <button type="button" className={buttonClass("row")} onClick={() => { setMessage(null); next(); }}>
                    {carton.check && carton.check.verdict === "open" ? t.decideLater : t.otherCarton}
                  </button>
                </div>
                {carton.check && carton.check.verdict !== "open" ? (
                  <div className="flex flex-wrap items-center gap-3">
                    <Chip tone={carton.check.verdict === "approved" ? "ok" : "bad"}>{carton.check.verdict === "approved" ? t.approved : t.rejected}</Chip>
                    <button type="button" className={buttonClass("secondary")} disabled={busy} onClick={() => { setMessage(null); void undo(carton); }}>
                      {t.undo}
                    </button>
                  </div>
                ) : product && !product.weights && !carton.check ? (
                  <>
                    <p className="text-[15px] font-semibold">{t.reason.no_weights}</p>
                    <QcWeightForm lang={lang} product={product} save={actions.save} />
                  </>
                ) : !carton.check || again ? (
                  <form
                    className="flex flex-col gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void weigh();
                    }}
                  >
                    <label htmlFor="qc-kg" className="text-[15px] font-semibold">
                      {t.scaleWeight}
                    </label>
                    <div className="flex gap-2">
                      <input id="qc-kg" key={carton.id} className="input text-[22px]" autoFocus inputMode="decimal" autoComplete="off" placeholder={t.eg("20.52")} value={kg} onChange={(e) => setKg(e.target.value)} />
                      <button type="submit" className={buttonClass("primary")} disabled={!kgOf(kg) || busy}>
                        {busy ? t.checkingNow : t.check}
                      </button>
                    </div>
                  </form>
                ) : (
                  <Decide key={`${carton.id}-${carton.check.weighed}`} t={t} supplierId={supplierId} carton={carton} actions={actions} busy={busy} act={act} onAgain={() => setAgain(true)} onDone={next} />
                )}
              </>
            )}
          </div>
        </Card>
      )}

      <Card className="g-pad">
        <SectionHead
          title={t.cartonsTitle}
          action={
            <>
              {(["todo", "problems", "all"] as const).map((f) => (
                <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)} className={buttonClass(filter === f ? "primary" : "row")}>
                  {f === "todo" ? (done ? t.missing : t.todo) : f === "problems" ? t.problems : t.allCartons}
                </button>
              ))}
            </>
          }
        />
        {listed.length ? (
          <ul className="divide-y divide-line-soft">
            {listed.map((c) => (
              <CartonRow key={c.id} t={t} carton={c} done={done} onOpen={() => { open(c); window.scrollTo({ top: 0, behavior: "smooth" }); }} />
            ))}
          </ul>
        ) : (
          <p className="t-caption">{filter === "todo" ? (done ? t.noneMissing : t.allDecided) : t.none}</p>
        )}
      </Card>

      {!done && dispatch.startedAt ? (
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className={buttonClass(sums.left ? "secondary" : "primary")} disabled={busy || sums.open > 0} onClick={() => void finish(true)}>
            {t.finish}
          </button>
          {sums.open ? <p className="t-caption">{t.stillOpen(sums.open)}</p> : null}
        </div>
      ) : null}
    </div>
  );
}

function Num({ label, value, tone }: { label: string; value: string; tone?: "ok" | "bad" }) {
  return (
    <div className="sp-card px-3 py-2.5">
      <dt className="t-caption">{label}</dt>
      <dd className={`text-[22px] font-bold ${tone === "bad" ? "text-bad" : tone === "ok" ? "text-ok" : ""}`}>{value}</dd>
    </div>
  );
}

/** The result of a weighing, and approving or rejecting it. */
function Decide({
  t,
  supplierId,
  carton,
  actions,
  busy,
  act,
  onAgain,
  onDone,
}: {
  t: QcText;
  supplierId: string;
  carton: QcCarton;
  actions: QcActions;
  busy: boolean;
  act: <T>(go: () => Promise<{ ok: boolean; message: string; data?: T }>) => Promise<{ ok: boolean; message: string; data?: T } | null>;
  onAgain: () => void;
  onDone: () => void;
}) {
  const toast = useToast();
  const check = carton.check!;
  const must = needsCount(check);
  const [opened, setOpened] = useState(must || check.counted !== null || check.problems.length > 0);
  const [counted, setCounted] = useState(check.counted === null ? "" : String(check.counted));
  const [problems, setProblems] = useState<QcProblem[]>(check.problems);
  const [note, setNote] = useState(check.note ?? "");
  const [photo, setPhoto] = useState<File | null>(null);
  const count = /^\d{1,6}$/.test(counted.trim()) ? Number(counted) : null;
  const words = resultText(t, carton.units, check);
  const canApprove = !must || count !== null;
  // Green: Enter approves, so the next carton needs no mouse. (A button cannot take the focus while it is disabled.)
  const approve = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!busy && !opened) approve.current?.focus();
  }, [busy, opened]);
  const canReject = problems.length > 0 || note.trim() !== "" || (count !== null && count !== carton.units);

  async function decide(yes: boolean) {
    const result = await act(async () => {
      const path = photo ? await uploadSupplierPhoto(supplierId, "qc", photo) : null;
      if (photo && !path) return { ok: false, message: t.photoFailed };
      return actions.decide(carton.id, { approve: yes, counted: count, problems, note: note.trim(), photo: path });
    });
    if (result && toast.result(result as Parameters<typeof toast.result>[0])) onDone();
  }

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (canApprove && !busy) void decide(true);
      }}
    >
      <div className={`rounded-[14px] border-2 px-4 py-3 ${check.light === "green" && check.picked ? "border-info bg-info-soft" : BOX[check.light]}`} role="status" aria-live="assertive">
        <p className="t-card-title">{words.title}</p>
        <p className="text-[15px]">{words.detail}</p>
        <p className="t-caption mt-1">
          {t.scale(kgText(check.weightKg), kgText(Math.round(check.expectedKg * 1000) / 1000))}
          {check.weighed > 1 ? ` · ${t.times(check.weighed)}` : ""}
        </p>
      </div>
      {opened ? (
        <>
          <label className="flex flex-col gap-1">
            <span className="text-[15px] font-semibold">{t.counted}{must ? "" : ` ${t.optional}`}</span>
            <input className="input text-[20px]" autoFocus={must} inputMode="numeric" autoComplete="off" value={counted} onChange={(e) => setCounted(e.target.value.replace(/\D/g, "").slice(0, 6))} />
          </label>
          {count !== null && count !== carton.units ? (
            <p className="text-[15px] font-semibold text-bad">
              {t.diff(Math.abs(count - carton.units), count < carton.units, count)}
            </p>
          ) : null}
          <fieldset>
            <legend className="text-[15px] font-semibold">{t.anyProblem}</legend>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {PROBLEMS.map((p) => (
                <button key={p} type="button" aria-pressed={problems.includes(p)} onClick={() => setProblems((old) => (old.includes(p) ? old.filter((x) => x !== p) : [...old, p]))} className={buttonClass(problems.includes(p) ? "primary" : "row")}>
                  {t.problem[p]}
                </button>
              ))}
            </div>
          </fieldset>
          <label className="flex flex-col gap-1">
            <span className="text-[15px] font-semibold">{t.note} {t.optional}</span>
            <input className="input" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder={t.noteEg} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[15px] font-semibold">{t.photo} {t.optional}</span>
            <input type="file" accept="image/*" capture="environment" className="text-[14px]" onChange={(e) => setPhoto(e.target.files?.[0] ?? null)} />
          </label>
        </>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <button ref={approve} type="submit" className={buttonClass("primary", "flex-1")} disabled={!canApprove || busy}>
          {busy ? t.saving : count !== null && count !== carton.units ? t.approveWith(count) : t.approve}
        </button>
        {opened ? (
          <button type="button" className={buttonClass("danger", "flex-1")} disabled={!canReject || busy} onClick={() => void decide(false)}>
            {t.reject}
          </button>
        ) : (
          <button type="button" className={buttonClass("secondary")} onClick={() => setOpened(true)}>
            {t.wrong}
          </button>
        )}
        <button type="button" className={buttonClass("secondary")} disabled={busy} onClick={onAgain}>
          {t.weighAgain}
        </button>
      </div>
      {must && count === null ? <p className="t-caption">{t.needCount}</p> : null}
      {opened && !canReject ? <p className="t-caption">{t.needReason}</p> : null}
    </form>
  );
}

function CartonRow({ t, carton: c, done, onOpen }: { t: QcText; carton: QcCarton; done: boolean; onOpen: () => void }) {
  const k = c.check;
  const real = realPieces(c);
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
      <div className="min-w-0 flex-1">
        <p className="text-[15px] font-semibold">
          {c.no}. {c.product}
        </p>
        <p className="t-caption">
          {t.rowLabel(c.units)}
          {k ? ` · ${t.rowWeight(kgText(k.weightKg), k.byWeight)}` : ""}
          {k && k.counted !== null ? ` · ${t.rowCounted(k.counted)}` : ""}
          {k?.problems.length ? ` · ${k.problems.map((p) => t.problem[p]).join(", ")}` : ""}
          {k?.note ? ` · ${k.note}` : ""}
          {k && k.weighed > 1 ? ` · ${t.times(k.weighed)}` : ""}
        </p>
      </div>
      {k?.photo ? (
        <a href={k.photo} target="_blank" rel="noopener" className="text-[14px] underline underline-offset-2">
          {t.photo}
        </a>
      ) : null}
      {k && k.verdict !== "open" && real !== c.units ? <Chip tone="bad">{t.rowDiff(Math.abs(c.units - real), real < c.units)}</Chip> : null}
      {!k ? <Chip tone={done ? "bad" : "neutral"}>{done ? t.missing : t.notWeighed}</Chip> : k.verdict === "open" ? <Chip tone={TONE[k.light]}>{t.toDecide}</Chip> : <Chip tone={k.verdict === "approved" ? "ok" : "bad"}>{k.verdict === "approved" ? t.approved : t.rejected}</Chip>}
      {!done && k ? (
        <button type="button" className={buttonClass("row")} onClick={onOpen} aria-label={`${t.open}: ${c.no}`}>
          {t.open}
        </button>
      ) : null}
    </li>
  );
}
