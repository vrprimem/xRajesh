"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { FormButtons } from "@/components/supplier/entry-kit";
import { useToast } from "@/components/toast";
import { Card, Chip, EmptyState, Field, SectionHead, buttonClass } from "@/components/ui";
import { addDays, todayIST } from "@/lib/format";
import { StockChanges } from "@/components/supplier/stock-changes";
import { matchesSearch } from "@/components/supplier/product-picker";
import { quickRanges, rangeLabel } from "@/lib/day-book";
import { stockTotals } from "@/lib/stock-totals";
import { TotalsTiles } from "@/components/supplier/totals-tiles";
import { familyColours, pictureFor } from "@/lib/godown-pictures";
import { formatBoxes, formatQty, isLow, ITEM_KIND_LABEL, ITEM_KINDS, ITEM_UNITS, readNumber, removeSupplyText, staffItemName, UNIT_LABEL, UNIT_SHORT, type ItemKind, type ItemMove, type ItemStock, type ItemUnit } from "@/lib/supplies";
import { uploadSupplierPhoto } from "@/lib/supplier-photo-upload";
import { countItem, removeItem, saveItem, setItemPhoto } from "@/server/actions/supplies";

type Form = {
  id: string | null;
  name: string;
  kind: ItemKind;
  unit: ItemUnit;
  low: string;
  active: boolean;
  simple: string;
  simpleHi: string;
  simpleMr: string;
};
const NEW: Form = { id: null, name: "", kind: "bottle", unit: "pcs", low: "", active: true, simple: "", simpleHi: "", simpleMr: "" };
const formOf = (i: ItemStock): Form => ({
  id: i.id,
  name: i.name,
  kind: i.kind,
  unit: i.unit,
  low: i.low_level === null ? "" : String(i.low_level),
  active: i.active,
  simple: i.simple_name ?? "",
  simpleHi: i.simple_name_hi ?? "",
  simpleMr: i.simple_name_mr ?? "",
});

/** The stock list's quick filters. */
type View = "all" | "most" | "unused" | "low" | ItemKind;
const chip = (on: boolean) => `flex h-9 shrink-0 items-center rounded-full border px-3.5 text-[13.5px] font-medium focus-ring ${on ? "border-ink bg-ink text-canvas" : "border-frame bg-surface text-ink"}`;

/** How much of each supply production used from one day to another (both included). */
export function usedBetween(moves: ItemMove[], from: string, to: string): Record<string, number> {
  const used: Record<string, number> = {};
  for (const m of moves) if (m.reason === "production" && m.qty < 0 && m.moved_on >= from && m.moved_on <= to) used[m.item_id] = (used[m.item_id] ?? 0) - m.qty;
  return used;
}

/** How much of each supply production used over the last 7 days (today included). */
export function usedLastWeek(moves: ItemMove[], today: string): Record<string, number> {
  return usedBetween(moves, addDays(today, -6), today);
}

/** A supply matches a search by its name or any of its simple names. */
export function supplyMatches(i: Pick<ItemStock, "name" | "simple_name" | "simple_name_hi" | "simple_name_mr" | "kind">, q: string): boolean {
  if (!q.trim()) return true;
  const words = [i.name, i.simple_name, i.simple_name_hi, i.simple_name_mr, ITEM_KIND_LABEL[i.kind]].filter(Boolean).join(" ");
  return matchesSearch(words, q);
}

/**
 * The supplier's supplies (bottles, triggers, caps, chemicals, labels, cartons, packing) and their stock: goods in at
 * the godown adds, production takes by the recipes, a count sets it. No prices here: the warehouse person and VRPRIME
 * see this page too. Stock shows and is counted in boxes and pieces. `canEdit`: add and change supplies, how much a box
 * holds, the simple names the godown staff know them by, what a chemical makes when mixed, and their photos;
 * `canCount`: count stock. `photos`: links to the supplies' photos (the rest show a drawn picture). `staff`: the
 * reader is the warehouse person, who knows the supplies by their simple names. `startAdding` opens the form for a
 * new supply. With `canEdit`, each supply can also be removed for good; `usedIn` (each supply's products whose recipes
 * use it) goes into the question asked first.
 */
export function SuppliesPanel({
  supplierId,
  items,
  moves,
  daysLeft,
  canEdit,
  canCount,
  photos = {},
  staff = false,
  startAdding = false,
  usedIn = {},
}: {
  supplierId: string;
  items: ItemStock[];
  moves: ItemMove[];
  daysLeft: Record<string, number | null>;
  canEdit: boolean;
  canCount: boolean;
  photos?: Record<string, string>;
  staff?: boolean;
  startAdding?: boolean;
  usedIn?: Record<string, string[]>;
}) {
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const photoInput = useRef<HTMLInputElement>(null);
  const [photoFor, setPhotoFor] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const nameOf = (i: ItemStock) => (staff ? staffItemName(i) : i.name);
  // One colour per product for the drawn stickers and chemicals, as on the godown screen.
  const colours = useMemo(() => familyColours(items.map((i) => ({ kind: i.kind, name: staffItemName(i) }))), [items]);

  /** A photo of a supply, as a small JPEG in the supplier's folder, then put on the supply. */
  const uploadPhoto = async (file: File) => {
    const item = photoFor;
    if (!item) return;
    setUploading(true);
    try {
      const path = await uploadSupplierPhoto(supplierId, "items", file);
      if (path) toast.result(await setItemPhoto(item, path));
      else toast.show("The photo could not be uploaded. Check your connection and try again.", "bad");
    } finally {
      setUploading(false);
      setPhotoFor(null);
      if (photoInput.current) photoInput.current.value = "";
    }
  };
  const [form, setForm] = useState<Form | null>(canEdit && startAdding ? { ...NEW } : null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  // The supply being changed: its form opens under it, brought into view (a supply low in the list was changed off-screen).
  const editing = useRef<HTMLDivElement>(null);
  const editingId = form?.id ?? null;
  useEffect(() => {
    if (editingId) editing.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [editingId]);
  const [counting, setCounting] = useState<string | null>(null);
  const [countedBoxes, setCountedBoxes] = useState("");
  const [counted, setCounted] = useState("");
  const [countError, setCountError] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [view, setView] = useState<View>("all");
  const today = todayIST();
  const [q, setQ] = useState("");
  const [from, setFrom] = useState(addDays(today, -6));
  const [to, setTo] = useState(today);
  const used = useMemo(() => usedBetween(moves, from, to), [moves, from, to]);
  const period = rangeLabel({ from, to }, today);
  const oldest = moves.reduce((d, m) => (m.moved_on < d ? m.moved_on : d), addDays(today, -365));
  const live = items.filter((i) => (showAll || i.active) && supplyMatches(i, q));
  const low = live.filter(isLow);
  const kinds = ITEM_KINDS.filter((k) => live.some((i) => i.kind === k));
  const shown =
    view === "most"
      ? live.filter((i) => used[i.id]).sort((a, b) => used[b.id] - used[a.id])
      : view === "unused"
        ? live.filter((i) => !used[i.id])
        : view === "low"
          ? low
          : view === "all"
            ? live
            : live.filter((i) => i.kind === view);
  const shownIds = new Set(shown.map((i) => i.id));
  const unitById = new Map(items.map((i) => [i.id, i.unit]));
  const views: { key: View; label: string }[] = [
    { key: "all", label: "All" },
    { key: "most", label: "Most used" },
    { key: "unused", label: "Not used" },
    { key: "low", label: `Low${low.length ? ` (${low.length})` : ""}` },
    ...kinds.map((k) => ({ key: k as View, label: ITEM_KIND_LABEL[k] })),
  ];

  const submit = () => {
    if (!form) return;
    const e: Record<string, string> = {};
    if (!form.name.trim()) e.name = "Enter a name";
    const lowLevel = form.low.trim() ? readNumber(form.low) : null;
    if (form.low.trim() && lowLevel === null) e.low = "A number, or leave it empty";
    setErrors(e);
    if (Object.keys(e).length) return;
    startTransition(async () => {
      const result = await saveItem(supplierId, {
        id: form.id,
        name: form.name,
        kind: form.kind,
        unit: form.unit,
        low_level: lowLevel,
        active: form.active,
        simple_name: form.simple,
        simple_name_hi: form.simpleHi,
        simple_name_mr: form.simpleMr,
      });
      if (toast.result(result)) setForm(null);
      else if (!result.ok && result.fieldErrors) setErrors(result.fieldErrors);
    });
  };

  /** Removes a supply for good, once the owner has read what goes with it. */
  const remove = (item: ItemStock) => {
    if (!window.confirm(removeSupplyText(item, usedIn[item.id] ?? []))) return;
    startTransition(async () => {
      if (!toast.result(await removeItem(item.id))) return;
      if (form?.id === item.id) setForm(null);
      if (counting === item.id) setCounting(null);
    });
  };

  /** A count in boxes and loose pieces (or kg, litres): the stock becomes what was counted. */
  const saveCount = (item: ItemStock) => {
    const boxes = countedBoxes.trim() ? readNumber(countedBoxes) : 0;
    const loose = counted.trim() ? readNumber(counted) : 0;
    if (boxes === null || loose === null || (!countedBoxes.trim() && !counted.trim()) || (boxes > 0 && !Number.isInteger(boxes))) {
      return setCountError(item.box_qty ? "Enter the full boxes and the loose ones you counted" : `Enter what you counted, in ${UNIT_LABEL[item.unit].toLowerCase()}`);
    }
    const total = Math.round(((item.box_qty ? boxes * item.box_qty : 0) + loose) * 1000) / 1000;
    startTransition(async () => {
      const result = await countItem(item.id, total, "");
      if (toast.result(result)) setCounting(null);
    });
  };

  /** The form to add a supply (at the top) or change one (under it, where the owner tapped Edit). */
  const formCard = (form: Form) => (
        <Card className="g-pad">
          <form
            noValidate
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <p className="t-card-title">{form.id ? `Edit ${form.name}` : "Add a supply"}</p>
            <div className="grid gap-4 min-[700px]:grid-cols-2">
              <Field label="Name" htmlFor="si-name" required error={errors.name} hint="As you buy it, e.g. 19MM 100ML BOSTON WHITE BOTTLE">
                <input id="si-name" className="input" maxLength={120} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              </Field>
              <Field label="Kind" htmlFor="si-kind" required>
                <select
                  id="si-kind"
                  className="input"
                  value={form.kind}
                  // A chemical is bought by the kg.
                  onChange={(e) => setForm({ ...form, kind: e.target.value as ItemKind, unit: e.target.value === "chemical" && form.unit === "pcs" ? "kg" : form.unit })}
                >
                  {ITEM_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {ITEM_KIND_LABEL[k]}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Counted in" htmlFor="si-unit" required>
                <select id="si-unit" className="input" value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value as ItemUnit })}>
                  {ITEM_UNITS.map((u) => (
                    <option key={u} value={u}>
                      {UNIT_LABEL[u]}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Low at" htmlFor="si-low" error={errors.low} hint="Shown as low at or under this.">
                <input id="si-low" className="input" inputMode="decimal" placeholder="e.g. 500" value={form.low} onChange={(e) => setForm({ ...form, low: e.target.value })} />
              </Field>
              <p className="t-caption self-end">How many in one box: the warehouse person says it at the godown, when goods come in or at a count.</p>
            </div>
            {form.kind === "chemical" ? (
              <p className="t-caption -mt-1">A chemical is counted in kg (or litres). In a product&rsquo;s recipe, put how much of it goes in one piece: production takes that off its stock.</p>
            ) : null}
            <fieldset className="flex flex-col gap-3 rounded-[12px] border border-line-soft p-3">
              <legend className="px-1 text-[15px] font-bold">Name for the godown staff</legend>
              <p className="t-caption -mt-1">What the warehouse staff call it. Their godown screen shows this, in the language they pick; you see the name above.</p>
              <div className="grid gap-4 min-[700px]:grid-cols-3">
                <Field label="Simple name" htmlFor="si-simple" error={errors.simple_name} hint="e.g. 100ml Bottle">
                  <input id="si-simple" className="input" maxLength={120} value={form.simple} onChange={(e) => setForm({ ...form, simple: e.target.value })} />
                </Field>
                <Field label="In Hindi (हिंदी)" htmlFor="si-simple-hi" error={errors.simple_name_hi} hint="e.g. 100ml बोतल. Empty: the simple name.">
                  <input id="si-simple-hi" className="input" lang="hi" maxLength={120} value={form.simpleHi} onChange={(e) => setForm({ ...form, simpleHi: e.target.value })} />
                </Field>
                <Field label="In Marathi (मराठी)" htmlFor="si-simple-mr" error={errors.simple_name_mr} hint="e.g. 100ml बाटली. Empty: the simple name.">
                  <input id="si-simple-mr" className="input" lang="mr" maxLength={120} value={form.simpleMr} onChange={(e) => setForm({ ...form, simpleMr: e.target.value })} />
                </Field>
              </div>
            </fieldset>
            {form.id ? (
              <label className="flex items-center gap-2 text-[15px]">
                <input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} />
                In use (shown in the lists)
              </label>
            ) : null}
            <FormButtons pending={pending} onCancel={() => setForm(null)} />
          </form>
        </Card>
  );

  return (
    <div className="flex flex-col gap-4">
      {canEdit ? <input ref={photoInput} type="file" accept="image/*" className="sr-only" aria-label="Photo of the supply" onChange={(e) => e.target.files?.[0] && void uploadPhoto(e.target.files[0])} /> : null}
      {canEdit ? (
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => (setForm({ ...NEW }), setErrors({}))} className={buttonClass("primary")}>
            Add a supply
          </button>
        </div>
      ) : null}

      {form && !form.id ? formCard(form) : null}

      {items.length === 0 ? (
        <EmptyState title="No supplies yet" body={canEdit ? "Add what you buy to make your products: bottles, triggers, caps, chemicals, labels and cartons." : "The owner has not added any supplies yet."} />
      ) : (
        <Card className="g-pad">
          <SectionHead
            title="Stock"
            sub="Goods in at the godown adds; production takes what its recipe uses (a closed dispatch counts as made for what was not entered); a count sets it. How long it lasts is at the rate production used it over the last 30 days."
            action={
              items.some((i) => !i.active) ? (
                <button type="button" onClick={() => setShowAll(!showAll)} className={buttonClass("row")}>
                  {showAll ? "Hide unused" : "Show unused"}
                </button>
              ) : undefined
            }
          />
          <input type="search" className="input mb-3 w-full" placeholder="Search a supply: bottle, trigger, DMDM…" aria-label="Search supplies" value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="mb-3 rounded-xl border border-line-soft p-3">
            <p className="mb-2 text-[14px] font-semibold">
              Usage dates <span className="font-normal text-muted">· {period}</span>
            </p>
            <div className="-mx-1 mb-2 flex gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none]" role="group" aria-label="Usage dates">
              {quickRanges(today).map((r) => (
                <button key={r.label} type="button" aria-pressed={r.from === from && r.to === to} onClick={() => (setFrom(r.from), setTo(r.to))} className={chip(r.from === from && r.to === to)}>
                  {r.label}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap gap-3">
              <label className="flex min-w-[9.5rem] flex-1 flex-col gap-1 text-[14px] font-semibold min-[520px]:max-w-[12rem]">
                From
                <input type="date" value={from} min={oldest} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} className="input" />
              </label>
              <label className="flex min-w-[9.5rem] flex-1 flex-col gap-1 text-[14px] font-semibold min-[520px]:max-w-[12rem]">
                To
                <input type="date" value={to} min={from} max={today} onChange={(e) => e.target.value && setTo(e.target.value)} className="input" />
              </label>
            </div>
          </div>
          <div className="mb-1 flex flex-wrap gap-2" role="group" aria-label="Filter supplies">
            {views.map((v) => (
              <button key={v.key} type="button" aria-pressed={view === v.key} onClick={() => setView(v.key)} className={chip(view === v.key)}>
                {v.label}
              </button>
            ))}
          </div>
          <p className="t-caption mb-1">
            {shown.length} {shown.length === 1 ? "supply" : "supplies"}
            {q.trim() ? ` matching "${q.trim()}"` : ""}
            {view === "most" || view === "unused" ? ` · ${period}` : ""}
          </p>
          {shown.length ? (
            <div className="my-2">
              <TotalsTiles
                totals={stockTotals(
                  moves.filter((m) => m.moved_on >= from && m.moved_on <= to && shownIds.has(m.item_id)),
                  (id) => unitById.get(id),
                  shown,
                )}
                caption={`${shown.length} ${shown.length === 1 ? "supply" : "supplies"} · ${period}`}
              />
            </div>
          ) : null}
          {shown.length === 0 ? <p className="t-caption py-4">{q.trim() ? "No supply matches this search." : "Nothing here."}</p> : null}
          <ul className="divide-y divide-line-soft">
            {shown.map((i) => (
              <li key={i.id} className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 ${i.active ? "" : "opacity-60"}`}>
                {/* The supply's photo, or a drawn picture until one is added: what the godown staff see. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={photos[i.id] ?? pictureFor(i.kind, staffItemName(i), colours)} alt="" width={44} height={44} loading="lazy" decoding="async" className="h-11 w-11 shrink-0 rounded-[10px] bg-white object-cover" />
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 font-semibold">
                    {nameOf(i)}
                    {isLow(i) ? <Chip tone="bad">Low</Chip> : null}
                    {i.active ? null : <span className="font-normal text-muted">not in use</span>}
                  </p>
                  <p className="t-caption tabular-nums">
                    {used[i.id] ? `used ${formatQty(used[i.id], i.unit)} · ${period}` : `not used · ${period}`}
                    {daysLeft[i.id] != null ? ` · lasts ${Math.max(0, Math.floor(daysLeft[i.id] as number))} days` : ""}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-[17px] font-semibold tabular-nums">{formatBoxes(i.on_hand, i.unit, i.box_qty)}</p>
                  {i.box_qty && i.on_hand >= i.box_qty ? <p className="t-caption tabular-nums">{formatQty(i.on_hand, i.unit)} in all</p> : null}
                </div>
                {(canCount || canEdit) && counting !== i.id && form?.id !== i.id ? (
                  <div className="flex w-full flex-wrap justify-end gap-2 min-[700px]:w-auto">
                    {canCount ? (
                      <button type="button" onClick={() => (setCounting(i.id), setCountedBoxes(""), setCounted(""), setCountError(""))} className={buttonClass("row")}>
                        Count
                      </button>
                    ) : null}
                    {canEdit ? (
                      <>
                        <button type="button" onClick={() => (setForm(formOf(i)), setErrors({}), setCounting(null))} className={buttonClass("row")}>
                          Edit
                        </button>
                        <button type="button" disabled={uploading} onClick={() => (setPhotoFor(i.id), photoInput.current?.click())} className={buttonClass("row")}>
                          {uploading && photoFor === i.id ? "Uploading..." : i.photo_path ? "Change photo" : "Add photo"}
                        </button>
                        <button type="button" disabled={pending} onClick={() => remove(i)} className={buttonClass("row", "text-bad")}>
                          Remove
                        </button>
                      </>
                    ) : null}
                  </div>
                ) : null}
                {form?.id === i.id ? <div ref={editing} className="w-full scroll-mt-36">{formCard(form)}</div> : null}
                {counting === i.id ? (
                  <form
                    noValidate
                    className="flex w-full flex-wrap items-center justify-end gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      saveCount(i);
                    }}
                  >
                    <span className="text-[15px] font-semibold">Counted</span>
                    {i.box_qty ? (
                      <div className="relative">
                        <input id={`icb-${i.id}`} aria-label="Full boxes" autoFocus className="input w-28 pr-14" inputMode="numeric" value={countedBoxes} onChange={(e) => (setCountedBoxes(e.target.value), setCountError(""))} />
                        <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[14px] text-muted">boxes</span>
                      </div>
                    ) : null}
                    <div className="relative">
                      <input
                        id={`ic-${i.id}`}
                        aria-label={i.box_qty ? `Loose ${UNIT_LABEL[i.unit].toLowerCase()}` : `Counted, in ${UNIT_LABEL[i.unit].toLowerCase()}`}
                        autoFocus={!i.box_qty}
                        className="input w-32 pr-10"
                        inputMode="decimal"
                        placeholder={i.box_qty ? "loose" : undefined}
                        value={counted}
                        onChange={(e) => (setCounted(e.target.value), setCountError(""))}
                      />
                      <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[14px] text-muted">{UNIT_SHORT[i.unit]}</span>
                    </div>
                    <button type="submit" disabled={pending} className={buttonClass("primary", "g-btn-row")}>
                      Save
                    </button>
                    <button type="button" onClick={() => setCounting(null)} className={buttonClass("row")}>
                      Cancel
                    </button>
                    {countError ? <span className="w-full text-right text-[14px] font-semibold text-bad">{countError}</span> : null}
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {moves.length ? <StockChanges moves={moves} items={items} today={todayIST()} nameOf={nameOf} /> : null}
    </div>
  );
}
