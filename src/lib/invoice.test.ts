import assert from "node:assert/strict";
import { test } from "node:test";
import { PDFArray, PDFDocument, PDFRawStream, decodePDFRawStream, type PDFPage } from "pdf-lib";
import {
  EMPTY_DETAILS,
  detailsMissing,
  gstinCheck,
  gstinState,
  gstinStatus,
  hsnSummary,
  inr,
  invoiceSums,
  priceLine,
  readBillDetails,
  readInvoices,
  readyToBill,
  rupeesInWords,
  type Invoice,
} from "./invoice.ts";
import { LINES_PER_PAGE, billDay, invoicePdf } from "./invoice-pdf.ts";

test("the sums match the database: 20 x 40 at 18% and 7 x 12.50 at 5%", () => {
  const lines = [
    { qty: 20, rate: 40, gst_pct: 18 },
    { qty: 7, rate: 12.5, gst_pct: 5 },
  ];
  assert.deepEqual(invoiceSums(lines, false), { taxable: 887.5, cgst: 74.19, sgst: 74.19, igst: 0, round_off: 0.12, total: 1036 });
  assert.deepEqual(invoiceSums(lines, true), { taxable: 887.5, cgst: 0, sgst: 0, igst: 148.38, round_off: 0.12, total: 1036 });
  assert.deepEqual(priceLine(lines[1]), { qty: 7, rate: 12.5, gst_pct: 5, amount: 87.5, tax: 4.38 }, "half a paisa goes up");
  assert.deepEqual(invoiceSums([], false).total, 0);
});

test("a dispatch-sized bill adds up without float drift", () => {
  const s = invoiceSums(
    [
      { qty: 8364, rate: 6.5, gst_pct: 18 },
      { qty: 1680, rate: 11, gst_pct: 18 },
      { qty: 1476, rate: 9, gst_pct: 18 },
      { qty: 592, rate: 7.5, gst_pct: 18 },
      { qty: 410, rate: 9, gst_pct: 18 },
    ],
    false,
  );
  assert.deepEqual(s, { taxable: 94260, cgst: 8483.4, sgst: 8483.4, igst: 0, round_off: 0.2, total: 111227 });
});

test("GST by HSN and rate", () => {
  const lines = [
    { hsn: "3808", gst_pct: 18, amount: 100, tax: 18 },
    { hsn: "3808", gst_pct: 18, amount: 50.5, tax: 9.09 },
    { hsn: "3808", gst_pct: 5, amount: 10, tax: 0.5 },
  ];
  assert.deepEqual(hsnSummary(lines), [
    { hsn: "3808", gst_pct: 18, taxable: 150.5, tax: 27.09 },
    { hsn: "3808", gst_pct: 5, taxable: 10, tax: 0.5 },
  ]);
});

test("GSTINs: shape, check letter, state", () => {
  assert.equal(gstinStatus(""), "empty");
  assert.equal(gstinStatus("27ABCDE1234F1Z"), "bad");
  assert.equal(gstinStatus("27aapfu0939f1zv"), "ok", "a real GSTIN, typed small");
  assert.equal(gstinStatus("27AAPFU0939F1ZX"), "check", "a slip in the last letter");
  const first = "29AAACV1234A1Z";
  assert.equal(gstinStatus(first + gstinCheck(first)), "ok");
  assert.equal(gstinState("27AAPFU0939F1ZV"), "27 Maharashtra");
  assert.equal(gstinState(""), "");
});

test("what is missing before a bill", () => {
  assert.deepEqual(detailsMissing(EMPTY_DETAILS), ["your business name", "your GSTIN", "the buyer's name", "the buyer's GSTIN"]);
  assert.deepEqual(detailsMissing({ ...EMPTY_DETAILS, seller_name: "R", seller_gstin: "x", buyer_name: "V", buyer_gstin: "y" }), []);
});

test("amounts in words, the Indian way", () => {
  assert.equal(rupeesInWords(111227), "One Lakh Eleven Thousand Two Hundred Twenty Seven Rupees Only");
  assert.equal(rupeesInWords(1036), "One Thousand Thirty Six Rupees Only");
  assert.equal(rupeesInWords(25000000), "Two Crore Fifty Lakh Rupees Only");
  assert.equal(rupeesInWords(0), "Zero Rupees Only");
  assert.equal(rupeesInWords(100), "One Hundred Rupees Only");
  assert.equal(inr(111227), "1,11,227.00");
});

test("reading the database's rows", () => {
  assert.deepEqual(readBillDetails(null), EMPTY_DETAILS);
  assert.equal(readBillDetails({ seller_name: "R", prefix: "" }).prefix, "INV");
  const inv = readInvoices(
    [
      { id: "a", dispatch_id: "d1", dispatch_number: 13, invoice_no: "RE/26-27/001", invoice_day: "2026-12-12", sent_day: "2026-12-10", parties: { seller_name: "R" }, interstate: false, taxable: "887.50", cgst: "74.19", sgst: "74.19", igst: "0", round_off: "0.12", total: "1036", status: "cancelled", cancel_reason: "x", created_at: "2026-12-12T05:00:00Z" },
      { id: "b", dispatch_id: "d1", dispatch_number: 13, invoice_no: "RE/26-27/002", invoice_day: "2026-12-12", sent_day: "2026-12-10", parties: {}, interstate: true, taxable: 1, cgst: 0, sgst: 0, igst: 0, round_off: 0, total: 1, status: "issued", cancel_reason: null, created_at: "2026-12-12T06:00:00Z" },
    ],
    [
      { invoice_id: "a", line_no: 2, product: "Two", hsn: "3808", cartons: 1, qty: 7, rate: "12.5000", gst_pct: "5.00", amount: "87.50", tax: "4.38" },
      { invoice_id: "a", line_no: 1, product: "One", hsn: "3808", cartons: 2, qty: 20, rate: "40", gst_pct: "18", amount: "800", tax: "144" },
    ],
  );
  assert.deepEqual(inv.map((i) => i.invoice_no), ["RE/26-27/002", "RE/26-27/001"], "newest first");
  assert.equal(inv[1].taxable, 887.5);
  assert.deepEqual(inv[1].lines.map((l) => l.product), ["One", "Two"]);
  assert.equal(inv[1].status, "cancelled");
  assert.deepEqual(readInvoices(null, null), []);
});

test("dispatches ready to bill: left, and no live bill", () => {
  const ds = [
    { id: "1", number: 1, status: "closed" },
    { id: "2", number: 2, status: "received" },
    { id: "3", number: 3, status: "loading" },
    { id: "4", number: 4, status: "closed" },
    { id: "5", number: 5, status: "cancelled" },
  ];
  const ready = readyToBill(ds, [
    { dispatch_id: "1", status: "issued" },
    { dispatch_id: "4", status: "cancelled" },
  ]);
  assert.deepEqual(ready.map((d) => d.number), [4, 2]);
});

/** Every string drawn on a page, in order. */
function strings(doc: PDFDocument, page: PDFPage): string[] {
  const contents = page.node.Contents();
  const streams = contents instanceof PDFArray ? contents.asArray().map((r) => doc.context.lookup(r)) : [contents];
  let raw = "";
  for (const s of streams) raw += Buffer.from(s instanceof PDFRawStream ? decodePDFRawStream(s).decode() : (s as unknown as { getContents(): Uint8Array }).getContents()).toString("latin1");
  return [...raw.matchAll(/<([0-9A-Fa-f]*)>\s*Tj/g)].map((m) => Buffer.from(m[1], "hex").toString("latin1"));
}

const sample = (n: number, status: Invoice["status"] = "issued"): Invoice => {
  const lines = Array.from({ length: n }, (_, i) => ({ line_no: i + 1, product_id: null, product: `Product ${i + 1}`, hsn: "3808", cartons: 2, qty: 100, rate: 6.5, gst_pct: 18 })).map(priceLine);
  return {
    id: "x",
    dispatch_id: null,
    dispatch_number: 13,
    invoice_no: "RE/26-27/001",
    invoice_day: "2026-12-12",
    sent_day: "2026-12-10",
    parties: { ...EMPTY_DETAILS, seller_name: "Rajesh Enterprises", seller_gstin: "27AAPFU0939F1ZV", buyer_name: "VRPRIME", buyer_gstin: "27AAPFU0939F1ZV", bank_name: "Bank", bank_account: "123", terms: "Pay in 30 days" },
    interstate: false,
    ...invoiceSums(lines, false),
    status,
    cancel_reason: status === "cancelled" ? "wrong rate" : null,
    created_at: "",
    lines,
  };
};

test("the PDF: parties, lines, sums in figures and words, signature", async () => {
  const doc = await PDFDocument.load(await invoicePdf(sample(3)));
  assert.equal(doc.getPageCount(), 1);
  const s = strings(doc, doc.getPage(0));
  for (const want of ["TAX INVOICE", "Rajesh Enterprises", "VRPRIME", "RE/26-27/001", "12 Dec 2026", "Product 3", "CGST", "SGST", "Rs. 2,301.00", "Two Thousand Three Hundred One Rupees Only", "Authorised signatory", "27 Maharashtra"]) {
    assert.ok(s.some((x) => x.includes(want)), `has ${want}`);
  }
  assert.ok(!s.includes("IGST"), "same state: no IGST");
  assert.ok(!s.some((x) => x.includes("CANCELLED")));
});

test("the PDF: many products run onto more pages; a cancelled bill says so on each", async () => {
  const doc = await PDFDocument.load(await invoicePdf(sample(LINES_PER_PAGE + 2, "cancelled")));
  assert.equal(doc.getPageCount(), 2);
  assert.ok(strings(doc, doc.getPage(1)).includes("Page 2 of 2"));
  assert.ok(!strings(doc, doc.getPage(0)).includes("Total"), "the sums only after the last product");
  for (const p of doc.getPages()) assert.ok(strings(doc, p).includes("CANCELLED"));
  assert.equal(billDay("2026-04-01"), "01 Apr 2026");
});
