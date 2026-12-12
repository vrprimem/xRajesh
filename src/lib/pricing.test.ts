import assert from "node:assert/strict";
import { test } from "node:test";
import { margin, pieceCost, readPriceRows, rupees, type PriceRow } from "./pricing.ts";

const item = (id: string, name: string, price: number | null): PriceRow => ({ kind: "item", id, name, unit: "pcs", active: true, price, gst_pct: 18, from_day: null, prev_price: null, prev_from: null });
const items = [item("b", "Bottle", 2.5), item("t", "Trigger", 4), item("c", "Premix", 300), item("k", "Carton", 24), item("x", "Label", null)];

test("a piece's cost by its recipe, carton lines shared over the carton", () => {
  const recipes = [
    { product_id: "p", item_id: "b", qty: 1, per: "unit" as const },
    { product_id: "p", item_id: "t", qty: 1, per: "unit" as const },
    { product_id: "p", item_id: "c", qty: 0.0023, per: "unit" as const },
    { product_id: "p", item_id: "k", qty: 1, per: "carton" as const },
  ];
  // 2.5 + 4 + 0.69 + 24/48 = 7.69
  assert.deepEqual(pieceCost("p", 48, recipes, items), { cost: 7.69, missing: [] });
});

test("supplies with no price are listed and left out; no recipe, no cost", () => {
  const recipes = [
    { product_id: "p", item_id: "b", qty: 1, per: "unit" as const },
    { product_id: "p", item_id: "x", qty: 1, per: "unit" as const },
  ];
  assert.deepEqual(pieceCost("p", 10, recipes, items), { cost: 2.5, missing: ["Label"] });
  assert.deepEqual(pieceCost("q", 10, recipes, items), { cost: null, missing: [] });
});

test("margin and rupees", () => {
  assert.deepEqual(margin(10, 7.69), { amount: 2.31, pct: 23.1 });
  assert.equal(margin(null, 2), null);
  assert.equal(rupees(1234.5), "₹1,234.50");
  assert.equal(rupees(2.4), "₹2.40");
  assert.equal(rupees(28), "₹28");
  assert.equal(rupees(0.0125), "₹0.0125");
});

test("rows from the database", () => {
  const [r] = readPriceRows([{ kind: "product", id: 1, name: "Rat", unit: "pcs", active: true, price: "40.0000", gst_pct: "18.00", from_day: "2026-12-12", prev_price: null, prev_from: null }]);
  assert.equal(r.price, 40);
  assert.equal(r.kind, "product");
});
