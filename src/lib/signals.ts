// The rows of the signal list (src/components/supplier/signal-list.tsx): each target, dispatch, low supply and open send
// plan as one row with its light. Red: act now (urgent, late, due today, run out). Orange: today or watch it (soon, no
// answer yet, held, due tomorrow, low). Green: fine. Rajesh reads Hinglish ("hi"), VRPRIME English ("en"). Plain
// functions, so `node --test` can run them.

import { addDays, formatNumber } from "./format.ts";
import { dayName, isHeld, linePlans, liveTargets, type Forecast, type TargetStatus } from "./forecast.ts";
import { dispatchName } from "./series.ts";

export type Light = "bad" | "warn" | "ok";
export type Signal = { key: string; light: Light; title: string; sub?: string; value?: string; valueSub?: string; href?: string; tags?: string[]; /** Opens a card when tapped. */ opens?: boolean };
export type Lang = "hi" | "en";

const STATUS: Record<Lang, Record<TargetStatus, string>> = {
  hi: { open: "Jawab baaki", accepted: "Accept kiya", in_production: "Ban raha hai", dispatched: "Bhej diya" },
  en: { open: "No reply", accepted: "Accepted", in_production: "In production", dispatched: "Sent" },
};

const enDay = (day: string, today: string) => (day === today ? "today" : day === addDays(today, 1) ? "tomorrow" : day === addDays(today, -1) ? "yesterday" : dayName(day, today));

/** One row per live target, with tags for VRPRIME's chips: kind, no reply, late, held, its line, and when it is due. */
export function targetSignals(f: Forecast, lang: Lang): Signal[] {
  const today = f.today;
  const { plans } = linePlans(f);
  const late = new Map<string, number>();
  const lineOf = new Map(f.lines.map((l) => [l.id, l.name]));
  for (const p of plans) for (const q of p.queue) late.set(q.product.product_id, q.late_by);
  return liveTargets(f).map((p) => {
    const t = p.request;
    const held = isHeld(t, today);
    const lateBy = late.get(p.product_id) ?? 0;
    const overdue = !!t.make_by && t.make_by <= today;
    const light: Light = !held && (p.urgency === "urgent" || overdue || lateBy > 0) ? "bad" : held || p.urgency === "soon" || t.status === "open" ? "warn" : "ok";
    const by = t.make_by
      ? lang === "hi"
        ? `${dayName(t.make_by, today)} tak`
        : `by ${enDay(t.make_by, today)}`
      : lang === "hi"
        ? "jitna jaldi"
        : "as soon as it can";
    const heldText = held ? (lang === "hi" ? `Ruka: ${dayName(t.hold_until!, today)} se` : `Held till ${enDay(t.hold_until!, today)}`) : null;
    const lateText = !held && lateBy > 0 ? (lang === "hi" ? `${lateBy} din late` : `${lateBy} days late`) : null;
    const line = p.line_id ? lineOf.get(p.line_id) : undefined;
    const tags = ["kind:target", held ? "held" : "", t.status === "open" ? "ans:none" : "", !held && (overdue || lateBy > 0) ? "late" : "", line ? `line:${line}` : "line:none"];
    if (t.make_by && t.make_by <= today) tags.push("due:today");
    if (t.make_by && t.make_by <= addDays(today, 7)) tags.push("due:week");
    return {
      key: `target:${t.id}`,
      opens: true,
      light,
      title: p.name,
      sub: [`${formatNumber(t.target)} pcs ${by}`, heldText ?? lateText ?? STATUS[lang][t.status], lang === "en" && line ? line : ""].filter(Boolean).join(" · "),
      value: p.days_left === null ? "-" : `${p.days_left < 1 ? "<1" : formatNumber(Math.floor(p.days_left))}${lang === "hi" ? " din" : "d"}`,
      valueSub: lang === "hi" ? "stock bacha" : "stock left",
      tags: tags.filter(Boolean),
    };
  });
}

/** Linked products with no live target: the green "all fine" row. */
export function fineCount(f: Forecast): number {
  const live = new Set(liveTargets(f).map((p) => p.product_id));
  return f.products.filter((p) => p.linked && !live.has(p.product_id)).length;
}

export type DispatchLite = { id: string; number: number; status: string; due_on: string; lines: { cartons: number }[]; cartons: { status: string }[] };

/** Dispatches still to load (red: late or due today, orange: tomorrow) and, for VRPRIME, those on the road (green). */
export function dispatchSignals(list: readonly DispatchLite[], today: string, lang: Lang, href: (id: string) => string, road = false): Signal[] {
  const rows: Signal[] = [];
  for (const d of list) {
    const planned = d.lines.reduce((n, l) => n + l.cartons, 0);
    const loaded = d.cartons.filter((c) => c.status === "loaded").length;
    if (d.status === "planned" || d.status === "loading") {
      const light: Light = d.due_on <= today ? "bad" : d.due_on === addDays(today, 1) ? "warn" : "ok";
      const when = lang === "hi" ? (d.due_on < today ? `${dayName(d.due_on, today)} jaana tha` : `${dayName(d.due_on, today)} jaana hai`) : d.due_on < today ? `was due ${enDay(d.due_on, today)}` : `due ${enDay(d.due_on, today)}`;
      rows.push({
        key: `dispatch:${d.id}`,
        light,
        title: dispatchName(d),
        sub: `${when} · ${d.status === "loading" ? (lang === "hi" ? "load ho raha hai" : "loading") : lang === "hi" ? "load shuru nahi" : "not loading yet"}`,
        value: `${formatNumber(loaded)}/${formatNumber(planned)}`,
        valueSub: lang === "hi" ? "carton scan" : "cartons",
        href: href(d.id),
        tags: ["kind:dispatch", ...(d.due_on <= today ? ["due:today"] : []), ...(d.due_on < today ? ["late"] : []), ...(d.due_on <= addDays(today, 7) ? ["due:week"] : [])],
      });
    } else if (road && d.status === "closed") {
      rows.push({ key: `dispatch:${d.id}`, light: "ok", title: dispatchName(d), sub: "On the road to the warehouse", value: formatNumber(loaded), valueSub: "cartons", href: href(d.id), tags: ["kind:dispatch", "road"] });
    }
  }
  return rows;
}

export type SupplyLite = { id: string; name: string; simple_name?: string | null; kind?: string; unit: string; on_hand: number; low_level: number | null; active: boolean };

/** Supplies at or under their "low at": red when none is left, orange when low. */
export function supplySignals(items: readonly SupplyLite[], lang: Lang, href: string, qty: (i: SupplyLite) => string): Signal[] {
  return items
    .filter((i) => i.active && i.low_level !== null && i.on_hand <= i.low_level)
    .map((i) => ({
      key: `supply:${i.id}`,
      light: i.on_hand <= 0 ? ("bad" as const) : ("warn" as const),
      title: lang === "hi" ? i.simple_name || i.name : i.name,
      sub: i.on_hand <= 0 ? (lang === "hi" ? "Khatam: order karo" : "Run out") : lang === "hi" ? `Kam hai · ${qty({ ...i, on_hand: i.low_level! })} pe order karo` : `Low: reorder at ${qty({ ...i, on_hand: i.low_level! })}`,
      value: qty(i),
      valueSub: lang === "hi" ? "bacha" : "left",
      href,
      tags: ["kind:supply", ...(i.kind ? [`supply:${i.kind}`] : [])],
    }));
}

export type PlanLite = { id: string; number: number; due_on: string; status: string };

/** Send plans from VRPRIME that still need Rajesh's answer. */
export function planSignals(plans: readonly PlanLite[], today: string, href: string): Signal[] {
  return plans
    .filter((p) => p.status === "open")
    .map((p) => ({
      key: `plan:${p.id}`,
      light: p.due_on <= today ? ("bad" as const) : ("warn" as const),
      title: `VRPRIME plan ${p.number}`,
      sub: `Jawab do · ${dayName(p.due_on, today)} bhejna hai`,
      href,
      tags: ["kind:plan", ...(p.due_on <= today ? ["due:today"] : []), ...(p.due_on <= addDays(today, 7) ? ["due:week"] : [])],
    }));
}

export type Stat = { key: string; label: string; value: number; light?: Light };
export type Filter = { key: string; label: string };

/**
 * VRPRIME's control room over the rows: the big numbers (open targets, late, no reply, held) and the filter chips (act
 * now, no reply, late, held, due today or this week, each line, dispatches, on the road, and each kind of low supply).
 */
export function controlRoom(rows: readonly Signal[], lines: readonly { name: string }[], kinds: Record<string, string>): { stats: Stat[]; filters: Filter[] } {
  const n = (tag: string) => rows.filter((r) => r.tags?.includes(tag)).length;
  const stats: Stat[] = [
    { key: "kind:target", label: "Open targets", value: n("kind:target") },
    { key: "late", label: "Late", value: n("late"), light: "bad" },
    { key: "ans:none", label: "No reply", value: n("ans:none"), light: "warn" },
    { key: "held", label: "Held", value: n("held"), light: "warn" },
  ];
  const filters: Filter[] = [
    { key: "light:bad", label: "Act now" },
    { key: "ans:none", label: "No reply" },
    { key: "late", label: "Late" },
    { key: "held", label: "Held" },
    { key: "due:today", label: "Due today" },
    { key: "due:week", label: "Due in 7 days" },
    ...lines.map((l) => ({ key: `line:${l.name}`, label: l.name })),
    { key: "line:none", label: "No line" },
    { key: "kind:dispatch", label: "Dispatches" },
    { key: "road", label: "On the road" },
    { key: "kind:supply", label: "Supplies low" },
    ...Object.entries(kinds).map(([k, label]) => ({ key: `supply:${k}`, label })),
  ];
  return { stats, filters };
}
