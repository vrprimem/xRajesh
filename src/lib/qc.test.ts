import assert from "node:assert/strict";
import { test } from "node:test";
import { judge, kgOf, needsCount, qcSums, redFrom, type QcCarton, type QcCheck } from "./qc.ts";

const W = { pieces: 20, kg: 2, emptyKg: 0.5, variation: 1 };

test("the light, as the database gives it (qc_check.sql has the same cartons)", () => {
  assert.deepEqual([10.5, 10.4, 10.3, 10.8].map((kg) => judge(kg, 100, W).light), ["green", "yellow", "red", "red"]);
  assert.deepEqual([10.5, 10.4, 10.3, 10.8, 0.2].map((kg) => judge(kg, 100, W).byWeight), [100, 99, 98, 103, 0]);
  assert.equal(judge(10.5, 100, W).expectedKg, 10.5);
});

test("a small carton shows one piece short as red; a big one asks for a count first", () => {
  assert.equal(redFrom(24, 1), 1);
  assert.equal(redFrom(148, 1), 2);
  assert.equal(judge(0.5 + 23 * 0.1, 24, W).light, "red");
  assert.equal(judge(0.5 + 147 * 0.1, 148, W).light, "yellow");
});

test("counting is needed for yellow, red and picked cartons", () => {
  assert.equal(needsCount({ light: "green", picked: false }), false);
  assert.ok(needsCount({ light: "green", picked: true }) && needsCount({ light: "yellow", picked: false }) && needsCount({ light: "red", picked: false }));
});

test("the sums of a dispatch", () => {
  const check = (o: Partial<QcCheck>): QcCheck => ({ weightKg: 10.5, expectedKg: 10.5, pieceKg: 0.1, byWeight: 100, light: "green", picked: false, weighed: 1, counted: null, problems: [], note: null, photo: null, verdict: "approved", ...o });
  const c = (no: number, k: QcCheck | null): QcCarton => ({ id: String(no), no, barcode: "", productId: "p", product: "Rat", units: 100, check: k });
  const s = qcSums([c(1, check({})), c(2, check({ counted: 98 })), c(3, check({ counted: 101 })), c(4, check({ verdict: "rejected", counted: 100 })), c(5, check({ verdict: "open", byWeight: 90 })), c(6, null)]);
  assert.deepEqual(s, { loaded: 6, approved: 3, rejected: 1, open: 1, left: 1, leftPieces: 100, short: 2, extra: 1, rejectedPieces: 100, goodPieces: 299 });
});

test("kg as typed", () => {
  assert.equal(kgOf(" 20.52 "), 20.52);
  assert.equal(kgOf("20,5"), 20.5);
  for (const bad of ["", "abc", "1.2345", "-1", "1e3"]) assert.equal(kgOf(bad), null);
});
