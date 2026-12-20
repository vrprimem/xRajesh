import assert from "node:assert/strict";
import test from "node:test";
import { dispatchName, seriesCode } from "./series.ts";

test("one name for dispatch, challan and bill", () => {
  assert.equal(seriesCode(1), "B-01");
  assert.equal(seriesCode(9), "B-09");
  assert.equal(seriesCode(10), "B-10");
  assert.equal(seriesCode(100), "B-100");
  assert.equal(dispatchName({ number: 19, challan_no: 1 }), "B-01");
  assert.equal(dispatchName({ number: 18, challan_no: null }), "Dispatch 18");
  assert.equal(dispatchName({ number: 18 }), "Dispatch 18");
});
