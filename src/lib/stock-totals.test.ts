import assert from "node:assert/strict";
import { test } from "node:test";
import { mainUnit, stockTotals } from "./stock-totals.ts";

const units: Record<string, "pcs" | "kg" | "litre" | "metre"> = { bottle: "pcs", cap: "pcs", chem: "litre", tape: "metre", premix: "kg" };
const unitOf = (id: string) => units[id];

test("came in, went out and net per unit; recipe fractions rounded to 2 decimals", () => {
  const t = stockTotals(
    [
      { item_id: "bottle", qty: 5000 },
      { item_id: "bottle", qty: -480 },
      { item_id: "cap", qty: -12.1666667 },
      { item_id: "chem", qty: -240 },
      { item_id: "chem", qty: 1000 },
      { item_id: "gone", qty: -5 },
      { item_id: "tape", qty: 0 },
    ],
    unitOf,
  );
  assert.deepEqual(
    t.map((x) => [x.unit, x.cameIn, x.wentOut, x.net, x.changes]),
    [
      ["pcs", 5000, 492.17, 4507.83, 3],
      ["litre", 1000, 240, 760, 2],
    ],
    "a supply no longer known and a change of 0 are left out",
  );
  assert.equal(t[0].stock, null, "no stock unless asked");
  assert.equal(mainUnit(t), "pcs");
});

test("with the stock list's supplies: stock and count per unit, even with no change", () => {
  const t = stockTotals([{ item_id: "chem", qty: -40 }], unitOf, [
    { id: "bottle", unit: "pcs", on_hand: 4200 },
    { id: "cap", unit: "pcs", on_hand: 640.5 },
    { id: "chem", unit: "litre", on_hand: 95 },
  ]);
  assert.deepEqual(
    t.map((x) => [x.unit, x.supplies, x.stock, x.cameIn, x.wentOut, x.net]),
    [
      ["pcs", 2, 4840.5, 0, 0, 0],
      ["litre", 1, 95, 0, 40, -40],
    ],
  );
  assert.equal(mainUnit(t), "litre", "the unit with the most changes first");
  assert.equal(mainUnit([]), null);
});
