"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { ConfirmButton } from "@/components/supplier/entry-kit";
import { WithPhoto } from "@/components/supplier/product-photo";
import { useToast } from "@/components/toast";
import { Card, Chip, SectionHead, buttonClass } from "@/components/ui";
import { TARGET_STATUS_LABEL, URGENCY_LABEL, URGENCY_TONE, comingUp, dayName, expectedTarget, daysText, linePlans, liveTargets, workText, type Forecast, type ForecastLine, type ForecastProduct, type QueueItem } from "@/lib/forecast";
import { formatDateTime, formatNumber } from "@/lib/format";
import { deleteLine, respondProduce, saveLine, setProductLine, setThreshold } from "@/server/actions/supplier";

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

/** The live targets, most pressing first, each with what, how much, by when, how urgent and how the line copes. */
export function TargetList({ forecast, canAnswer, photos = {} }: { forecast: Forecast; canAnswer: boolean; photos?: Record<string, string> }) {
  const router = useRouter();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const targets = liveTargets(forecast);
  const { plans } = linePlans(forecast);
  const slot = new Map<string, { line: ForecastLine; item: QueueItem }>();
  for (const p of plans) for (const item of p.queue) slot.set(item.product.product_id, { line: p.line, item });
  const answer = (id: string, status: string) =>
    startTransition(async () => {
      if (toast.result(await respondProduce(id, status))) router.refresh();
    });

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
                {at.item.late_by ? `: ${at.item.late_by} din late, isliye ise pehle shuru karo ya extra shift lagao` : ""}.
              </p>
            ) : (
              <p className="t-caption">Is product ki line abhi set nahi hai, isliye ready date nahi nikli.</p>
            )}
            <p className="t-caption">Target aaya: {formatDateTime(t.raised_at)}</p>
            {canAnswer ? (
              <div className="flex flex-wrap gap-2">
                {ANSWERS.map((a) => (
                  <button key={a.status} type="button" aria-pressed={t.status === a.status} disabled={pending || t.status === a.status} onClick={() => answer(t.id, a.status)} className={buttonClass(t.status === a.status ? "primary" : "row")}>
                    {a.label}
                  </button>
                ))}
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

/** Each line's queue of targets with ready dates, and what goes under its minimum in the next week. */
export function LinePlanCard({ forecast }: { forecast: Forecast }) {
  const { plans, noLine } = linePlans(forecast);
  const soon = comingUp(forecast);
  const today = forecast.today;
  const total = forecast.lines.reduce((n, l) => n + l.daily_units, 0);
  return (
    <Card className="g-pad">
      <SectionHead title="Aapki lines" sub={forecast.lines.length ? `Har line aage kya banayegi aur kab ready hoga. Sab lines milakar: roz lagbhag ${formatNumber(total)} pcs.` : "Abhi koi line set nahi hai: VRPRIME add karega."} />
      <div className="flex flex-col divide-y divide-line-soft">
        {plans.map(({ line, queue, free_on }) => (
          <div key={line.id} className="flex flex-col gap-1.5 py-3 first:pt-0 last:pb-0">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4">
              <p className="text-[16px] font-semibold">{line.name}</p>
              <p className="t-caption">
                {formatNumber(line.daily_units)} pcs roz · {queue.length ? `free ${dayName(free_on, today)}` : "abhi free"}
              </p>
            </div>
            {queue.length ? (
              <ol className="flex flex-col gap-1">
                {queue.map((q, i) => (
                  <li key={q.product.product_id} className="flex flex-wrap items-baseline justify-between gap-x-4 text-[15px]">
                    <span>
                      {i + 1}. {q.product.name}: <span className="font-semibold tabular-nums">{formatNumber(q.product.request.target)} pcs</span>
                    </span>
                    <span className={q.late_by ? "font-semibold text-bad" : "text-muted"}>
                      ready {dayName(q.ready_on, today)}
                      {q.product.request.make_by ? `, chahiye ${dayName(q.product.request.make_by, today)}` : ""}
                      {q.late_by ? ` (${q.late_by} din late)` : ""}
                    </span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="t-caption">Abhi kuch banana nahi hai.</p>
            )}
          </div>
        ))}
      </div>
      {noLine.length ? <p className="t-caption mt-3">Bina line ke target: {noLine.map((p) => p.name).join(", ")}.</p> : null}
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
      className="input !min-h-9 !py-1"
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
export function ForecastTable({ forecast, canEdit, warehouse = "" }: { forecast: Forecast; canEdit: boolean; warehouse?: string }) {
  const lineName = new Map(forecast.lines.map((l) => [l.id, l.name]));
  const rows = [...forecast.products].sort((a, b) => (a.days_left ?? Infinity) - (b.days_left ?? Infinity) || a.name.localeCompare(b.name));
  return (
    <Card className="ledger-card">
      <div className="g-pad pb-2">
        <p className="t-card-title">VRPRIME {warehouse} mein stock aur kitne din chalega</p>
        <p className="t-caption mt-0.5">
          {forecast.synced_at ? `Stock inventory software se ${formatDateTime(forecast.synced_at)} pe liya; har 30 minute mein update hota hai.` : "Inventory software se stock abhi liya nahi gaya."} Roz bikri = pichhle 14 din mein roz kitna gaya. Kitne din mein raste wala maal bhi gina hai.
        </p>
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
              <td>{canEdit ? <LineCell p={p} lines={forecast.lines} /> : p.line_id ? (lineName.get(p.line_id) ?? "-") : <span className="text-muted">koi nahi</span>}</td>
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
