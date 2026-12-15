"use client";

import { useMemo, useState } from "react";
import { Card, SectionHead, buttonClass } from "@/components/ui";
import { matchesSearch } from "@/components/supplier/product-picker";
import { quickRanges, rangeLabel } from "@/lib/day-book";
import { addDays, formatDate, formatNumber } from "@/lib/format";
import { formatQty, MOVE_REASON_LABEL, type ItemMove, type ItemStock, type MoveReason } from "@/lib/supplies";

// Stock changes, date wise (the user, 2026-12-08: "Give filters in Stock Changes Date wise selection"): pick the days
// (shortcuts or from-to), what kind of change, and one supply; the changes come day by day, newest first, each day
// with what came in and what went out. The page sends the last year of changes; this filters them on the phone.

const KINDS: { key: string; label: string; reasons: MoveReason[] }[] = [
  { key: "all", label: "Everything", reasons: ["purchase", "received", "production", "count"] },
  { key: "in", label: "Came in", reasons: ["purchase", "received"] },
  { key: "used", label: "Used in production", reasons: ["production"] },
  { key: "count", label: "Stock counts", reasons: ["count"] },
];

const chip = (on: boolean) => `flex h-9 shrink-0 items-center rounded-full border px-3.5 text-[13.5px] font-medium focus-ring ${on ? "border-ink bg-ink text-canvas" : "border-frame bg-surface text-ink"}`;

export function StockChanges({ moves, items, today, nameOf }: { moves: ItemMove[]; items: ItemStock[]; today: string; nameOf: (i: ItemStock) => string }) {
  const [from, setFrom] = useState(addDays(today, -29));
  const [to, setTo] = useState(today);
  const [kind, setKind] = useState("all");
  const [item, setItem] = useState("");
  const [more, setMore] = useState(1);
  const [q, setQ] = useState("");
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const oldest = moves.reduce((d, m) => (m.moved_on < d ? m.moved_on : d), today);
  const ranges = [...quickRanges(today), { label: "Last year", from: addDays(today, -365), to: today }];
  const reasons = KINDS.find((k) => k.key === kind)?.reasons ?? KINDS[0]!.reasons;
  const found = (m: ItemMove) => {
    if (!q.trim()) return true;
    const it = byId.get(m.item_id);
    return matchesSearch([it ? nameOf(it) : "", it?.name ?? "", MOVE_REASON_LABEL[m.reason], m.note ?? ""].join(" "), q);
  };
  const shown = moves.filter((m) => m.moved_on >= from && m.moved_on <= to && reasons.includes(m.reason) && (!item || m.item_id === item) && found(m));
  const days = useMemo(() => {
    const map = new Map<string, ItemMove[]>();
    for (const m of shown) map.set(m.moved_on, [...(map.get(m.moved_on) ?? []), m]);
    return [...map.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [shown]);
  const limit = 20 * more;
  const usedItems = [...new Set(moves.map((m) => m.item_id))].map((id) => byId.get(id)).filter((i): i is ItemStock => !!i).sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
  const qty = (m: ItemMove) => {
    const it = byId.get(m.item_id);
    return it ? formatQty(Math.abs(m.qty), it.unit) : formatNumber(Math.abs(m.qty));
  };
  // One supply picked: what came in and what went out over the days shown, in its unit.
  const picked = item ? byId.get(item) : undefined;
  const cameIn = shown.filter((m) => m.qty > 0).reduce((s, m) => s + m.qty, 0);
  const wentOut = shown.filter((m) => m.qty < 0).reduce((s, m) => s - m.qty, 0);

  return (
    <Card className="g-pad flex flex-col gap-4">
      <SectionHead title="Stock changes" sub={`${rangeLabel({ from, to }, today)} · ${formatNumber(shown.length)} ${shown.length === 1 ? "change" : "changes"}, day by day`} />

      <input type="search" className="input w-full" placeholder="Search a supply or note: dispatch 13, purchase, count…" aria-label="Search stock changes" value={q} onChange={(e) => (setQ(e.target.value), setMore(1))} />

      <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none]" role="group" aria-label="Dates">
        {ranges.map((r) => (
          <button
            key={r.label}
            type="button"
            aria-pressed={r.from === from && r.to === to}
            onClick={() => {
              setFrom(r.from);
              setTo(r.to);
              setMore(1);
            }}
            className={chip(r.from === from && r.to === to)}
          >
            {r.label}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <label className="flex min-w-[9.5rem] flex-1 flex-col gap-1.5 text-[15px] font-semibold min-[520px]:max-w-[12rem]">
          From
          <input type="date" value={from} min={oldest} max={today} onChange={(e) => e.target.value && setFrom(e.target.value)} className="input" />
        </label>
        <label className="flex min-w-[9.5rem] flex-1 flex-col gap-1.5 text-[15px] font-semibold min-[520px]:max-w-[12rem]">
          To
          <input type="date" value={to} min={from} max={today} onChange={(e) => e.target.value && setTo(e.target.value)} className="input" />
        </label>
        <label className="flex min-w-[12rem] flex-1 flex-col gap-1.5 text-[15px] font-semibold">
          Supply
          <select value={item} onChange={(e) => setItem(e.target.value)} className="input">
            <option value="">All supplies</option>
            {usedItems.map((i) => (
              <option key={i.id} value={i.id}>
                {nameOf(i)}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none]" role="group" aria-label="What changed">
        {KINDS.map((k) => (
          <button key={k.key} type="button" aria-pressed={kind === k.key} onClick={() => setKind(k.key)} className={chip(kind === k.key)}>
            {k.label}
          </button>
        ))}
      </div>

      {picked ? (
        <div className="grid grid-cols-2 gap-3">
          <div>
            <p className="t-caption">Came in</p>
            <p className="t-score mt-1 text-[26px] text-ok">+{formatQty(cameIn, picked.unit)}</p>
          </div>
          <div>
            <p className="t-caption">Went out</p>
            <p className="t-score mt-1 text-[26px] text-bad">−{formatQty(wentOut, picked.unit)}</p>
          </div>
        </div>
      ) : null}

      {days.length ? (
        <div className="flex flex-col gap-4">
          {days.slice(0, limit).map(([day, list]) => (
            <section key={day} aria-label={formatDate(day, today)}>
              <h3 className="flex items-baseline justify-between gap-3 border-b border-line-soft pb-1.5 text-[15px] font-medium">
                {day === today ? "Today" : day === addDays(today, -1) ? "Yesterday" : formatDate(day, today)}
                <span className="text-[14px] font-semibold text-muted">
                  {formatNumber(list.length)} {list.length === 1 ? "change" : "changes"}
                </span>
              </h3>
              <ul className="divide-y divide-line-soft">
                {list.map((m) => {
                  const it = byId.get(m.item_id);
                  return (
                    <li key={m.id} className="flex items-center justify-between gap-4 py-2.5">
                      <div className="min-w-0">
                        <p className="font-semibold">{it ? nameOf(it) : "Supply"}</p>
                        <p className="t-caption">
                          {MOVE_REASON_LABEL[m.reason]}
                          {m.note ? ` · ${m.note}` : ""}
                        </p>
                      </div>
                      <p className={`shrink-0 text-right font-bold tabular-nums ${m.qty < 0 ? "text-bad" : "text-ok"}`}>
                        {m.qty > 0 ? "+" : "−"}
                        {qty(m)}
                      </p>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
          {days.length > limit ? (
            <button type="button" onClick={() => setMore((n) => n + 1)} className={buttonClass("outline")}>
              Show older days
            </button>
          ) : null}
        </div>
      ) : (
        <p className="t-caption">No stock changes on these days{item ? " for this supply" : ""}{q.trim() ? " matching this search" : ""}. Pick other dates above.</p>
      )}
    </Card>
  );
}
