import assert from "node:assert/strict";
import { test } from "node:test";
import { PDFDocument } from "pdf-lib";
import { cleanCode, isBoxSerial, isPieceCode, istDay, qtyText, serialList } from "./barcode.ts";
import { SIX_H, SIX_W, boxLabelsPdf, pieceGrid, pieceLabelsPdf } from "./barcode-pdf.ts";

const MM = 72 / 25.4;

test("codes: box serials, piece codes, VRPRIME's are neither", () => {
  assert.ok(isBoxSerial("2010000112345678"));
  assert.ok(!isBoxSerial("1010001081005768"), "a VRPRIME label is not ours");
  assert.ok(isPieceCode("91234567"));
  assert.equal(cleanCode(" 2010 0001 1234 5678\n"), "2010000112345678");
  assert.deepEqual(serialList("2010000112345678, x,2010000112345678,1010001081005768"), ["2010000112345678"], "only ours, once");
  assert.equal(qtyText(1500, "pcs"), "1,500 pcs");
  assert.equal(qtyText(12.5, "kg"), "12.5 kg");
  assert.equal(istDay("2026-12-20T19:00:00Z"), "2026-12-21", "after 18:30 UTC it is the next day in India");
});

test("piece labels are cut by hand: a clear gap between all of them, and they stay on the page", () => {
  for (const format of ["4x6", "a4"] as const) {
    const g = pieceGrid(format);
    assert.equal(g.per, format === "4x6" ? 8 : 48);
    assert.ok(g.gap >= 5 * MM, `${format}: at least 5 mm between labels`);
    const cells = Array.from({ length: g.per }, (_, i) => g.cell(i));
    for (const c of cells) {
      assert.ok(c.x >= 3 * MM && c.y >= 3 * MM && c.x + c.w <= g.pageW - 3 * MM + 0.01 && c.y + c.h <= g.pageH - 3 * MM + 0.01, `${format}: on the page`);
    }
    for (let a = 0; a < cells.length; a++) {
      for (let b = a + 1; b < cells.length; b++) {
        const A = cells[a];
        const B = cells[b];
        const dx = Math.max(B.x - (A.x + A.w), A.x - (B.x + B.w));
        const dy = Math.max(B.y - (A.y + A.h), A.y - (B.y + B.h));
        assert.ok(Math.max(dx, dy) >= g.gap - 0.01, `${format}: labels ${a} and ${b} keep the gap`);
      }
    }
  }
});

test("label PDFs: pages of the right size and count", async () => {
  const pieces = await PDFDocument.load(await pieceLabelsPdf({ code: "91234567", name: "Bottle 250ml" }, 16, "4x6"));
  assert.equal(pieces.getPageCount(), 2);
  const odd = await PDFDocument.load(await pieceLabelsPdf({ code: "91234567", name: "Bottle 250ml" }, 37, "4x6"));
  assert.equal(odd.getPageCount(), 5, "37 piece labels: 4 full pages and 5 on the last");
  assert.deepEqual(pieces.getPage(0).getSize(), { width: SIX_W, height: SIX_H });
  const box = { serial: "2010000112345678", name: "Trigger Spray Head White", simple: "Trigger", qty: 300, unit: "pcs", printedOn: "21 Dec" };
  const six = await PDFDocument.load(await boxLabelsPdf([box, { ...box, serial: "2010000112345679" }], "Rajesh Industries", "4x6"));
  assert.equal(six.getPageCount(), 2, "one 4x6 label a page");
  const a4 = await PDFDocument.load(await boxLabelsPdf(Array.from({ length: 17 }, () => box), "Rajesh Industries", "a4"));
  assert.equal(a4.getPageCount(), 2, "16 a sheet");
});
