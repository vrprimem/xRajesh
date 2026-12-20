// The tax invoice as an A4 PDF, laid out like the seller's own bills (the user, 2026-12-20, BIGICON's BI/26-27/106):
// the seller's name large with its address, GSTIN and PAN; the invoice number; date, due date, place of supply,
// payment terms, total quantity and the challan; bill to and ship to; each line with HSN, quantity, the price with GST,
// the rate before it, GST and the amount; GST by HSN; subtotal, CGST and SGST (or IGST), round off and the total due;
// the amount in words; the bank, notes and the signature. Drawn with the built-in PDF fonts, so it prints sharp; the ₹
// sign, which they lack, is drawn as a shape. A cancelled bill says so across every page. Plain TypeScript for
// `node --test`.

import { LineCapStyle, PDFDocument, StandardFonts, degrees, rgb, setCharacterSpacing, type PDFFont, type PDFPage, type RGB } from "pdf-lib";
import { gstinState, hsnSummary, inr, paisa, rupeesInWords, type Invoice } from "./invoice.ts";
import { pdfText } from "./label-pdf.ts";

const W = 595.28;
const H = 841.89;
const M = 40;
const NAVY = rgb(0.04, 0.09, 0.2);
const INK = rgb(0.1, 0.11, 0.13);
const MUTED = rgb(0.42, 0.44, 0.48);
const RED = rgb(0.75, 0.15, 0.15);

export const LINES_PER_PAGE = 16;
/** Lines that fit above the sums on the last page; more and the sums go on a page of their own. */
const LINES_WITH_SUMS = 7;

type Fonts = { regular: PDFFont; bold: PDFFont };
type Align = "left" | "right" | "center";

const width = (s: string, font: PDFFont, size: number, track = 0) => font.widthOfTextAtSize(pdfText(s), size) + track * Math.max(0, pdfText(s).length - 1);

/** Text at a point; `track` spreads the letters, as the small headings are. */
function put(page: PDFPage, s: string, x: number, y: number, size: number, font: PDFFont, color: RGB = INK, align: Align = "left", track = 0) {
  const t = pdfText(s);
  const w = width(t, font, size, track);
  if (track) page.pushOperators(setCharacterSpacing(track));
  page.drawText(t, { x: align === "left" ? x : align === "right" ? x - w : x - w / 2, y, size, font, color });
  if (track) page.pushOperators(setCharacterSpacing(0));
}

/** A small spaced-out heading: "INVOICE DATE". */
const label = (page: PDFPage, s: string, x: number, y: number, f: Fonts, align: Align = "left") => put(page, s.toUpperCase(), x, y, 6.5, f.regular, MUTED, align, 1.1);

function rule(page: PDFPage, x1: number, y1: number, x2: number, y2: number, thickness = 0.6, color: RGB = MUTED) {
  page.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness, color });
}

/** The width the ₹ sign takes before an amount of this size. */
const signW = (size: number) => 0.62 * size * 0.7 + size * 0.14;

/** The ₹ sign as lines, its left edge at x and its foot on the baseline y: two bars, the bowl and the leg. */
function rupee(page: PDFPage, x: number, y: number, size: number, color: RGB, bold = false) {
  const h = size * 0.7;
  const thickness = (bold ? 0.12 : 0.085) * h;
  // Points in the sign's own box: 0..0.62 across, 0 (top) to 1 (foot) down.
  const at = (u: number, v: number) => ({ x: x + u * h, y: y + (1 - v) * h });
  const seg = (a: [number, number], b: [number, number]) => page.drawLine({ start: at(...a), end: at(...b), thickness, color, lineCap: LineCapStyle.Round });
  seg([0, 0], [0.62, 0]);
  seg([0, 0.25], [0.62, 0.25]);
  // The bowl: a half circle from the top bar round to the middle, then back to the left.
  let prev: [number, number] = [0.24, 0];
  for (let i = 1; i <= 8; i++) {
    const a = -Math.PI / 2 + (Math.PI * i) / 8;
    const next: [number, number] = [0.24 + 0.29 * Math.cos(a), 0.25 + 0.25 * Math.sin(a)];
    seg(prev, next);
    prev = next;
  }
  seg(prev, [0.02, 0.5]);
  seg([0.06, 0.5], [0.52, 1]);
}

/** Text with the ₹ sign before it. */
function money(page: PDFPage, t: string, x: number, y: number, size: number, font: PDFFont, color: RGB = INK, align: Align = "right", bold = false) {
  const w = width(t, font, size) + signW(size);
  const left = align === "left" ? x : align === "right" ? x - w : x - w / 2;
  rupee(page, left, y, size, color, bold);
  put(page, t, left + signW(size), y, size, font, color);
}

/** Cuts text to fit a width, with an ellipsis. */
export function fit(s: string, font: PDFFont, size: number, w: number): string {
  let t = pdfText(s);
  if (font.widthOfTextAtSize(t, size) <= w) return t;
  while (t.length > 1 && font.widthOfTextAtSize(`${t}...`, size) > w) t = t.slice(0, -1);
  return `${t.trimEnd()}...`;
}

/** Splits text into lines that fit a width (at most `max` lines; the last one cut). */
export function wrap(s: string, font: PDFFont, size: number, w: number, max: number): string[] {
  const out: string[] = [];
  for (const para of pdfText(s).split(/\r?\n/)) {
    let line = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) <= w || !line) line = next;
      else {
        out.push(line);
        line = word;
      }
    }
    if (line) out.push(line);
  }
  if (out.length > max) {
    const kept = out.slice(0, max);
    kept[max - 1] = fit(`${kept[max - 1]} ${out.slice(max).join(" ")}`, font, size, w);
    return kept;
  }
  return out;
}

/** "12 Dec 2026" from "2026-12-12". */
export function billDay(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return day;
  return new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }).format(d);
}

/** The days to pay, from terms like "Payment within 30 days"; null when they name none. */
export function payDays(terms: string): number | null {
  const m = /(\d{1,3})\s*days?/i.exec(terms);
  return m ? Number(m[1]) : null;
}

const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const pcs = (n: number) => new Intl.NumberFormat("en-IN").format(n);
const rateText = (n: number) => new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(n);
const stateName = (gstin: string) => gstinState(gstin).replace(/^\d+\s*/, "");
/** The price a piece with GST, as the seller quoted it. */
export const withGst = (rate: number, gst: number) => paisa(rate * (1 + gst / 100));

/** Seller, invoice number, facts and the parties. Returns where the lines start. */
function drawHead(page: PDFPage, f: Fonts, inv: Invoice): number {
  const p = inv.parties;
  const top = H - M;
  // The seller's name as its mark on the left; the seller in full on the right.
  put(page, fit(p.seller_name.toUpperCase(), f.bold, 28, 250), M, top - 34, 28, f.bold, NAVY);
  let ry = top - 12;
  put(page, fit(p.seller_name.toUpperCase(), f.bold, 9.5, 240), W - M, ry, 9.5, f.bold, INK, "right", 1.2);
  for (const l of wrap(p.seller_address, f.regular, 7.5, 240, 3)) {
    ry -= 11;
    put(page, l, W - M, ry, 7.5, f.regular, INK, "right");
  }
  const ids = [p.seller_gstin ? `GSTIN ${p.seller_gstin}` : "", p.seller_gstin.length === 15 ? `PAN ${p.seller_gstin.slice(2, 12)}` : ""].filter(Boolean).join("  ·  ");
  if (ids) {
    ry -= 12;
    put(page, ids, W - M, ry, 7.5, f.regular, INK, "right");
  }
  if (p.seller_phone) {
    ry -= 12;
    put(page, p.seller_phone, W - M, ry, 7.5, f.regular, INK, "right");
  }

  let y = Math.min(top - 70, ry - 18);
  put(page, `TAX INVOICE  ·  INVOICE NO ${inv.invoice_no}`, M, y, 7.5, f.bold, INK, "left", 1.6);
  y -= 12;
  put(page, "ORIGINAL COPY", M, y, 6.5, f.regular, MUTED, "left", 1.1);

  // The facts in a row.
  y -= 30;
  const days = payDays(p.terms);
  const facts: [string, string][] = [
    ["Invoice date", billDay(inv.invoice_day)],
    ...(days !== null ? [["Due date", billDay(addDays(inv.invoice_day, days))] as [string, string]] : []),
    ["Place of supply", stateName(p.buyer_gstin) || "-"],
    ...(days !== null ? [["Payment terms", `Net ${days} days`] as [string, string]] : []),
    ["Total quantity", `${pcs(inv.lines.reduce((n, l) => n + l.qty, 0))} PCS`],
    inv.challan_no ? ["Challan no.", `${inv.challan_no} (dispatch ${inv.dispatch_number})`] : ["Dispatch", `No. ${inv.dispatch_number}`],
  ];
  let x = M;
  for (const [k, v] of facts) {
    const vw = Math.max(width(k.toUpperCase(), f.regular, 6.5, 1.1), width(v, f.regular, 9));
    label(page, k, x, y + 14, f);
    put(page, v, x, y, 9, f.regular);
    x += vw + 16;
  }
  y -= 18;
  rule(page, M, y, W - M, y);

  // Bill to and ship to: the same place.
  y -= 26;
  const col2 = M + 180;
  let low = y;
  for (const cx of [M, col2]) {
    label(page, cx === M ? "Bill to" : "Ship to", cx, y, f);
    let ay = y - 18;
    put(page, fit(p.buyer_name, f.bold, 9, 165), cx, ay, 9, f.bold);
    for (const l of wrap(p.buyer_address, f.regular, 7.5, 165, 4)) {
      ay -= 11;
      put(page, l, cx, ay, 7.5, f.regular);
    }
    if (cx === M && p.buyer_gstin) {
      ay -= 15;
      label(page, "GSTIN", cx, ay, f);
      put(page, p.buyer_gstin, cx + width("GSTIN", f.regular, 6.5, 1.1) + 5, ay, 7.5, f.bold);
    }
    low = Math.min(low, ay);
  }
  return low - 36;
}

/** Column edges of the lines: the description's left, the others' right. */
const C = { sl: M, desc: M + 24, hsn: 300, qty: 356, price: 404, rate: 450, gst: 478, amt: W - M };

function drawLines(page: PDFPage, f: Fonts, lines: Invoice["lines"], top: number): number {
  label(page, "Sl", C.sl, top, f);
  label(page, "Description", C.desc, top, f);
  label(page, "HSN", C.hsn, top, f, "right");
  label(page, "Qty", C.qty, top, f, "right");
  label(page, "Price", C.price, top, f, "right");
  label(page, "Rate", C.rate, top, f, "right");
  label(page, "GST", C.gst, top, f, "right");
  label(page, "Amount", C.amt, top, f, "right");
  let y = top - 26;
  for (const l of lines) {
    put(page, String(l.line_no), C.sl, y, 8, f.regular, MUTED);
    put(page, fit(l.product, f.regular, 9.5, C.hsn - C.desc - 48), C.desc, y, 9.5, f.regular);
    put(page, l.hsn, C.hsn, y, 8.5, f.regular, INK, "right");
    put(page, `${pcs(l.qty)} PCS`, C.qty, y, 8.5, f.regular, INK, "right");
    money(page, inr(withGst(l.rate, l.gst_pct)), C.price, y, 8.5, f.regular);
    money(page, rateText(l.rate), C.rate, y, 8.5, f.regular);
    put(page, `${l.gst_pct}%`, C.gst, y, 8.5, f.regular, INK, "right");
    money(page, inr(l.amount), C.amt, y, 9, f.bold, INK, "right", true);
    y -= 22;
  }
  y += 8;
  rule(page, M, y, W - M, y);
  return y;
}

/** GST by HSN and the amount in words on the left; the sums on the right. Returns where the foot starts. */
function drawSums(page: PDFPage, f: Fonts, inv: Invoice, top: number): number {
  const rates = [...new Set(inv.lines.map((l) => l.gst_pct))];
  const one = rates.length === 1 ? rates[0] : null;

  // Left: GST by HSN.
  let y = top - 24;
  const hx = inv.interstate ? [M, 140, 172, 240, 310] : [M, 140, 170, 224, 278, 336];
  const heads = inv.interstate ? ["HSN/SAC", "Taxable", "Rate", "IGST", "Total tax"] : ["HSN/SAC", "Taxable", "Rate", "CGST", "SGST", "Total tax"];
  heads.forEach((h, i) => label(page, h, hx[i], y, f, i === 0 ? "left" : "right"));
  for (const s of hsnSummary(inv.lines)) {
    y -= 16;
    const half = paisa(s.tax / 2);
    const cells: [string, boolean][] = inv.interstate
      ? [[s.hsn, false], [inr(s.taxable), true], [`${s.gst_pct}%`, false], [inr(s.tax), true], [inr(s.tax), true]]
      : [[s.hsn, false], [inr(s.taxable), true], [`${s.gst_pct}%`, false], [inr(half), true], [inr(paisa(s.tax - half)), true], [inr(s.tax), true]];
    cells.forEach(([t, isMoney], i) => {
      const last = i === cells.length - 1;
      if (isMoney) money(page, t, hx[i], y, 8, last ? f.bold : f.regular, INK, "right", last);
      else put(page, t, hx[i], y, 8, f.regular, INK, i === 0 ? "left" : "right");
    });
  }
  y -= 28;
  label(page, "Amount in words", M, y, f);
  for (const l of wrap(rupeesInWords(inv.total), f.regular, 8.5, 300, 2)) {
    y -= 13;
    put(page, l, M, y, 8.5, f.regular);
  }

  // Right: the sums.
  const lx = 372;
  let sy = top - 26;
  const sums: [string, number][] = [["Subtotal", inv.taxable]];
  if (inv.interstate) sums.push([one !== null ? `IGST @ ${one}%` : "IGST", inv.igst]);
  else sums.push([one !== null ? `CGST @ ${one / 2}%` : "CGST", inv.cgst], [one !== null ? `SGST @ ${one / 2}%` : "SGST", inv.sgst]);
  if (inv.round_off) sums.push(["Round off", inv.round_off]);
  for (const [k, v] of sums) {
    label(page, k, lx, sy, f);
    money(page, `${v < 0 ? "-" : ""}${inr(Math.abs(v))}`, W - M, sy, 9, f.regular);
    sy -= 18;
  }
  sy -= 14;
  put(page, "TOTAL DUE", lx, sy, 7.5, f.bold, INK, "left", 1.3);
  money(page, inr(inv.total), W - M, sy - 2, 17, f.regular);
  return Math.min(y, sy) - 30;
}

function drawFoot(page: PDFPage, f: Fonts, inv: Invoice, top: number) {
  const p = inv.parties;
  let y = top;
  label(page, "Bank & payment", M, y, f);
  if (p.bank_name || p.bank_account || p.bank_ifsc) {
    y -= 16;
    put(page, fit(p.seller_name.toUpperCase(), f.bold, 8, 180), M, y, 8, f.bold);
    for (const [k, v] of [["Bank", p.bank_name], ["A/C no", p.bank_account], ["IFSC", p.bank_ifsc]].filter(([, v]) => v)) {
      y -= 12;
      label(page, k, M, y, f);
      put(page, fit(v, f.regular, 8, 160), M + width(k.toUpperCase(), f.regular, 6.5, 1.1) + 5, y, 8, f.regular);
    }
  } else {
    y -= 14;
    put(page, "-", M, y, 8, f.regular, MUTED);
  }
  const nx = 236;
  label(page, "Notes", nx, top, f);
  let ny = top;
  for (const l of wrap(p.terms || "-", f.regular, 7.5, 170, 5)) {
    ny -= 12;
    put(page, l, nx, ny, 7.5, f.regular);
  }
  put(page, fit(`For ${p.seller_name.toUpperCase()}`, f.bold, 8.5, 150), W - M, top, 8.5, f.bold, INK, "right");
  rule(page, W - M - 130, top - 44, W - M, top - 44, 0.5);
  put(page, "AUTHORISED SIGNATORY", W - M, top - 58, 6.5, f.regular, MUTED, "right", 1.1);
}

function drawCancelled(page: PDFPage, f: Fonts, reason: string | null) {
  page.drawText("CANCELLED", { x: 120, y: 300, size: 80, font: f.bold, color: RED, opacity: 0.18, rotate: degrees(35) });
  put(page, fit(`Cancelled: ${reason ?? ""}`, f.bold, 9, W - 2 * M), M, M - 14, 9, f.bold, RED);
}

/** The bill, 16 lines a page; the sums, bank and signature after the last of them (on a page of their own if need be). */
export async function invoicePdf(inv: Invoice): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(pdfText(`Tax invoice ${inv.invoice_no}`));
  doc.setCreator("VRPRIME Supplier Portal");
  const f = { regular: await doc.embedFont(StandardFonts.Helvetica), bold: await doc.embedFont(StandardFonts.HelveticaBold) };
  const chunks: Invoice["lines"][] = [];
  for (let i = 0; i < inv.lines.length; i += LINES_PER_PAGE) chunks.push(inv.lines.slice(i, i + LINES_PER_PAGE));
  if (!chunks.length) chunks.push([]);
  if (chunks[chunks.length - 1].length > LINES_WITH_SUMS) chunks.push([]);
  for (let n = 0; n < chunks.length; n++) {
    const page = doc.addPage([W, H]);
    const head = drawHead(page, f, inv);
    const end = chunks[n].length || n === 0 ? drawLines(page, f, chunks[n], head) : head;
    if (n === chunks.length - 1) drawFoot(page, f, inv, drawSums(page, f, inv, end));
    if (chunks.length > 1) put(page, `Page ${n + 1} of ${chunks.length}`, W - M, M - 14, 7.5, f.regular, MUTED, "right");
    put(page, "This is a computer-made invoice.", M, M - 2, 7, f.regular, MUTED);
    if (inv.status === "cancelled") drawCancelled(page, f, inv.cancel_reason);
  }
  return doc.save();
}
