// The tax invoice as an A4 PDF: seller and buyer with their GSTINs, the products sent with HSN, pieces, rate and
// amount, GST (CGST + SGST, or IGST), the total in figures and words, GST by HSN, the bank and the signature. Drawn with
// the built-in PDF fonts, so it prints sharp. A cancelled bill says so across every page. Plain TypeScript for
// `node --test`.

import { PDFDocument, StandardFonts, degrees, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { gstinState, hsnSummary, inr, rupeesInWords, type Invoice } from "./invoice.ts";
import { pdfText } from "./label-pdf.ts";

const W = 595.28;
const H = 841.89;
const M = 36;
const INK = rgb(0.1, 0.11, 0.13);
const MUTED = rgb(0.4, 0.42, 0.46);
const RULE = rgb(0.72, 0.74, 0.78);
const FILL = rgb(0.94, 0.95, 0.97);
const RED = rgb(0.75, 0.15, 0.15);

export const LINES_PER_PAGE = 16;

type Fonts = { regular: PDFFont; bold: PDFFont };

/** Column edges of the lines table and how each is aligned. */
const COLS = [M, 60, 262, 312, 356, 412, 470, 506, W - M];
const HEADS: [string, "left" | "right" | "center"][] = [
  ["No.", "center"],
  ["Product", "left"],
  ["HSN", "center"],
  ["Cartons", "right"],
  ["Qty (pcs)", "right"],
  ["Rate", "right"],
  ["GST", "right"],
  ["Amount", "right"],
];

function put(page: PDFPage, s: string, x: number, y: number, size: number, font: PDFFont, color = INK, align: "left" | "right" | "center" = "left") {
  const t = pdfText(s);
  const w = font.widthOfTextAtSize(t, size);
  page.drawText(t, { x: align === "left" ? x : align === "right" ? x - w : x - w / 2, y, size, font, color });
}

function rule(page: PDFPage, x1: number, y1: number, x2: number, y2: number, thickness = 0.6, color = RULE) {
  page.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness, color });
}

/** Cuts text to fit a width, with an ellipsis. */
export function fit(s: string, font: PDFFont, size: number, width: number): string {
  let t = pdfText(s);
  if (font.widthOfTextAtSize(t, size) <= width) return t;
  while (t.length > 1 && font.widthOfTextAtSize(`${t}...`, size) > width) t = t.slice(0, -1);
  return `${t.trimEnd()}...`;
}

/** Splits text into lines that fit a width (at most `max` lines; the last one cut). */
export function wrap(s: string, font: PDFFont, size: number, width: number, max: number): string[] {
  const out: string[] = [];
  for (const para of pdfText(s).split(/\r?\n/)) {
    let line = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) <= width || !line) line = next;
      else {
        out.push(line);
        line = word;
      }
    }
    if (line) out.push(line);
  }
  if (out.length > max) {
    const kept = out.slice(0, max);
    kept[max - 1] = fit(`${kept[max - 1]} ${out.slice(max).join(" ")}`, font, size, width);
    return kept;
  }
  return out;
}

/** "12 Dec 2026" from "2026-12-12". */
export function billDay(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return day;
  return new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }).format(d);
}

const money = (n: number) => inr(n);
const pcs = (n: number) => new Intl.NumberFormat("en-IN").format(n);
const rate = (n: number) => new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(n);

function drawHead(page: PDFPage, f: Fonts, inv: Invoice): number {
  const p = inv.parties;
  put(page, "TAX INVOICE", W / 2, H - M - 14, 16, f.bold, INK, "center");
  put(page, "Original for recipient", W - M, H - M - 14, 8, f.regular, MUTED, "right");
  let y = H - M - 30;
  rule(page, M, y, W - M, y, 1, INK);

  // Seller on the left, the bill's own facts on the right.
  const top = y;
  const mid = 330;
  y -= 16;
  put(page, fit(p.seller_name, f.bold, 12, mid - M - 12), M, y, 12, f.bold);
  for (const l of wrap(p.seller_address, f.regular, 8.5, mid - M - 12, 3)) {
    y -= 11;
    put(page, l, M, y, 8.5, f.regular, MUTED);
  }
  y -= 13;
  put(page, `GSTIN: ${p.seller_gstin}`, M, y, 9, f.bold);
  y -= 11;
  put(page, `State: ${gstinState(p.seller_gstin)}${p.seller_phone ? `   Phone: ${p.seller_phone}` : ""}`, M, y, 8.5, f.regular, MUTED);

  const facts: [string, string][] = [
    ["Invoice no.", inv.invoice_no],
    ["Invoice date", billDay(inv.invoice_day)],
    ...(inv.challan_no ? [["Challan no.", inv.challan_no] as [string, string]] : []),
    ["Dispatch", `No. ${inv.dispatch_number}, sent ${billDay(inv.sent_day)}`],
    ["Place of supply", gstinState(p.buyer_gstin)],
    ["Reverse charge", "No"],
  ];
  let fy = top - 16;
  for (const [k, v] of facts) {
    put(page, k, mid + 10, fy, 8.5, f.regular, MUTED);
    put(page, fit(v, f.bold, 9, W - M - mid - 100), mid + 90, fy, 9, f.bold);
    fy -= 13;
  }
  y = Math.min(y, fy) - 10;
  rule(page, mid, top, mid, y);
  rule(page, M, y, W - M, y);

  // The buyer.
  y -= 14;
  put(page, "Bill to", M, y, 8, f.bold, MUTED);
  y -= 13;
  put(page, fit(p.buyer_name, f.bold, 11, W - 2 * M), M, y, 11, f.bold);
  for (const l of wrap(p.buyer_address, f.regular, 8.5, W - 2 * M, 2)) {
    y -= 11;
    put(page, l, M, y, 8.5, f.regular, MUTED);
  }
  y -= 12;
  put(page, `GSTIN: ${p.buyer_gstin}     State: ${gstinState(p.buyer_gstin)}`, M, y, 9, f.bold);
  y -= 10;
  rule(page, M, y, W - M, y, 1, INK);
  return y;
}

function drawTable(page: PDFPage, f: Fonts, lines: Invoice["lines"], top: number): number {
  const headH = 18;
  page.drawRectangle({ x: M, y: top - headH, width: W - 2 * M, height: headH, color: FILL });
  HEADS.forEach(([h, align], i) => {
    const x = align === "left" ? COLS[i] + 4 : align === "right" ? COLS[i + 1] - 4 : (COLS[i] + COLS[i + 1]) / 2;
    put(page, h, x, top - 12.5, 8, f.bold, INK, align);
  });
  let y = top - headH;
  const rowH = 17;
  for (const l of lines) {
    const base = y - 12;
    const cells = [String(l.line_no), fit(l.product, f.regular, 8.5, COLS[2] - COLS[1] - 8), l.hsn, pcs(l.cartons), pcs(l.qty), rate(l.rate), `${l.gst_pct}%`, money(l.amount)];
    cells.forEach((c, i) => {
      const [, align] = HEADS[i];
      const x = align === "left" ? COLS[i] + 4 : align === "right" ? COLS[i + 1] - 4 : (COLS[i] + COLS[i + 1]) / 2;
      put(page, c, x, base, 8.5, i === 7 ? f.bold : f.regular, INK, align);
    });
    y -= rowH;
    rule(page, M, y, W - M, y, 0.4);
  }
  rule(page, M, top, W - M, top, 0.8, INK);
  rule(page, M, y, W - M, y, 0.8, INK);
  return y;
}

function drawTotals(page: PDFPage, f: Fonts, inv: Invoice, top: number): number {
  const pieces = inv.lines.reduce((n, l) => n + l.qty, 0);
  const cartons = inv.lines.reduce((n, l) => n + l.cartons, 0);
  let y = top - 14;
  put(page, `${pcs(cartons)} cartons, ${pcs(pieces)} pieces`, M, y, 8.5, f.regular, MUTED);

  const sums: [string, string][] = [["Taxable value", money(inv.taxable)]];
  if (inv.interstate) sums.push(["IGST", money(inv.igst)]);
  else sums.push(["CGST", money(inv.cgst)], ["SGST", money(inv.sgst)]);
  if (inv.round_off) sums.push(["Round off", `${inv.round_off > 0 ? "+" : ""}${money(inv.round_off)}`]);
  const lx = 380;
  for (const [k, v] of sums) {
    put(page, k, lx, y, 9, f.regular, MUTED);
    put(page, v, W - M - 4, y, 9, f.regular, INK, "right");
    y -= 13;
  }
  y -= 2;
  page.drawRectangle({ x: lx - 6, y: y - 6, width: W - M - lx + 6, height: 20, color: FILL });
  put(page, "Total", lx, y, 11, f.bold);
  put(page, `Rs. ${money(inv.total)}`, W - M - 4, y, 11, f.bold, INK, "right");
  y -= 22;
  put(page, "Amount in words", M, y, 8, f.bold, MUTED);
  for (const l of wrap(rupeesInWords(inv.total), f.bold, 9, W - 2 * M, 2)) {
    y -= 11;
    put(page, l, M, y, 9, f.bold);
  }

  // GST by HSN and rate.
  y -= 18;
  const sx = [M, 130, 210, 300, 400, W - M];
  const heads = inv.interstate ? ["HSN", "Taxable value", "IGST rate", "IGST", "Total tax"] : ["HSN", "Taxable value", "CGST + SGST", "Each", "Total tax"];
  page.drawRectangle({ x: M, y: y - 4, width: W - 2 * M, height: 14, color: FILL });
  heads.forEach((h, i) => put(page, h, i === 0 ? sx[0] + 4 : sx[i + 1] - 4, y, 7.5, f.bold, INK, i === 0 ? "left" : "right"));
  for (const s of hsnSummary(inv.lines)) {
    y -= 12;
    const cells = [s.hsn, money(s.taxable), inv.interstate ? `${s.gst_pct}%` : `${s.gst_pct / 2}% + ${s.gst_pct / 2}%`, money(inv.interstate ? s.tax : s.tax / 2), money(s.tax)];
    cells.forEach((c, i) => put(page, c, i === 0 ? sx[0] + 4 : sx[i + 1] - 4, y, 8, f.regular, INK, i === 0 ? "left" : "right"));
  }
  y -= 6;
  rule(page, M, y, W - M, y, 0.4);
  return y;
}

function drawFoot(page: PDFPage, f: Fonts, inv: Invoice, top: number) {
  const p = inv.parties;
  let y = top - 16;
  const half = W / 2;
  if (p.bank_name || p.bank_account || p.bank_ifsc) {
    put(page, "Bank details", M, y, 8, f.bold, MUTED);
    const rows: [string, string][] = [["Bank", p.bank_name], ["A/c no.", p.bank_account], ["IFSC", p.bank_ifsc]];
    for (const [k, v] of rows.filter(([, v]) => v)) {
      y -= 12;
      put(page, k, M, y, 8.5, f.regular, MUTED);
      put(page, fit(v, f.bold, 8.5, half - M - 60), M + 50, y, 8.5, f.bold);
    }
    y -= 8;
  }
  if (p.terms) {
    y -= 8;
    put(page, "Terms", M, y, 8, f.bold, MUTED);
    for (const l of wrap(p.terms, f.regular, 8, half - M - 10, 4)) {
      y -= 10;
      put(page, l, M, y, 8, f.regular, MUTED);
    }
  }
  // Signature box on the right.
  const sy = top - 16;
  put(page, fit(`For ${p.seller_name}`, f.bold, 9, W - M - half - 10), W - M, sy, 9, f.bold, INK, "right");
  rule(page, W - M - 160, sy - 50, W - M, sy - 50, 0.6, INK);
  put(page, "Authorised signatory", W - M, sy - 62, 8, f.regular, MUTED, "right");
}

function drawCancelled(page: PDFPage, f: Fonts, reason: string | null) {
  page.drawText("CANCELLED", { x: 120, y: 300, size: 80, font: f.bold, color: RED, opacity: 0.18, rotate: degrees(35) });
  put(page, fit(`Cancelled: ${reason ?? ""}`, f.bold, 9, W - 2 * M), M, M - 14, 9, f.bold, RED);
}

/** The bill, 16 products a page; the sums, bank and signature after the last of them. */
export async function invoicePdf(inv: Invoice): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(pdfText(`Tax invoice ${inv.invoice_no}`));
  doc.setCreator("VRPRIME Supplier Portal");
  const f = { regular: await doc.embedFont(StandardFonts.Helvetica), bold: await doc.embedFont(StandardFonts.HelveticaBold) };
  const pages = Math.max(1, Math.ceil(inv.lines.length / LINES_PER_PAGE));
  for (let n = 0; n < pages; n++) {
    const page = doc.addPage([W, H]);
    const head = drawHead(page, f, inv);
    const end = drawTable(page, f, inv.lines.slice(n * LINES_PER_PAGE, (n + 1) * LINES_PER_PAGE), head - 8);
    if (n === pages - 1) drawFoot(page, f, inv, drawTotals(page, f, inv, end));
    if (pages > 1) put(page, `Page ${n + 1} of ${pages}`, W - M, M - 14, 8, f.regular, MUTED, "right");
    put(page, "This is a computer-made invoice.", M, M - 2, 7.5, f.regular, MUTED);
    if (inv.status === "cancelled") drawCancelled(page, f, inv.cancel_reason);
  }
  return doc.save();
}
