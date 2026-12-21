// The supplier's own barcode labels as PDFs (see barcode.ts), drawn as vectors so they print sharp:
//   box labels   4x6   one big label per 4 x 6 inch page (Rajesh's thermal printer, the user 2026-12-21)
//                a4    16 per A4 sheet, lined up with ready-cut 16-up sticker sheets (99.1 x 33.9 mm, as dispatch labels)
//   piece labels 4x6   8 per 4 x 6 inch page, 2 across x 4 down
//                a4    48 per A4 sheet, 4 across x 12 down
// Piece labels are cut apart by hand (the user: "make it easy for him otherwise mistakes will happen"): a clear gap
// between labels and a thin dashed cut line in the middle of every gap, so the cut never touches a barcode.
// Plain TypeScript with relative imports, so `node --test` can run it.

import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import QRCode from "qrcode";
import { qtyText, type BoxFormat, type PieceFormat } from "./barcode.ts";
import { A4_H, A4_W, PER_SHEET, SHEET, barRuns, pdfText, sheetSlot } from "./label-pdf.ts";

const MM = 72 / 25.4;
const BLACK = rgb(0, 0, 0);
const CUT = rgb(0.55, 0.55, 0.55);
export const SIX_W = 101.6 * MM;
export const SIX_H = 152.4 * MM;

export type BoxLabel = { serial: string; name: string; simple: string | null; qty: number; unit: string; printedOn: string };
export type PieceLabel = { code: string; name: string };

function fit(text: string, font: PDFFont, size: number, width: number): string {
  let t = pdfText(text);
  if (font.widthOfTextAtSize(t, size) <= width) return t;
  while (t && font.widthOfTextAtSize(`${t}...`, size) > width) t = t.slice(0, -1);
  return `${t}...`;
}

function wrap(text: string, font: PDFFont, size: number, width: number, max: number): string[] {
  const words = pdfText(text).split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (font.widthOfTextAtSize(next, size) <= width) line = next;
    else {
      if (line) lines.push(line);
      line = w;
    }
  }
  if (line) lines.push(line);
  if (lines.length <= max) return lines;
  const kept = lines.slice(0, max);
  kept[max - 1] = fit(`${kept[max - 1]} ${lines.slice(max).join(" ")}`, font, size, width);
  return kept;
}

function bars(page: PDFPage, code: string, x: number, y: number, w: number, h: number) {
  const { bars, modules } = barRuns(code);
  const unit = w / modules;
  for (const [bx, bw] of bars) page.drawRectangle({ x: x + bx * unit, y, width: bw * unit, height: h, color: BLACK });
}

function qr(page: PDFPage, code: string, x: number, y: number, side: number) {
  const q = QRCode.create(code, { errorCorrectionLevel: "M" });
  const n = q.modules.size;
  const cell = side / (n + 2);
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (q.modules.get(r, c)) page.drawRectangle({ x: x + (c + 1) * cell, y: y + side - (r + 2) * cell, width: cell, height: cell, color: BLACK });
    }
  }
}

function centered(page: PDFPage, text: string, font: PDFFont, size: number, x: number, w: number, y: number) {
  const t = fit(text, font, size, w);
  page.drawText(t, { x: x + (w - font.widthOfTextAtSize(t, size)) / 2, y, size, font, color: BLACK });
}

// ---- Box labels ------------------------------------------------------------------------------------------------------

/** One box label on a 4 x 6 inch page: who, the supply in big type, what the box holds, QR, then the barcode. */
function drawBoxSix(page: PDFPage, l: BoxLabel, supplier: string, regular: PDFFont, bold: PDFFont) {
  const pad = 5 * MM;
  const inner = SIX_W - 2 * pad;
  let top = SIX_H - pad;

  top -= 10;
  page.drawText(fit(supplier, bold, 10, inner * 0.6), { x: pad, y: top, size: 10, font: bold, color: BLACK });
  const day = pdfText(l.printedOn);
  page.drawText(day, { x: SIX_W - pad - regular.widthOfTextAtSize(day, 10), y: top, size: 10, font: regular, color: BLACK });
  top -= 2 * MM;
  page.drawLine({ start: { x: pad, y: top }, end: { x: SIX_W - pad, y: top }, thickness: 1.2, color: BLACK });
  top -= 4 * MM;

  for (const line of wrap(l.name, bold, 20, inner, 3)) {
    top -= 20;
    centered(page, line, bold, 20, pad, inner, top);
    top -= 3;
  }
  if (l.simple && l.simple !== l.name) {
    top -= 13;
    centered(page, l.simple, regular, 13, pad, inner, top);
  }
  top -= 4 * MM + 40;
  centered(page, qtyText(l.qty, l.unit).toUpperCase(), bold, 40, pad, inner, top);

  // Barcode along the bottom, with its digits; the QR code above it, in the middle.
  const digits = 14;
  const barH = 26 * MM;
  const barY = pad + digits + 2 * MM;
  bars(page, l.serial, pad, barY, inner, barH);
  centered(page, l.serial.replace(/(\d{1})(\d{2})(\d{5})(\d{8})/, "$1 $2 $3 $4"), bold, digits, pad, inner, pad);
  const side = Math.min(52 * MM, top - 4 * MM - (barY + barH + 4 * MM));
  if (side > 15 * MM) qr(page, l.serial, (SIX_W - side) / 2, barY + barH + 4 * MM, side);
}

/** A small box label on a 16-up A4 sticker: supply, what it holds, barcode, QR at the right. */
function drawBoxSmall(page: PDFPage, ox: number, oy: number, l: BoxLabel, supplier: string, regular: PDFFont, bold: PDFFont) {
  const pad = 2 * MM;
  const x0 = ox + pad;
  const right = ox + SHEET.w - pad;
  const qrSide = SHEET.h - 2 * pad;
  const areaW = right - x0 - qrSide - 2 * MM;
  let top = oy + SHEET.h - pad;
  top -= 9;
  page.drawText(fit(l.name, bold, 9, areaW), { x: x0, y: top, size: 9, font: bold, color: BLACK });
  top -= 12;
  page.drawText(fit(qtyText(l.qty, l.unit).toUpperCase(), bold, 11, areaW), { x: x0, y: top, size: 11, font: bold, color: BLACK });
  top -= 8;
  page.drawText(fit(`${supplier} - ${l.printedOn}`, regular, 6, areaW), { x: x0, y: top, size: 6, font: regular, color: BLACK });
  const digits = 6.5;
  const barY = oy + pad + digits + 1.2;
  bars(page, l.serial, x0, barY, areaW, top - 1.5 * MM - barY);
  page.drawText(l.serial, { x: x0 + (areaW - bold.widthOfTextAtSize(l.serial, digits)) / 2, y: oy + pad, size: digits, font: bold, color: BLACK });
  qr(page, l.serial, right - qrSide, oy + pad, qrSide);
}

export async function boxLabelsPdf(labels: BoxLabel[], supplier: string, format: BoxFormat): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(pdfText(`${supplier} box labels`));
  doc.setCreator("VRPRIME Supplier Portal");
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  if (format === "a4") {
    let page: PDFPage | null = null;
    labels.forEach((l, i) => {
      if (i % PER_SHEET === 0) page = doc.addPage([A4_W, A4_H]);
      const { x, y } = sheetSlot(i % PER_SHEET);
      drawBoxSmall(page as unknown as PDFPage, x, y, l, supplier, regular, bold);
    });
  } else {
    for (const l of labels) drawBoxSix(doc.addPage([SIX_W, SIX_H]), l, supplier, regular, bold);
  }
  return doc.save();
}

// ---- Piece labels: cut by hand ---------------------------------------------------------------------------------------

/** Where piece labels sit on a page: equal cells with a gap between them; the cut lines run down the middle of each gap. */
export function pieceGrid(format: PieceFormat) {
  const g =
    format === "4x6"
      ? { pageW: SIX_W, pageH: SIX_H, cols: 2, rows: 4, margin: 4 * MM, gap: 7 * MM }
      : { pageW: A4_W, pageH: A4_H, cols: 4, rows: 12, margin: 7 * MM, gap: 5 * MM };
  const w = (g.pageW - 2 * g.margin - (g.cols - 1) * g.gap) / g.cols;
  const h = (g.pageH - 2 * g.margin - (g.rows - 1) * g.gap) / g.rows;
  const cell = (i: number) => {
    const col = i % g.cols;
    const row = Math.floor(i / g.cols);
    return { x: g.margin + col * (w + g.gap), y: g.pageH - g.margin - (row + 1) * h - row * g.gap, w, h };
  };
  return { ...g, w, h, per: g.cols * g.rows, cell };
}

function cutLines(page: PDFPage, grid: ReturnType<typeof pieceGrid>) {
  const dash = { thickness: 0.5, color: CUT, dashArray: [3, 3] };
  for (let c = 1; c < grid.cols; c++) {
    const x = grid.margin + c * grid.w + (c - 0.5) * grid.gap;
    page.drawLine({ start: { x, y: 2 * MM }, end: { x, y: grid.pageH - 2 * MM }, ...dash });
  }
  for (let r = 1; r < grid.rows; r++) {
    const y = grid.pageH - grid.margin - r * grid.h - (r - 0.5) * grid.gap;
    page.drawLine({ start: { x: 2 * MM, y }, end: { x: grid.pageW - 2 * MM, y }, ...dash });
  }
}

function drawPiece(page: PDFPage, c: { x: number; y: number; w: number; h: number }, l: PieceLabel, regular: PDFFont, bold: PDFFont) {
  // A QR code at the right too, for phones that read only QR codes (iPhones); the barcode for scanners and Android.
  const side = Math.min(c.h, c.w * 0.36);
  const withQr = side >= 14 * MM;
  const w = withQr ? c.w - side - 1.5 * MM : c.w;
  const nameSize = Math.min(11, Math.max(6.5, c.h / MM / 3.4));
  const digitSize = nameSize;
  centered(page, l.name, bold, nameSize, c.x, w, c.y + c.h - nameSize);
  const barY = c.y + digitSize + 1.5;
  bars(page, l.code, c.x, barY, w, c.h - nameSize - digitSize - 4);
  centered(page, l.code, regular, digitSize, c.x, w, c.y);
  if (withQr) qr(page, l.code, c.x + c.w - side, c.y + (c.h - side) / 2, side);
}

export async function pieceLabelsPdf(label: PieceLabel, count: number, format: PieceFormat): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(pdfText(`${label.name} piece barcodes`));
  doc.setCreator("VRPRIME Supplier Portal");
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const grid = pieceGrid(format);
  let page: PDFPage | null = null;
  for (let i = 0; i < count; i++) {
    if (i % grid.per === 0) {
      page = doc.addPage([grid.pageW, grid.pageH]);
      cutLines(page, grid);
    }
    drawPiece(page as unknown as PDFPage, grid.cell(i % grid.per), label, regular, bold);
  }
  return doc.save();
}
