import assert from "node:assert/strict";
import { test } from "node:test";
import { PDFArray, PDFDocument, PDFRawStream, decodePDFRawStream, type PDFPage } from "pdf-lib";
import {
  billLines,
  priceWithGst,
  rateFromPrice,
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
  assert.equal(rupeesInWords(111227), "Rupees One Lakh Eleven Thousand Two Hundred Twenty Seven Only");
  assert.equal(rupeesInWords(1036), "Rupees One Thousand Thirty Six Only");
  assert.equal(rupeesInWords(25000000), "Rupees Two Crore Fifty Lakh Only");
  assert.equal(rupeesInWords(0), "Rupees Zero Only");
  assert.equal(rupeesInWords(100), "Rupees One Hundred Only");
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
    challan_no: "1042",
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
  assert.ok(s.includes("CHALLAN NO.") && s.includes("1042 (dispatch 13)"), "the challan number on the bill, with its dispatch");
  for (const want of ["TAX INVOICE", "RAJESH ENTERPRISES", "VRPRIME", "RE/26-27/001", "12 Dec 2026", "Product 3", "CGST @ 9%", "SGST @ 9%", "2,301.00", "Rupees Two Thousand Three Hundred One Only", "AUTHORISED SIGNATORY", "Maharashtra", "PAN AAPFU0939F", "7.67"]) {
    assert.ok(s.some((x) => x.includes(want)), `has ${want}`);
  }
  assert.ok(!s.includes("IGST"), "same state: no IGST");
  assert.ok(!s.some((x) => x.includes("CANCELLED")));
});

test("the PDF: many products run onto more pages; a cancelled bill says so on each", async () => {
  const doc = await PDFDocument.load(await invoicePdf(sample(LINES_PER_PAGE + 2, "cancelled")));
  assert.equal(doc.getPageCount(), 2);
  assert.ok(strings(doc, doc.getPage(1)).includes("Page 2 of 2"));
  assert.ok(!strings(doc, doc.getPage(0)).includes("TOTAL DUE"), "the sums only after the last product");
  for (const p of doc.getPages()) assert.ok(strings(doc, p).includes("CANCELLED"));
  assert.equal(billDay("2026-04-01"), "01 Apr 2026");
});

test("a price with GST to the rate before it, and back", () => {
  assert.equal(rateFromPrice(31.5, 5), 30);
  assert.equal(rateFromPrice(23.7, 5), 22.5714);
  assert.equal(priceWithGst(22.5714, 5), 23.7);
  assert.equal(rateFromPrice(23.7, 18), 20.0847);
  assert.equal(priceWithGst(20.0847, 18), 23.7);
  // The sample bill: 17,165 pieces at 31.50 with 5% GST.
  const s = invoiceSums([{ qty: 17165, rate: rateFromPrice(31.5, 5), gst_pct: 5 }], false);
  assert.deepEqual(s, { taxable: 514950, cgst: 12873.75, sgst: 12873.75, igst: 0, round_off: 0.5, total: 540698 });
});

test("bill names: products under one title add up into one line; a different rate keeps its own line", () => {
  const groups = [{ id: "g1", title: "Neem Oil Pest Repellent Spray (250Ml)", hsn: "15159020", gst_pct: 5, products: ["a", "b", "c"] }];
  const bill = {
    a: { bill_title: "", hsn: "", gst_pct: null, group_id: "g1" },
    b: { bill_title: "", hsn: "", gst_pct: null, group_id: "g1" },
    c: { bill_title: "", hsn: "", gst_pct: null, group_id: "g1" },
    d: { bill_title: "Neem Oil Pest Repellent Spray (100Ml)", hsn: "15159020", gst_pct: 5, group_id: null },
  };
  const prices: Record<string, { price: number | null; gst_pct: number | null }> = {
    a: { price: 9, gst_pct: 18 },
    b: { price: 9, gst_pct: 18 },
    c: { price: 10, gst_pct: 18 },
    d: { price: 6, gst_pct: 18 },
    e: { price: 4, gst_pct: 12 },
  };
  const { lines, missing } = billLines(
    [
      { product_id: "a", product: "New Rat Repellent", qty: 820, cartons: 10 },
      { product_id: "d", product: "Rat 100ml", qty: 300, cartons: 2 },
      { product_id: "b", product: "Old Lizard", qty: 164, cartons: 2 },
      { product_id: "c", product: "Ant Repellent", qty: 82, cartons: 1 },
      { product_id: "e", product: "Loose Item", qty: 5, cartons: 1 },
    ],
    bill,
    groups,
    (id) => prices[id],
  );
  assert.deepEqual(
    lines.map((l) => [l.line_no, l.product, l.hsn, l.gst_pct, l.rate, l.qty, l.cartons, l.amount, l.product_id, l.parts?.length]),
    [
      [1, "Neem Oil Pest Repellent Spray (250Ml)", "15159020", 5, 9, 984, 12, 8856, null, 2],
      [2, "Neem Oil Pest Repellent Spray (100Ml)", "15159020", 5, 6, 300, 2, 1800, "d", 1],
      [3, "Neem Oil Pest Repellent Spray (250Ml)", "15159020", 5, 10, 82, 1, 820, "c", 1],
      [4, "Loose Item", "", 12, 4, 5, 1, 20, "e", 1],
    ],
  );
  assert.deepEqual(missing, { price: [], hsn: ["Loose Item"], gst: [] }, "no HSN anywhere stops the bill; GST falls back to the price list");
  assert.equal(lines[0].tax, 442.8);
});
