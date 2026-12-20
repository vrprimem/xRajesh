import assert from "node:assert/strict";
import test from "node:test";
import { billStates, monthName, monthView, monthsWith, readPayments, totals, type Dispatched, type Payment } from "./accounts.ts";
import { EMPTY_DETAILS, type Invoice } from "./invoice.ts";

const bill = (no: string, day: string, total: number, status: Invoice["status"] = "issued"): Invoice => ({
  id: no,
  dispatch_id: null,
  dispatch_number: 1,
  challan_no: no,
  invoice_no: no,
  invoice_day: day,
  sent_day: day,
  parties: { ...EMPTY_DETAILS },
  interstate: false,
  taxable: total / 1.05,
  cgst: total * 0.025,
  sgst: total * 0.025,
  igst: 0,
  round_off: 0,
  total,
  status,
  cancel_reason: null,
  created_at: `${day}T10:00:00Z`,
  lines: [],
});
const pay = (day: string, amount: number): Payment => ({ id: day + amount, paid_on: day, amount, mode: "bank", reference: null, note: null, source: "manual", created_at: day });
const sent = (dispatch: string, day: string, product: string, cartons: number, pieces: number): Dispatched => ({
  dispatch_id: dispatch,
  number: 19,
  challan_no: 1,
  sent_day: day,
  product_id: product,
  product,
  cartons,
  pieces,
});

const bills = [bill("B-01", "2026-12-20", 100000), bill("B-02", "2026-12-28", 50000), bill("B-03", "2027-01-05", 30000), bill("X", "2026-12-21", 999, "cancelled")];
const payments = [pay("2026-12-25", 60000), pay("2027-01-10", 70000)];
const dispatched = [sent("d1", "2026-12-20", "Ant", 10, 820), sent("d1", "2026-12-20", "Rat", 5, 750), sent("d2", "2026-12-28", "Ant", 4, 328), sent("d3", "2027-01-05", "Ant", 1, 82)];

test("a month: bills made, what left and what was paid", () => {
  const m = monthView("2026-12", bills, payments, dispatched);
  assert.equal(m.bills, 2, "a cancelled bill is left out");
  assert.equal(m.billed, 150000);
  assert.equal(m.dispatches, 2);
  assert.equal(m.cartons, 19);
  assert.equal(m.pieces, 1898);
  assert.deepEqual(m.byProduct, [
    { product: "Ant", cartons: 14, pieces: 1148 },
    { product: "Rat", cartons: 5, pieces: 750 },
  ]);
  assert.equal(m.paid, 60000);
  assert.equal(m.payments, 1);
  assert.equal(monthName("2026-12"), "December 2026");
});

test("all time, and payments settle the oldest bills first", () => {
  assert.deepEqual(totals(bills, payments), { billed: 180000, paid: 130000, pending: 50000, advance: 0 });
  assert.deepEqual(totals(bills, [pay("2027-01-10", 200000)]), { billed: 180000, paid: 200000, pending: 0, advance: 20000 });
  const s = billStates(bills, payments).map((b) => [b.invoice.invoice_no, b.paid, b.due, b.state]);
  assert.deepEqual(s, [
    ["B-01", 100000, 0, "paid"],
    ["B-02", 30000, 20000, "part"],
    ["B-03", 0, 30000, "due"],
  ]);
});

test("months with anything in them, newest first", () => {
  assert.deepEqual(monthsWith("2027-02-01", bills, payments, dispatched), ["2027-02", "2027-01", "2026-12"]);
});

test("payments as the database gives them", () => {
  const [p] = readPayments([{ id: "a", paid_on: "2026-12-20", amount: "1500.50", mode: "neft", reference: "UTR1", note: null, source: "bank", created_at: "x" }]);
  assert.equal(p.amount, 1500.5);
  assert.equal(p.mode, "other", "an unknown way of paying is shown as other");
  assert.equal(p.source, "bank");
});
