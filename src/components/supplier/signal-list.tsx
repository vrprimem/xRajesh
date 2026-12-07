"use client";

import Link from "next/link";
import { useMemo, useState } from "react";

// The signal list: one row per thing, a light on the left (red: act now, orange: today or watch it, green: fine), the
// name, one line on what it is, and its number on the right. A row opens a card (onOpen) or a page (href). Above it,
// optionally, a strip of big numbers and filter chips; tapping a number or a chip shows only those rows. Rajesh's home,
// and VRPRIME's control room, use it (the user, 2026-12-08: "My mix", matte black with red, orange and green lights).

import type { Light, Signal } from "@/lib/signals";

export type { Light, Signal };

/** A filter: "light:bad" matches the light; anything else matches a row's tag. */
export type SignalFilter = { key: string; label: string };
/** A big number at the top; tapping it shows its rows. */
export type SignalStat = { key: string; label: string; value: number; light?: Light };

const LIGHT_WORD: Record<Light, string> = { bad: "Red", warn: "Orange", ok: "Green" };
const RANK: Record<Light, number> = { bad: 0, warn: 1, ok: 2 };

export function SignalLight({ light, size = 11 }: { light: Light; size?: number }) {
  return (
    <span
      aria-hidden
      className="inline-block shrink-0 rounded-full"
      style={{ width: size, height: size, background: `var(--${light})`, boxShadow: `0 0 12px 1px color-mix(in srgb, var(--${light}) 55%, transparent)` }}
    />
  );
}

const matches = (s: Signal, filter: string) => (filter.startsWith("light:") ? s.light === filter.slice(6) : (s.tags ?? []).includes(filter));

export function SignalList({
  rows,
  stats,
  filters,
  onOpen,
  allLabel = "All",
  empty = "Nothing here.",
  searchLabel,
  label,
}: {
  rows: Signal[];
  stats?: SignalStat[];
  filters?: SignalFilter[];
  onOpen?: (key: string) => void;
  allLabel?: string;
  empty?: string;
  /** A search box over the names, when given (VRPRIME's long lists). */
  searchLabel?: string;
  label: string;
}) {
  const [filter, setFilter] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const sorted = useMemo(() => [...rows].sort((a, b) => RANK[a.light] - RANK[b.light]), [rows]);
  const q = query.trim().toLowerCase();
  const shown = sorted.filter((s) => (!filter || matches(s, filter)) && (!q || `${s.title} ${s.sub ?? ""}`.toLowerCase().includes(q)));
  const count = (key: string) => rows.filter((s) => matches(s, key)).length;
  const pick = (key: string) => setFilter((f) => (f === key ? null : key));

  return (
    <section aria-label={label} className="flex flex-col gap-3">
      {stats?.length ? (
        <div className="grid grid-cols-2 gap-2 min-[560px]:grid-cols-4">
          {stats.map((s) => (
            <button
              key={s.key}
              type="button"
              aria-pressed={filter === s.key}
              onClick={() => pick(s.key)}
              className={`flex flex-col items-start gap-1 rounded-[14px] border bg-surface px-3.5 py-2.5 text-left focus-ring active:scale-[0.98] ${filter === s.key ? "border-ink" : "border-frame"}`}
            >
              <span className="text-[28px] font-medium leading-none tabular-nums" style={{ color: s.light && s.value ? `var(--${s.light})` : "var(--ink)" }}>
                {s.value}
              </span>
              <span className="text-[13px] text-muted">{s.label}</span>
            </button>
          ))}
        </div>
      ) : null}

      {filters?.length ? (
        <div role="group" aria-label="Filter" className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none]">
          <Chip on={filter === null} onClick={() => setFilter(null)} label={allLabel} n={rows.length} />
          {filters.map((f) => {
            const n = count(f.key);
            return n || filter === f.key ? <Chip key={f.key} on={filter === f.key} onClick={() => pick(f.key)} label={f.label} n={n} light={f.key.startsWith("light:") ? (f.key.slice(6) as Light) : undefined} /> : null;
          })}
        </div>
      ) : null}

      {searchLabel ? (
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={searchLabel} aria-label={searchLabel} className="h-11 rounded-[12px] border border-frame bg-surface px-3.5 text-[15px] focus-ring" />
      ) : null}

      {shown.length ? (
        <ul className="overflow-hidden rounded-[18px] border border-frame bg-surface">
          {shown.map((s) => (
            <li key={s.key} className="border-b border-line-soft last:border-b-0">
              <Row s={s} onOpen={onOpen} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-[18px] border border-frame bg-surface px-4 py-4 text-[14px] text-muted">{empty}</p>
      )}
    </section>
  );
}

function Chip({ on, onClick, label, n, light }: { on: boolean; onClick: () => void; label: string; n: number; light?: Light }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={`flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-[13.5px] font-medium focus-ring ${on ? "border-ink bg-ink text-canvas" : "border-frame bg-surface text-ink"}`}
    >
      {light ? <SignalLight light={light} size={10} /> : null}
      {label}
      <span className={`tabular-nums ${on ? "" : "text-faint"}`}>{n}</span>
    </button>
  );
}

function Row({ s, onOpen }: { s: Signal; onOpen?: (key: string) => void }) {
  const body = (
    <>
      <SignalLight light={s.light} />
      <span className="sr-only">{LIGHT_WORD[s.light]}: </span>
      <span className="min-w-0 flex-1">
        <span className="block line-clamp-2 text-[15.5px] font-medium leading-snug">{s.title}</span>
        {s.sub ? <span className="mt-0.5 block text-[12.5px] leading-snug text-muted">{s.sub}</span> : null}
      </span>
      {s.value ? (
        <span className="shrink-0 text-right">
          <span className="block text-[17px] font-medium leading-none tabular-nums">{s.value}</span>
          {s.valueSub ? <span className="mt-1 block text-[11px] text-faint">{s.valueSub}</span> : null}
        </span>
      ) : null}
      {s.href || (onOpen && s.opens) ? (
        <svg aria-hidden viewBox="0 0 24 24" className="h-5 w-5 shrink-0 text-faint" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round">
          <path d="m9 6 6 6-6 6" />
        </svg>
      ) : null}
    </>
  );
  const cls = "flex min-h-[60px] w-full items-center gap-3 px-3.5 py-2.5 text-left focus-ring hover:bg-[var(--row-hover)] active:bg-panel2";
  if (s.href)
    return (
      <Link href={s.href} className={cls}>
        {body}
      </Link>
    );
  if (onOpen && s.opens)
    return (
      <button type="button" onClick={() => onOpen(s.key)} className={cls}>
        {body}
      </button>
    );
  return <div className={cls}>{body}</div>;
}
