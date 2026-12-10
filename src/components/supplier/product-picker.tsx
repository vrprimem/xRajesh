"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ProductPhoto } from "@/components/supplier/product-photo";

type Pickable = { id: string; name: string; units_per_carton: number };

/** Every typed word must be in the name, in any order: "rat 100" finds "Rat 100ml". */
export function matchesSearch(name: string, query: string): boolean {
  const n = name.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => n.includes(w));
}

/**
 * Choose a product by typing part of its name, instead of scrolling a long list. Shows the chosen product; a tap opens a
 * search box with the products that match, photos included. `note(id)`: a short word after a product's name.
 */
export function ProductPicker({
  products,
  photos,
  value,
  onPick,
  label,
  note,
}: {
  products: Pickable[];
  photos: Record<string, string>;
  value: string;
  onPick: (id: string) => void;
  label: string;
  note?: (id: string) => string | null;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const current = products.find((p) => p.id === value);
  const found = useMemo(() => products.filter((p) => matchesSearch(p.name, q)), [products, q]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => box.current && !box.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const pick = (id: string) => {
    onPick(id);
    setOpen(false);
    setQ("");
  };

  return (
    <div ref={box} className="relative min-w-0 flex-1">
      {open ? (
        <input
          autoFocus
          type="search"
          className="input w-full"
          placeholder="Type to search: rat, 250ml, lizard…"
          aria-label={`Search ${label}`}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") setOpen(false);
            if (e.key === "Enter" && found[0]) {
              e.preventDefault();
              pick(found[0].id);
            }
          }}
        />
      ) : (
        <button type="button" aria-label={label} onClick={() => setOpen(true)} className="input flex w-full items-center justify-between gap-2 text-left">
          <span className="truncate">{current ? `${current.name} (${current.units_per_carton}/carton)` : "Choose a product"}</span>
          <span aria-hidden className="shrink-0 text-muted">⌕</span>
        </button>
      )}
      {open ? (
        <ul role="listbox" aria-label={label} className="absolute left-0 right-0 z-30 mt-1 max-h-72 overflow-y-auto rounded-[12px] border border-frame bg-canvas p-1 shadow-xl">
          {found.length === 0 ? <li className="t-caption px-3 py-3">No product has that in its name.</li> : null}
          {found.map((p) => (
            <li key={p.id} role="option" aria-selected={p.id === value}>
              <button type="button" onClick={() => pick(p.id)} className={`flex w-full items-center gap-3 rounded-[10px] px-2 py-2 text-left hover:bg-row-hover ${p.id === value ? "bg-row-hover" : ""}`}>
                <ProductPhoto src={photos[p.id]} name={p.name} size={36} />
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] text-ink">{p.name}</span>
                  <span className="t-caption">
                    {p.units_per_carton}/carton{note?.(p.id) ? ` · ${note(p.id)}` : ""}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
