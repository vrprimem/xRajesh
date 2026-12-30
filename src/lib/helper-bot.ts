// "Pucho": Rajesh's quick helper. He types a question in Hinglish (or English) and gets a short answer from his own
// portal's data, with links to the page that has the rest. No AI service: it reads keywords and names, so it answers
// fast, costs nothing and never makes anything up.

import type { Light, Signal } from "@/lib/signals";

export type BotSupply = { name: string; also: string[]; stock: string; low: boolean; daysLeft: number | null };
export type BotProduct = { name: string; ready: number; made7: number };
export type BotData = {
  /** False for the manager, who does not see prices and bills. */
  prices?: boolean;
  supplies: BotSupply[];
  products: BotProduct[];
  targets: Signal[];
  dispatches: Signal[];
};
export type BotLink = { label: string; href: string };
export type BotAnswer = { text: string; lines?: { light?: Light; text: string }[]; links?: BotLink[] };

/** Ready-made questions shown as chips. */
export const BOT_CHIPS = ["Kya kam hai?", "Aaj kya banana hai?", "Agla dispatch?", "Maal ready kitna?", "Bottle kitni bachi?"];

const has = (q: string, words: string[]) => words.some((w) => q.includes(w));
const n = (v: number) => new Intl.NumberFormat("en-IN").format(Math.round(v));
const STOP = new Set(
  "kitna kitni kitne bacha bachi bache hai hain he ka ki ke stock dikhao batao bata kya kaha kahan mera meri mere how much many left is of the in me mein abhi check karo".split(" "),
);

/** Words of the question that could be part of a name: "100ml bottle kitni bachi" -> ["100ml", "bottle"]. */
export function nameWords(q: string): string[] {
  return q
    .toLowerCase()
    .replace(/[?!.,]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOP.has(w));
}

/** Names that hold every one of the words, best (shortest) first. */
function find<T>(rows: T[], names: (r: T) => string[], words: string[]): T[] {
  if (!words.length) return [];
  return rows
    .filter((r) => names(r).some((name) => words.every((w) => name.toLowerCase().includes(w))))
    .sort((a, b) => names(a)[0].length - names(b)[0].length);
}

const signalLine = (s: Signal) => ({ light: s.light, text: [s.title, s.value, s.sub].filter(Boolean).join(" · ") });

export function answer(question: string, data: BotData): BotAnswer {
  const q = ` ${question.toLowerCase().trim()} `;
  if (!question.trim() || has(q, [" hi ", " hello", "namaste", " help", "madad", "kya kar sakte"])) {
    return { text: "Namaste! Mujhse pucho: kya kam hai, aaj kya banana hai, agla dispatch, maal ready kitna, ya kisi bhi saman ka naam likho (jaise \"250ml bottle\")." };
  }

  // A supply or product named in the question comes first: "rat 100ml ready", "trigger kitne".
  const words = nameWords(question).filter((w) => !["kam", "low", "ready", "taiyar", "dispatch", "banana", "target"].includes(w));
  const supplies = find(data.supplies, (s) => [s.name, ...s.also], words);
  const products = find(data.products, (p) => [p.name], words);
  const wantsReady = has(q, ["ready", "taiyar", "tayyar", "maal", "bana hua"]);
  if ((supplies.length || products.length) && words.length) {
    const lines = [
      ...(wantsReady ? [] : supplies.slice(0, 5).map((s) => ({ light: (s.low ? "bad" : "ok") as Light, text: `${s.name}: ${s.stock}${s.daysLeft !== null ? ` · ${Math.floor(s.daysLeft)} din chalega` : ""}${s.low ? " · kam hai" : ""}` }))),
      ...products.slice(0, 5).map((p) => ({ light: (p.ready > 0 ? "ok" : "warn") as Light, text: `${p.name}: ${n(p.ready)} pcs ready · is hafte ${n(p.made7)} bana` })),
    ];
    if (lines.length) {
      return { text: lines.length === 1 ? "Ye mila:" : `${lines.length} mile:`, lines, links: [supplies.length && !wantsReady ? { label: "Supplies kholo", href: "/supplier/supplies" } : { label: "Production kholo", href: "/supplier/production" }] };
    }
  }

  if (has(q, [" kam ", " low", "khatam", "kharid", "order kar", "mangana", "short"])) {
    const low = data.supplies.filter((s) => s.low);
    return low.length
      ? { text: `${low.length} saman kam hai:`, lines: low.slice(0, 8).map((s) => ({ light: "bad" as Light, text: `${s.name}: ${s.stock}` })), links: [{ label: "Supplies kholo", href: "/supplier/supplies" }] }
      : { text: "Sab theek hai, koi saman kam nahi.", links: [{ label: "Supplies kholo", href: "/supplier/supplies" }] };
  }
  if (has(q, ["dispatch", "gaadi", "gadi", " load", "bhejna", "truck"])) {
    const open = data.dispatches.slice(0, 4);
    return open.length
      ? { text: "Dispatch:", lines: open.map(signalLine), links: [{ label: "Dispatches kholo", href: "/supplier/dispatches" }] }
      : { text: "Abhi koi dispatch khula nahi hai.", links: [{ label: "Naya dispatch", href: "/supplier/dispatches/new" }] };
  }
  if (has(q, ["banana", "banao", "target", "kya karna", "aaj kya", "kaam", "order"])) {
    const top = data.targets.filter((t) => t.light !== "ok").slice(0, 6);
    const rows = top.length ? top : data.targets.slice(0, 6);
    return rows.length
      ? { text: top.length ? `Pehle ye ${top.length} dekho:` : "Sab time par hai. Agle target:", lines: rows.map(signalLine), links: [{ label: "Home kholo", href: "/supplier" }] }
      : { text: "Abhi koi target nahi hai.", links: [{ label: "Home kholo", href: "/supplier" }] };
  }
  if (has(q, ["ready", "taiyar", "tayyar", "maal", "godown"])) {
    const rows = data.products.filter((p) => p.ready !== 0).sort((a, b) => b.ready - a.ready);
    return rows.length
      ? { text: "Bana hua maal:", lines: rows.slice(0, 8).map((p) => ({ light: (p.ready > 0 ? "ok" : "warn") as Light, text: `${p.name}: ${n(p.ready)} pcs` })), links: [{ label: "Production kholo", href: "/supplier/production" }] }
      : { text: "Koi maal ready nahi dikh raha. Production entry karo ya count karo.", links: [{ label: "Production kholo", href: "/supplier/production" }] };
  }
  if (has(q, ["day book", "daybook", "kal ", "hisab", "hisaab", "aaya", "aya ", "maal aaya"])) {
    return { text: "Din ka pura hisaab day book me hai:", links: [{ label: "Day book kholo", href: "/supplier/daybook" }] };
  }
  if (has(q, ["paisa", "payment", "udhaar", "udhar", "baki", "baaki", "bill", "kharcha", "price", "rate", "daam", "bhav", "margin", "profit", "munafa"])) {
    if (data.prices === false) return { text: "Rate aur bill sirf owner dekh sakte hain." };
    return { text: "Rate, price aur margin yahan:", links: [{ label: "Pricing kholo", href: "/supplier/pricing" }] };
  }
  if (has(q, ["recipe", "line", "production line"])) {
    return { text: "Recipe aur production lines yahan:", links: [{ label: "Production kholo", href: "/supplier/production" }] };
  }
  return {
    text: "Samjha nahi. Saman ya product ka naam likho (jaise \"trigger\" ya \"rat 100ml\"), ya neeche se chuno.",
  };
}
