"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import { ConfirmButton } from "@/components/supplier/entry-kit";
import { WithPhoto } from "@/components/supplier/product-photo";
import { useToast } from "@/components/toast";
import { Card, Chip, SectionHead, buttonClass } from "@/components/ui";
import {
  HOLD_REASONS,
  HOLD_REASON_LABEL,
  TARGET_STATUS_LABEL,
  URGENCY_LABEL,
  URGENCY_TONE,
  comingUp,
  dayName,
  expectedTarget,
  daysText,
  isHeld,
  linePlans,
  liveTargets,
  workText,
  type Forecast,
  type ForecastLine,
  type ForecastProduct,
  type HoldReason,
  type QueueItem,
  type Target,
  type Urgency,
} from "@/lib/forecast";
import { addDays, formatDateTime, formatNumber } from "@/lib/format";
import { thumbSrc } from "@/lib/photos";
import { fineCount, targetSignals, type Lang, type Signal } from "@/lib/signals";
import { SignalList, type SignalFilter, type SignalStat } from "@/components/supplier/signal-list";
import { deleteLine, holdTarget, respondProduce, saveLine, setProductLine, setThreshold } from "@/server/actions/supplier";

// Rajesh's dashboard: what to make and by when (targets raised when VRPRIME's stock goes under the minimum), how each
// line's queue works out, what is coming up, and every product's days of stock at VRPRIME. VRPRIME sees the same and
// sets the lines, their pieces a day, each product's line and its minimum. What Rajesh reads is in Hinglish (the user,
// 2026-12-07: "Hinglish Needed for Rajesh"); the controls only VRPRIME uses stay in English.

const ANSWERS = [
  { status: "accepted", label: "Accept karo" },
  { status: "in_production", label: "Ban raha hai" },
  { status: "dispatched", label: "Bhej diya" },
] as const;

function sellsText(p: ForecastProduct): string {
  if (!p.linked) return "Inventory software se link nahi hai, isliye stock pata nahi";
  if (p.sold_per_day === null) return `Roz kitna bikta hai, yeh 3 din ke stock record se pata chalega (abhi ${p.sold_days} din)`;
  if (p.sold_per_day === 0) return "Pichhle dino mein kuch nahi bika";
  return `Roz lagbhag ${formatNumber(Math.round(p.sold_per_day))} pcs bikta hai`;
}

/** Rajesh's answer to a target (Accept karo / Ban raha hai / Bhej diya). */
function useAnswer() {
  const router = useRouter();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const answer = (id: string, status: string) =>
    startTransition(async () => {
      if (toast.result(await respondProduce(id, status))) router.refresh();
    });
  return { pending, answer };
}

function AnswerButtons({ t, pending, answer }: { t: Target; pending: boolean; answer: (id: string, status: string) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {ANSWERS.map((a) => (
        <button key={a.status} type="button" aria-pressed={t.status === a.status} disabled={pending || t.status === a.status} onClick={() => answer(t.id, a.status)} className={buttonClass(t.status === a.status ? "primary" : "row")}>
          {a.label}
        </button>
      ))}
    </div>
  );
}

/** "Ruka hua: Thu, 10 Dec se ban payega · Raw material nahi hai: 28MM cap" for a held target, else null. */
function holdText(t: Target, today: string): string | null {
  if (!isHeld(t, today)) return null;
  return `Ruka hua: ${dayName(t.hold_until!, today)} se ban payega · ${HOLD_REASON_LABEL[t.hold_reason ?? "other"]}${t.hold_note ? `: ${t.hold_note}` : ""}`;
}

/**
 * Rajesh cannot make a target now (no raw material and so on): he says why and from which day he can, and VRPRIME is
 * told. A held target shows that, with "Ab ban sakta hai" to put it back and "Date badlo" to change it. VRPRIME
 * (canEdit false) only reads it.
 */
function HoldBox({ t, today, canEdit }: { t: Target; today: string; canEdit: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const held = isHeld(t, today);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<HoldReason>(t.hold_reason ?? "material");
  const [note, setNote] = useState(t.hold_note ?? "");
  const [until, setUntil] = useState(held ? t.hold_until! : "");
  const send = (u: string | null) =>
    startTransition(async () => {
      if (toast.result(await holdTarget(t.id, u, u ? reason : null, u ? note : null))) {
        setOpen(false);
        router.refresh();
      }
    });
  const text = holdText(t, today);
  if (!canEdit) return text ? <p className="rounded-[12px] bg-warn-soft p-3 text-[14px] font-semibold">{text}</p> : null;
  if (!open)
    return text ? (
      <div className="flex flex-col gap-2 rounded-[12px] bg-warn-soft p-3">
        <p className="text-[14px] font-semibold">{text}</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={pending} onClick={() => send(null)} className={buttonClass("primary")}>
            Ab ban sakta hai
          </button>
          <button type="button" disabled={pending} onClick={() => setOpen(true)} className={buttonClass("row")}>
            Date badlo
          </button>
        </div>
      </div>
    ) : (
      <button type="button" onClick={() => setOpen(true)} className={buttonClass("outline", "self-start")}>
        Abhi nahi ban sakta?
      </button>
    );
  return (
    <form
      className="flex flex-col gap-3 rounded-[12px] border border-line p-3"
      onSubmit={(e) => {
        e.preventDefault();
        send(until);
      }}
    >
      <p className="text-[15px] font-semibold">Abhi kyun nahi ban sakta?</p>
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Wajah">
        {HOLD_REASONS.map((r) => (
          <button key={r} type="button" role="radio" aria-checked={reason === r} onClick={() => setReason(r)} className={buttonClass(reason === r ? "primary" : "row")}>
            {HOLD_REASON_LABEL[r]}
          </button>
        ))}
      </div>
      <label className="flex flex-col gap-1">
        <span className="t-caption">{reason === "material" ? "Kaunsa material? (jaise 28MM cap, sticker)" : "Thoda likhiye"}</span>
        <input className="input" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
      </label>
      <label className="flex flex-col gap-1">
        <span className="t-caption">Kab se ban payega?</span>
        <input className="input w-48" type="date" required min={addDays(today, 1)} max={addDays(today, 180)} value={until} onChange={(e) => setUntil(e.target.value)} />
      </label>
      <p className="t-caption">Yeh product us din tak production se hat jayega, aur VRPRIME ko pata chal jayega taaki target uske hisaab se ho.</p>
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={pending || !until || (reason === "other" && !note.trim())} className={buttonClass("primary")}>
          VRPRIME ko batao
        </button>
        <button type="button" disabled={pending} onClick={() => setOpen(false)} className={buttonClass("row")}>
          Rehne do
        </button>
      </div>
    </form>
  );
}

/** A product from Rajesh's work card, opened: its photo big, and everything about its target. Esc or a tap outside closes it. */
function ProductSheet({ picked, photo, today, canAnswer, onClose }: { picked: Picked; photo?: string; today: string; canAnswer: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const { pending, answer } = useAnswer();
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  const { p, line, item } = picked;
  const t = p.request;
  const cartons = Math.ceil(t.target / p.units_per_carton);
  const fact = (label: string, value: ReactNode, sub?: ReactNode, bad = false) => (
    <div>
      <dt className="t-caption">{label}</dt>
      <dd className={`text-[18px] font-bold tabular-nums ${bad ? "text-bad" : ""}`}>{value}</dd>
      {sub ? <dd className="t-caption">{sub}</dd> : null}
    </div>
  );
  return (
    <dialog
      ref={ref}
      aria-label={p.name}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) e.currentTarget.close();
      }}
      className="m-auto max-h-[92vh] w-[min(560px,calc(100vw-24px))] overflow-y-auto rounded-[18px] border border-line-soft bg-surface p-0 text-ink shadow-xl backdrop:bg-black/60"
    >
      <div className="flex flex-col gap-4 p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex flex-col gap-1.5">
            <h2 className="text-[20px] font-bold leading-tight">{p.name}</h2>
            <div className="flex flex-wrap gap-1.5">
              <Chip tone={URGENCY_TONE[p.urgency ?? "unknown"]}>{URGENCY_LABEL[p.urgency ?? "unknown"]}</Chip>
              <Chip tone={t.status === "open" ? "neutral" : "ok"}>{TARGET_STATUS_LABEL[t.status]}</Chip>
            </div>
          </div>
          <button type="button" onClick={() => ref.current?.close()} className={buttonClass("row")}>
            Band karo
          </button>
        </div>
        {photo ? (
          // eslint-disable-next-line @next/next/no-img-element -- served by the portal at a fixed address, kept by the browser
          <img src={photo} alt={`Photo of ${p.name}`} className="max-h-[320px] w-full rounded-[14px] border border-line-soft bg-white object-contain" />
        ) : (
          <div className="grid h-36 place-items-center rounded-[14px] border border-dashed border-line text-[14px] text-muted">Is product ki photo abhi nahi hai</div>
        )}
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
          {fact("Target", `${formatNumber(t.target)} pcs`, `${formatNumber(cartons)} carton, ${formatNumber(p.units_per_carton)} pcs ka ek`)}
          {fact("VRPRIME bhejna hai", t.make_by ? `${dayName(t.make_by, today)} tak` : "Jitna jaldi ho sake", t.make_by ? "us din VRPRIME ka stock khatam hoga" : "bikne ki speed abhi pata nahi", !!t.make_by && t.make_by <= today)}
          {fact("VRPRIME mein stock", `${formatNumber(p.stock + p.transit)} pcs`, `${formatNumber(p.stock)} stock mein + ${formatNumber(p.transit)} raste mein${p.min_units !== null ? `, minimum ${formatNumber(p.min_units)}` : ""}`)}
          {fact("Kitne din chalega", daysText(p.days_left) ?? "Pata nahi", sellsText(p), p.urgency === "urgent")}
        </dl>
        {line && item ? (
          <p className={`rounded-[12px] bg-panel p-3 text-[14px] ${item.late_by ? "font-semibold text-bad" : ""}`}>
            {line.name} line (roz {formatNumber(line.daily_units)} pcs): {item.today_pcs ? `aaj ${formatNumber(item.today_pcs)} pcs` : `shuru ${dayName(item.start_on, today)}`}, {workText(item.days)}, ready {dayName(item.ready_on, today)}
            {item.late_by ? `: ${item.late_by} din late${item.held ? "" : ", isliye ise pehle lo ya extra shift lagao"}` : ""}.
          </p>
        ) : (
          <p className="t-caption">Is product ki line abhi set nahi hai.</p>
        )}
        <HoldBox key={`${t.id}-${t.hold_until}`} t={t} today={today} canEdit={canAnswer} />
        <p className="t-caption">Target aaya: {formatDateTime(t.raised_at)}</p>
        {canAnswer ? <AnswerButtons t={t} pending={pending} answer={answer} /> : null}
      </div>
    </dialog>
  );
}

/** The live targets, most pressing first, each with what, how much, by when, how urgent and how the line copes. */
export function TargetList({ forecast, canAnswer, photos = {} }: { forecast: Forecast; canAnswer: boolean; photos?: Record<string, string> }) {
  const { pending, answer } = useAnswer();
  const [picked, setPicked] = useState<Picked | null>(null);
  const targets = liveTargets(forecast);
  const { plans } = linePlans(forecast);
  const slot = new Map<string, { line: ForecastLine; item: QueueItem }>();
  for (const p of plans) for (const item of p.queue) slot.set(item.product.product_id, { line: p.line, item });

  if (!targets.length) return <p className="t-caption">VRPRIME mein abhi koi product minimum se neeche nahi hai. Jaise hi koi jayega, yahan aur notification se pata chalega.</p>;
  const today = forecast.today;
  return (
    <ul className="flex flex-col divide-y divide-line-soft">
      {targets.map((p) => {
        const t = p.request;
        const cartons = Math.ceil(t.target / p.units_per_carton);
        const at = slot.get(p.product_id);
        const left = daysText(p.days_left);
        return (
          <li key={t.id} className="flex flex-col gap-2 py-4 first:pt-0 last:pb-0">
            <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
              <div className="min-w-0 text-[16px] font-semibold">
                <WithPhoto src={photos[p.product_id]} name={p.name} />
              </div>
              <div className="flex flex-wrap gap-1.5">
                <Chip tone={URGENCY_TONE[p.urgency ?? "unknown"]}>{URGENCY_LABEL[p.urgency ?? "unknown"]}</Chip>
                <Chip tone={t.status === "open" ? "neutral" : "ok"}>{TARGET_STATUS_LABEL[t.status]}</Chip>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-x-6 gap-y-1 min-[560px]:grid-cols-3">
              <p>
                <span className="t-caption block">Target</span>
                <span className="text-[19px] font-bold tabular-nums">{formatNumber(t.target)} pcs</span>
                <span className="t-caption block">
                  {formatNumber(cartons)} carton, {formatNumber(p.units_per_carton)} pcs ka ek
                </span>
              </p>
              <p>
                <span className="t-caption block">VRPRIME bhejna hai</span>
                {t.make_by ? (
                  <span className={`text-[19px] font-bold ${t.make_by <= today ? "text-bad" : ""}`}>{t.make_by < today ? `${dayName(t.make_by, today)} tak tha` : `${dayName(t.make_by, today)} tak`}</span>
                ) : (
                  <span className="text-[19px] font-bold">Jitna jaldi ho sake</span>
                )}
                <span className="t-caption block">{t.make_by ? "us din VRPRIME ka stock khatam hoga" : "bikne ki speed abhi pata nahi"}</span>
              </p>
              <p>
                <span className="t-caption block">VRPRIME mein stock bacha</span>
                <span className={`text-[19px] font-bold ${p.urgency === "urgent" ? "text-bad" : ""}`}>{left ?? "-"}</span>
                <span className="t-caption block">
                  {formatNumber(p.stock)} stock mein + {formatNumber(p.transit)} raste mein{p.min_units !== null ? `, minimum ${formatNumber(p.min_units)}` : ""}
                </span>
              </p>
            </div>
            <p className="t-caption">{sellsText(p)}.</p>
            {at ? (
              <p className={`text-[14px] ${at.item.late_by ? "font-semibold text-bad" : ""}`}>
                {at.line.name} line: {workText(at.item.days)} ({formatNumber(at.line.daily_units)} pcs roz), ready {dayName(at.item.ready_on, today)}
                {at.item.late_by ? `: ${at.item.late_by} din late${at.item.held ? "" : ", isliye ise pehle shuru karo ya extra shift lagao"}` : ""}.
              </p>
            ) : (
              <p className="t-caption">Is product ki line abhi set nahi hai, isliye ready date nahi nikli.</p>
            )}
            {holdText(t, today) ? <p className="rounded-[12px] bg-warn-soft px-3 py-2 text-[14px] font-semibold">{holdText(t, today)}</p> : null}
            <p className="t-caption">Target aaya: {formatDateTime(t.raised_at)}</p>
            {canAnswer ? (
              <div className="flex flex-wrap gap-2">
                <AnswerButtons t={t} pending={pending} answer={answer} />
                <button type="button" onClick={() => setPicked({ p, line: at?.line, item: at?.item })} className={buttonClass("outline")}>
                  {isHeld(t, today) ? "Ruka hua: badlo" : "Abhi nahi ban sakta?"}
                </button>
              </div>
            ) : null}
          </li>
        );
      })}
      {picked ? <ProductSheet picked={picked} photo={photos[picked.p.product_id]} today={today} canAnswer={canAnswer} onClose={() => setPicked(null)} /> : null}
    </ul>
  );
}

type Picked = { p: ForecastProduct & { request: Target }; line?: ForecastLine; item?: QueueItem };

/**
 * The signal list with the targets in it: each target a row with its light, and the other rows given (dispatches, low
 * supplies, send plans). A target opens its card: photo, numbers, line, hold, and (for Rajesh) the answer buttons.
 */
export function SignalBoard({
  forecast,
  extra = [],
  photos = {},
  canAnswer,
  lang,
  stats,
  filters,
  label,
  empty,
  allLabel,
  searchLabel,
}: {
  forecast: Forecast | null;
  extra?: Signal[];
  photos?: Record<string, string>;
  canAnswer: boolean;
  lang: Lang;
  stats?: SignalStat[];
  filters?: SignalFilter[];
  label: string;
  empty?: string;
  allLabel?: string;
  searchLabel?: string;
}) {
  const [picked, setPicked] = useState<Picked | null>(null);
  const rows = useMemo(() => {
    const all = [...(forecast ? targetSignals(forecast, lang) : []), ...extra];
    const fine = forecast ? fineCount(forecast) : 0;
    if (fine)
      all.push({
        key: "fine",
        light: "ok",
        title: lang === "hi" ? `${fine} product theek hain` : `${fine} products fine`,
        sub: lang === "hi" ? "VRPRIME mein stock minimum se upar" : "Above their minimum at the warehouse",
        tags: ["kind:fine"],
      });
    return all;
  }, [forecast, extra, lang]);
  const open = (key: string) => {
    if (!forecast || !key.startsWith("target:")) return;
    const id = key.slice("target:".length);
    const p = liveTargets(forecast).find((x) => x.request.id === id);
    if (!p) return;
    let at: { line: ForecastLine; item: QueueItem } | undefined;
    for (const plan of linePlans(forecast).plans) for (const item of plan.queue) if (item.product.product_id === p.product_id) at = { line: plan.line, item };
    setPicked({ p, line: at?.line, item: at?.item });
  };
  return (
    <>
      <SignalList rows={rows} stats={stats} filters={filters} onOpen={forecast ? open : undefined} label={label} empty={empty} allLabel={allLabel} searchLabel={searchLabel} />
      {picked && forecast ? <ProductSheet picked={picked} photo={photos[picked.p.product_id]} today={forecast.today} canAnswer={canAnswer} onClose={() => setPicked(null)} /> : null}
    </>
  );
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");

/** A product's photo as a square, or its initials when it has none. */
function Thumb({ src, name, size }: { src?: string; name: string; size: number }) {
  const box = "shrink-0 overflow-hidden rounded-[10px] border border-line-soft";
  if (!src)
    return (
      <span aria-hidden className={`${box} grid place-items-center bg-panel text-[13px] font-bold text-muted`} style={{ width: size, height: size }}>
        {initials(name)}
      </span>
    );
  return (
    <span className={`${box} bg-white`} style={{ width: size, height: size }}>
      {/* eslint-disable-next-line @next/next/no-img-element -- served by the portal at a fixed address, kept by the browser */}
      <img src={thumbSrc(src)} alt="" width={size} height={size} loading="lazy" decoding="async" className="h-full w-full object-contain" />
    </span>
  );
}

/** "VRPRIME mein 1,980 + 0 raste mein, minimum 5,000". */
const stockText = (p: ForecastProduct) => `VRPRIME mein ${formatNumber(p.stock)}${p.transit ? ` + ${formatNumber(p.transit)} raste mein` : ""}${p.min_units !== null ? `, minimum ${formatNumber(p.min_units)}` : ""}`;

/** Urgent and Jaldi stand out; the rest need no chip in a short row. */
const loud = (u: Urgency | null) => u === "urgent" || u === "soon";

/**
 * Rajesh's first card: each line's work, today's first. What the line makes today (photo, pieces today, the target and
 * when it is ready), then what comes after, in order. A product opens its photo and details, with the answer buttons.
 */
export function LinePlanCard({ forecast, photos = {}, canAnswer = false }: { forecast: Forecast; photos?: Record<string, string>; canAnswer?: boolean }) {
  const { plans, noLine } = linePlans(forecast);
  const soon = comingUp(forecast);
  const today = forecast.today;
  const total = forecast.lines.reduce((n, l) => n + l.daily_units, 0);
  const [picked, setPicked] = useState<Picked | null>(null);
  const todayPcs = plans.reduce((n, pl) => n + pl.queue.reduce((m, q) => m + q.today_pcs, 0), 0);
  return (
    <Card className="g-pad">
      <SectionHead
        title="Aaj ka kaam"
        sub={
          forecast.lines.length
            ? `Har line pe aaj kya banana hai, phir uske baad kya. Aaj sab lines milakar ${formatNumber(todayPcs)} pcs (poori capacity roz ${formatNumber(total)} pcs). Product pe click karo: photo aur poori detail.`
            : "Abhi koi line set nahi hai: VRPRIME add karega."
        }
      />
      <div className="grid grid-cols-1 gap-3 min-[900px]:grid-cols-2">
        {plans.map(({ line, queue, total_pcs, work_days }) => {
          const now = queue.filter((q) => q.today_pcs > 0);
          const later = queue.filter((q) => q.today_pcs === 0 && !q.held);
          const held = queue.filter((q) => q.held);
          const late = queue.filter((q) => q.late_by > 0 && !q.held).length;
          const last = queue[queue.length - 1];
          return (
            <div key={line.id} className="flex flex-col gap-2.5 rounded-[14px] border border-line-soft p-3">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <p className="text-[17px] font-bold">{line.name}</p>
                <p className="t-caption">roz {formatNumber(line.daily_units)} pcs</p>
              </div>
              {queue.length ? (
                <>
                  <p className="t-caption -mt-1.5">
                    {queue.length} product · {formatNumber(total_pcs)} pcs · {workText(work_days)} · sab ready {dayName(last!.ready_on, today)}
                  </p>
                  <div className="flex flex-col gap-2 rounded-[12px] bg-accent-soft p-2.5">
                    <p className="text-[12px] font-bold uppercase tracking-wide text-accent-text">Aaj banao</p>
                    {now.map((q) => (
                      <button key={q.product.product_id} type="button" onClick={() => setPicked({ p: q.product, line, item: q })} className="focus-ring flex w-full items-center gap-3 rounded-[10px] text-left">
                        <Thumb src={photos[q.product.product_id]} name={q.product.name} size={56} />
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <span className="text-[16px] font-semibold underline decoration-line underline-offset-4">{q.product.name}</span>
                            {loud(q.product.urgency) ? <Chip tone={URGENCY_TONE[q.product.urgency!]}>{URGENCY_LABEL[q.product.urgency!]}</Chip> : null}
                          </span>
                          <span className="block text-[22px] font-bold tabular-nums leading-tight">
                            {formatNumber(q.today_pcs)} pcs <span className="text-[14px] font-medium text-muted">aaj</span>
                          </span>
                          <span className="t-caption block">
                            Target {formatNumber(q.product.request.target)} pcs · ready {dayName(q.ready_on, today)}
                            {q.product.request.make_by ? ` · chahiye ${dayName(q.product.request.make_by, today)}` : ""}
                          </span>
                          <span className="t-caption block">{stockText(q.product)}</span>
                        </span>
                      </button>
                    ))}
                    {now.length ? null : <p className="text-[14px]">Aaj is line pe kuch nahi: sab ruka hua hai.</p>}
                  </div>
                  {later.length ? (
                    <div>
                      <p className="mb-1 text-[13px] font-semibold text-muted">Uske baad</p>
                      <ol className="flex flex-col">
                        {later.map((q, i) => (
                          <li key={q.product.product_id}>
                            <button type="button" onClick={() => setPicked({ p: q.product, line, item: q })} className="focus-ring flex w-full items-center gap-2.5 rounded-[10px] py-1.5 text-left hover:bg-panel">
                              <span className="w-5 shrink-0 text-right text-[13px] tabular-nums text-muted">{now.length + i + 1}.</span>
                              <Thumb src={photos[q.product.product_id]} name={q.product.name} size={36} />
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-[15px] font-medium">{q.product.name}</span>
                                <span className={`block text-[13px] ${q.late_by ? "font-semibold text-bad" : "text-muted"}`}>
                                  {formatNumber(q.product.request.target)} pcs · shuru {dayName(q.start_on, today)}, ready {dayName(q.ready_on, today)}
                                  {q.late_by ? ` (${q.late_by} din late)` : ""}
                                </span>
                              </span>
                              {loud(q.product.urgency) ? <Chip tone={URGENCY_TONE[q.product.urgency!]}>{URGENCY_LABEL[q.product.urgency!]}</Chip> : null}
                            </button>
                          </li>
                        ))}
                      </ol>
                    </div>
                  ) : null}
                  {held.length ? (
                    <div className="rounded-[12px] bg-warn-soft p-2.5">
                      <p className="mb-1 text-[13px] font-semibold">Ruka hua (abhi nahi ban sakta)</p>
                      <ul className="flex flex-col">
                        {held.map((q) => (
                          <li key={q.product.product_id}>
                            <button type="button" onClick={() => setPicked({ p: q.product, line, item: q })} className="focus-ring flex w-full items-center gap-2.5 rounded-[10px] py-1.5 text-left">
                              <Thumb src={photos[q.product.product_id]} name={q.product.name} size={36} />
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-[15px] font-medium">{q.product.name}</span>
                                <span className="block text-[13px]">
                                  {dayName(q.product.request.hold_until!, today)} se · {HOLD_REASON_LABEL[q.product.request.hold_reason ?? "other"]}
                                  {q.product.request.hold_note ? `: ${q.product.request.hold_note}` : ""}
                                </span>
                                <span className={`block text-[13px] ${q.late_by ? "font-semibold text-bad" : "text-muted"}`}>
                                  {formatNumber(q.product.request.target)} pcs · ready {dayName(q.ready_on, today)}
                                  {q.late_by ? ` (${q.late_by} din late)` : ""}
                                </span>
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {late ? <p className="text-[13px] font-semibold text-bad">{late} product time pe ready nahi honge: inhe pehle lo ya extra shift lagao.</p> : null}
                </>
              ) : (
                <p className="t-caption">Is line pe abhi kuch banana nahi hai.</p>
              )}
            </div>
          );
        })}
      </div>
      {noLine.length ? (
        <div className="mt-3">
          <p className="text-[13px] font-semibold text-muted">Bina line ke target (VRPRIME line set karega)</p>
          <div className="mt-1 flex flex-wrap gap-2">
            {noLine.map((p) => (
              <button key={p.product_id} type="button" onClick={() => setPicked({ p })} className="focus-ring flex items-center gap-2 rounded-[10px] border border-line-soft py-1 pl-1 pr-2.5 text-left text-[14px]">
                <Thumb src={photos[p.product_id]} name={p.name} size={28} />
                {p.name}: {formatNumber(p.request.target)} pcs
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {picked ? <ProductSheet picked={picked} photo={photos[picked.p.product_id]} today={today} canAnswer={canAnswer} onClose={() => setPicked(null)} /> : null}
      <div className="mt-4 border-t border-line-soft pt-3">
        <p className="text-[15px] font-semibold">Agle 7 din mein</p>
        {soon.length ? (
          <ul className="mt-1 flex flex-col gap-1">
            {soon.map((p) => (
              <li key={p.product_id} className="text-[15px]">
                {p.name} <span className="font-semibold">{dayName(p.below_min_on!, today)}</span> minimum se neeche jayega
                <span className="text-muted"> · {daysText(p.days_left)} ka stock bacha, lagbhag {formatNumber(expectedTarget(p))} pcs banane ki taiyari karo</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="t-caption mt-1">Aaj ki bikri ke hisaab se is hafte koi product minimum se neeche nahi jayega.</p>
        )}
      </div>
    </Card>
  );
}

function MinCell({ p }: { p: ForecastProduct }) {
  const router = useRouter();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const saved = p.min_units === null ? "" : String(p.min_units);
  const [value, setValue] = useState(saved);
  return (
    <form
      className="flex items-center justify-end gap-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        startTransition(async () => {
          const text = value.trim();
          if (toast.result(await setThreshold(p.product_id, text === "" ? null : Number(text)))) router.refresh();
        });
      }}
    >
      <input className="input !min-h-9 w-24 !py-1 text-right tabular-nums" inputMode="numeric" aria-label={`Minimum stock for ${p.name}`} placeholder="none" value={value} onChange={(e) => setValue(e.target.value.replace(/\D/g, ""))} />
      <button type="submit" disabled={pending || value.trim() === saved} className={buttonClass("row")}>
        Save
      </button>
    </form>
  );
}

function LineCell({ p, lines }: { p: ForecastProduct; lines: ForecastLine[] }) {
  const router = useRouter();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  return (
    <select
      className="input !min-h-9 min-w-[9.5rem] !py-1"
      aria-label={`Line for ${p.name}`}
      disabled={pending}
      value={p.line_id ?? ""}
      onChange={(e) => {
        const line = e.target.value || null;
        startTransition(async () => {
          if (toast.result(await setProductLine(p.product_id, line))) router.refresh();
        });
      }}
    >
      <option value="">No line</option>
      {lines.map((l) => (
        <option key={l.id} value={l.id}>
          {l.name}
        </option>
      ))}
    </select>
  );
}

function status(p: ForecastProduct, today: string) {
  if (!p.linked) return <Chip tone="warn">Master SKU se link nahi</Chip>;
  if (p.min_units === null) return <Chip>Minimum set nahi</Chip>;
  if (p.stock + p.transit < p.min_units) return <Chip tone={URGENCY_TONE[p.urgency ?? "unknown"]}>Minimum se neeche{p.urgency === "urgent" ? ": urgent" : ""}</Chip>;
  if (p.below_min_on) return <Chip tone={p.below_min_on <= today ? "warn" : "info"}>{dayName(p.below_min_on, today)} minimum se neeche</Chip>;
  return <Chip tone="ok">OK</Chip>;
}

/**
 * Every product's stock at VRPRIME with its selling speed and days of stock left. VRPRIME (canEdit) also sets the
 * minimum and the line here.
 */
export function ForecastTable({ forecast, canEdit, canSetLine = false, warehouse = "" }: { forecast: Forecast; canEdit: boolean; /** Rajesh: his products' lines, not the minimums. */ canSetLine?: boolean; warehouse?: string }) {
  const lineName = new Map(forecast.lines.map((l) => [l.id, l.name]));
  const rows = [...forecast.products].sort((a, b) => (a.days_left ?? Infinity) - (b.days_left ?? Infinity) || a.name.localeCompare(b.name));
  return (
    <Card className="ledger-card">
      <div className="g-pad pb-2">
        <SectionHead
          className="!mb-0"
          title={`VRPRIME ${warehouse ? `${warehouse} ` : ""}stock`}
          sub={`${forecast.synced_at ? `Stock inventory software se ${formatDateTime(forecast.synced_at)} pe liya; har 30 minute mein update hota hai.` : "Inventory software se stock abhi liya nahi gaya."} Roz bikri = pichhle 14 din mein roz kitna gaya. Kitne din mein raste wala maal bhi gina hai.`}
        />
      </div>
      <table className="ledger">
        <thead>
          <tr>
            <th scope="col" className="min-w-[160px]">Product</th>
            <th scope="col">Line</th>
            <th scope="col" className="num">Stock mein</th>
            <th scope="col" className="num">Raste mein</th>
            <th scope="col" className="num">Roz bikri</th>
            <th scope="col" className="num">Kitne din</th>
            <th scope="col" className="num">Minimum</th>
            <th scope="col">Halat</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => (
            <tr key={p.product_id}>
              <th scope="row" className="text-left font-semibold">
                {p.name}
              </th>
              <td>{canEdit || canSetLine ? <LineCell p={p} lines={forecast.lines} /> : p.line_id ? (lineName.get(p.line_id) ?? "-") : <span className="text-muted">koi nahi</span>}</td>
              <td className="num tabular-nums">{p.linked ? formatNumber(p.stock) : "-"}</td>
              <td className="num tabular-nums">{formatNumber(p.transit)}</td>
              <td className="num tabular-nums">{p.sold_per_day === null ? <span className="text-muted">pata chal raha</span> : formatNumber(Math.round(p.sold_per_day))}</td>
              <td className={`num tabular-nums ${p.urgency === "urgent" ? "font-semibold text-bad" : ""}`}>{daysText(p.days_left) ?? "-"}</td>
              <td className="num tabular-nums">{canEdit ? <MinCell p={p} /> : p.min_units === null ? "-" : formatNumber(p.min_units)}</td>
              <td>{status(p, forecast.today)}</td>
            </tr>
          ))}
          {rows.length === 0 ? (
            <tr>
              <td colSpan={8} className="text-muted">
                Abhi koi active product nahi.
              </td>
            </tr>
          ) : null}
        </tbody>
      </table>
    </Card>
  );
}

function LineRow({ supplierId, line }: { supplierId: string; line: ForecastLine | null }) {
  const router = useRouter();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const [name, setName] = useState(line?.name ?? "");
  const [daily, setDaily] = useState(line ? String(line.daily_units) : "");
  const changed = name.trim() !== (line?.name ?? "") || daily !== (line ? String(line.daily_units) : "");
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        startTransition(async () => {
          if (toast.result(await saveLine(supplierId, line?.id ?? null, name, Number(daily)))) {
            if (!line) {
              setName("");
              setDaily("");
            }
            router.refresh();
          }
        });
      }}
    >
      <input className="input min-w-[180px] flex-1" aria-label="Line name" placeholder={line ? "" : "New line, e.g. Rat Balls"} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
      <label className="flex items-center gap-2">
        <input className="input w-28 text-right tabular-nums" inputMode="numeric" aria-label={`Pieces a day${line ? ` for ${line.name}` : ""}`} placeholder="pcs a day" value={daily} onChange={(e) => setDaily(e.target.value.replace(/\D/g, ""))} />
        <span className="t-caption">pcs a day</span>
      </label>
      <button type="submit" disabled={pending || !changed || !name.trim() || !daily} className={buttonClass(line ? "row" : "primary")}>
        {line ? "Save" : "Add line"}
      </button>
      {line ? (
        <ConfirmButton
          question={`Remove ${line.name}?`}
          disabled={pending}
          onConfirm={() =>
            startTransition(async () => {
              if (toast.result(await deleteLine(line.id))) router.refresh();
            })
          }
        />
      ) : null}
    </form>
  );
}

/** VRPRIME sets the supplier's lines and what each makes in a day. */
export function LinesEditor({ supplierId, lines }: { supplierId: string; lines: ForecastLine[] }) {
  return (
    <Card className="g-pad">
      <SectionHead title="Production lines" sub="What each line makes in a day. Targets are planned on these, one after another. Put each product on its line in the table below." />
      <div className="flex flex-col gap-2">
        {lines.map((l) => (
          <LineRow key={`${l.id}-${l.name}-${l.daily_units}`} supplierId={supplierId} line={l} />
        ))}
        <LineRow supplierId={supplierId} line={null} />
      </div>
    </Card>
  );
}
