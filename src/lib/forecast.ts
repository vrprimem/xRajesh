// Selling speed, days of stock and production targets: what Rajesh's dashboard shows, read from supplier_forecast
// (supabase/migrations/20261207100000_forecast_targets.sql). The database works out each product's numbers; this file
// reads them, says them in words, and plans each line's queue of targets. Plain functions, so `node --test` can run them.

import { addDays, formatDate } from "./format.ts";

const weekday = new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", weekday: "short" });

// Words are in Hinglish: this is Rajesh's screen (the user, 2026-12-07: "Hinglish Needed for Rajesh").

/** "aaj", "kal", "beeta kal", or "Wed, 9 Dec" (with the year when not this one). */
export function dayName(day: string, today: string): string {
  if (day === today) return "aaj";
  if (day === addDays(today, 1)) return "kal";
  if (day === addDays(today, -1)) return "beeta kal";
  return `${weekday.format(new Date(`${day}T00:00:00Z`))}, ${formatDate(day, today)}`;
}

export type Urgency = "urgent" | "soon" | "planned" | "unknown";
export const URGENCY_LABEL: Record<Urgency, string> = { urgent: "Urgent", soon: "Jaldi", planned: "Planned", unknown: "Speed abhi pata nahi" };
export const URGENCY_TONE: Record<Urgency, "bad" | "warn" | "info" | "neutral"> = { urgent: "bad", soon: "warn", planned: "info", unknown: "neutral" };

export type TargetStatus = "open" | "accepted" | "in_production" | "dispatched";
export const TARGET_STATUS_LABEL: Record<TargetStatus, string> = { open: "Jawab baaki", accepted: "Accept kiya", in_production: "Ban raha hai", dispatched: "Bhej diya" };
export type HoldReason = "material" | "machine" | "labour" | "other";
export const HOLD_REASONS: HoldReason[] = ["material", "machine", "labour", "other"];
export const HOLD_REASON_LABEL: Record<HoldReason, string> = { material: "Raw material nahi hai", machine: "Machine / line kharab", labour: "Labour nahi hai", other: "Doosri wajah" };

/**
 * A target. hold_until: Rajesh cannot make it before this day (no raw material and so on), with the reason and his note;
 * null when it is not held.
 */
export type Target = {
  id: string;
  status: TargetStatus;
  target: number;
  make_by: string | null;
  raised_at: string;
  responded_at: string | null;
  hold_until: string | null;
  hold_reason: HoldReason | null;
  hold_note: string | null;
};

export type ForecastLine = { id: string; name: string; daily_units: number; position: number };
export type ForecastProduct = {
  product_id: string;
  name: string;
  line_id: string | null;
  units_per_carton: number;
  /** Linked to a product of the inventory software, so its stock is known. */
  linked: boolean;
  stock: number;
  transit: number;
  min_units: number | null;
  /** Pieces that go out a day; null until 3 days are recorded. */
  sold_per_day: number | null;
  sold_days: number;
  days_left: number | null;
  runs_out_on: string | null;
  below_min_on: string | null;
  urgency: Urgency | null;
  request: Target | null;
};
export type Forecast = { today: string; synced_at: string | null; lines: ForecastLine[]; products: ForecastProduct[] };

const num = (v: unknown) => Number(v ?? 0) || 0;
const numOrNull = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));
const str = (v: unknown) => (typeof v === "string" ? v : "");
const strOrNull = (v: unknown) => (typeof v === "string" && v ? v : null);
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const list = (v: unknown) => (Array.isArray(v) ? v.map(obj).filter((x): x is Record<string, unknown> => !!x) : []);
const URGENCIES: readonly string[] = ["urgent", "soon", "planned", "unknown"];
const STATUSES: readonly string[] = ["open", "accepted", "in_production", "dispatched"];
const REASONS: readonly string[] = HOLD_REASONS;

/** The database's answer as a Forecast; anything missing reads as empty. */
export function parseForecast(data: unknown, today: string): Forecast {
  const o = obj(data) ?? {};
  return {
    today: str(o.today) || today,
    synced_at: strOrNull(o.synced_at),
    lines: list(o.lines).map((l) => ({ id: str(l.id), name: str(l.name), daily_units: num(l.daily_units), position: num(l.position) })),
    products: list(o.products).map((p) => {
      const r = obj(p.request);
      return {
        product_id: str(p.product_id),
        name: str(p.name),
        line_id: strOrNull(p.line_id),
        units_per_carton: Math.max(1, num(p.units_per_carton)),
        linked: p.linked === true,
        stock: num(p.stock),
        transit: num(p.transit),
        min_units: numOrNull(p.min_units),
        sold_per_day: numOrNull(p.sold_per_day),
        sold_days: num(p.sold_days),
        days_left: numOrNull(p.days_left),
        runs_out_on: strOrNull(p.runs_out_on),
        below_min_on: strOrNull(p.below_min_on),
        urgency: URGENCIES.includes(str(p.urgency)) ? (p.urgency as Urgency) : null,
        request:
          r && STATUSES.includes(str(r.status))
            ? {
                id: str(r.id),
                status: r.status as TargetStatus,
                target: num(r.target),
                make_by: strOrNull(r.make_by),
                raised_at: str(r.raised_at),
                responded_at: strOrNull(r.responded_at),
                hold_until: strOrNull(r.hold_until),
                hold_reason: REASONS.includes(str(r.hold_reason)) ? (r.hold_reason as HoldReason) : null,
                hold_note: strOrNull(r.hold_note),
              }
            : null,
      };
    }),
  };
}

/** "5 din", "1 din", "1 din se kam", or null when it is not known. */
export function daysText(days: number | null): string | null {
  if (days === null) return null;
  if (days < 1) return "1 din se kam";
  return `${Math.floor(days).toLocaleString("en-IN")} din`;
}

const RANK: Record<Urgency, number> = { urgent: 0, soon: 1, planned: 2, unknown: 3 };

/** How much of its minimum a product still has at VRPRIME (in stock + on the way): 0.2 = a fifth. No minimum: 1. */
export function coverShare(p: ForecastProduct): number {
  return p.min_units ? (p.stock + p.transit) / p.min_units : 1;
}

/** Most pressing first: the earliest date to fulfil, then the fewest days left, then by urgency and name. */
export function byPressing(a: ForecastProduct, b: ForecastProduct): number {
  const da = a.request?.make_by ?? a.runs_out_on;
  const db = b.request?.make_by ?? b.runs_out_on;
  if (da !== db) return da === null ? 1 : db === null ? -1 : da.localeCompare(db);
  const la = a.days_left ?? Infinity;
  const lb = b.days_left ?? Infinity;
  if (la !== lb) return la - lb;
  const ra = RANK[a.urgency ?? "unknown"] - RANK[b.urgency ?? "unknown"];
  if (ra) return ra;
  return coverShare(a) - coverShare(b) || a.name.localeCompare(b.name);
}

/** The live targets still to be made (not those already dispatched), most pressing first. */
export function liveTargets(f: Forecast): (ForecastProduct & { request: Target })[] {
  return f.products.filter((p): p is ForecastProduct & { request: Target } => !!p.request && p.request.status !== "dispatched").sort(byPressing);
}

/** Products not under their minimum yet that will be within `days` days at today's selling speed. */
export function comingUp(f: Forecast, days = 7): ForecastProduct[] {
  const until = addDays(f.today, days);
  return f.products.filter((p) => !p.request && p.below_min_on !== null && p.below_min_on <= until).sort((a, b) => (a.below_min_on ?? "").localeCompare(b.below_min_on ?? ""));
}

/** The target a product will get when it goes under its minimum: at least 10,000, in full cartons (as the database). */
export function expectedTarget(p: ForecastProduct): number {
  return Math.ceil(Math.max(MIN_TARGET, p.min_units ?? 0) / p.units_per_carton) * p.units_per_carton;
}

/** The smallest target (the user, 2026-12-07: "minimum quantity him to prepare should be 10000 Units"). */
export const MIN_TARGET = 10000;

/**
 * One target in a line's queue: how many days of the line's work it is, the day the line starts it and the day it is
 * ready, how many days late that is against its date to fulfil, and how many of its pieces the line makes today.
 */
export type QueueItem = { product: ForecastProduct & { request: Target }; days: number; start_on: string; ready_on: string; late_by: number; today_pcs: number; held: boolean };

/** Held: Rajesh said he cannot make it yet, and that day has not come. */
export const isHeld = (t: Target, today: string) => !!t.hold_until && t.hold_until > today;
/** A line's queue, the first day it has nothing left (free_on), and its total pieces and days of work. */
export type LinePlan = { line: ForecastLine; queue: QueueItem[]; free_on: string; total_pcs: number; work_days: number };

const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/**
 * Each line's work, one target after another, most pressing first, starting today at the line's pieces a day: when each
 * would be ready, and how many days late that is against its date to fulfil. `free_on` is the first day with nothing left.
 * A held target goes after the others and does not start before the day Rajesh gave (the line may stand idle till then).
 */
export function linePlans(f: Forecast): { plans: LinePlan[]; noLine: (ForecastProduct & { request: Target })[] } {
  const targets = liveTargets(f);
  const plans = [...f.lines]
    .sort((a, b) => a.position - b.position || a.name.localeCompare(b.name))
    .map((line) => {
      const daily = Math.max(1, line.daily_units);
      const mine = targets.filter((t) => t.line_id === line.id);
      const free = mine.filter((t) => !isHeld(t.request, f.today));
      const held = mine.filter((t) => isHeld(t.request, f.today)).sort((a, b) => a.request.hold_until!.localeCompare(b.request.hold_until!) || byPressing(a, b));
      let at = 0; // days from today when the line is next free
      let total = 0;
      const queue = [...free, ...held].map((product) => {
        const target = product.request.target;
        const days = target / daily;
        const isH = isHeld(product.request, f.today);
        const begin = isH ? Math.max(at, dayDiff(f.today, product.request.hold_until!)) : at;
        const end = begin + days;
        const start_on = addDays(f.today, Math.floor(begin + 1e-9));
        const ready_on = addDays(f.today, Math.max(0, Math.ceil(end - 1e-9) - 1));
        const today_pcs = Math.max(0, Math.min(target, Math.round((1 - begin) * daily)));
        at = end;
        total += target;
        const late_by = product.request.make_by ? Math.max(0, dayDiff(product.request.make_by, ready_on)) : 0;
        return { product, days, start_on, ready_on, late_by, today_pcs, held: isH };
      });
      return { line, queue, free_on: addDays(f.today, Math.ceil(at - 1e-9)), total_pcs: total, work_days: total / daily };
    });
  const known = new Set(f.lines.map((l) => l.id));
  return { plans, noLine: targets.filter((t) => !t.line_id || !known.has(t.line_id)) };
}

/** "2 din ka kaam" / "aadhe din ya kam ka kaam". */
export function workText(days: number): string {
  if (days <= 0.5) return "aadhe din ya kam ka kaam";
  const d = Math.round(days * 2) / 2;
  return `${d.toLocaleString("en-IN")} din ka kaam`;
}
