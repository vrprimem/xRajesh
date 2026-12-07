import assert from "node:assert/strict";
import { test } from "node:test";
import { byPressing, comingUp, dayName, daysText, expectedTarget, linePlans, liveTargets, parseForecast, workText, type ForecastProduct } from "./forecast.ts";

const TODAY = "2026-12-07";

const product = (over: Partial<Record<string, unknown>>) => ({
  product_id: "p",
  name: "P",
  line_id: null,
  units_per_carton: 20,
  linked: true,
  stock: 1000,
  transit: 0,
  min_units: 500,
  sold_per_day: "100.0",
  sold_days: 7,
  days_left: "10.0",
  runs_out_on: "2026-12-17",
  below_min_on: "2026-12-12",
  urgency: "planned",
  request: null,
  ...over,
});
const target = (id: string, amount: number, make_by: string | null, status = "open") => ({ id, status, target: amount, make_by, raised_at: "2026-12-07T04:00:00Z", responded_at: null });

const ANSWER = {
  today: TODAY,
  synced_at: "2026-12-07T05:00:00Z",
  lines: [
    { id: "l2", name: "Scratch removers", daily_units: 4000, position: 2 },
    { id: "l1", name: "Rat Balls", daily_units: 5000, position: 1 },
  ],
  products: [
    product({ product_id: "rb", name: "Rat Balls", line_id: "l1", stock: 200, days_left: "2.0", runs_out_on: "2026-12-09", below_min_on: null, urgency: "urgent", request: target("t1", 10000, "2026-12-09") }),
    product({ product_id: "rb2", name: "Rat Balls Big", line_id: "l1", stock: 300, days_left: "6.0", runs_out_on: "2026-12-13", below_min_on: null, urgency: "soon", request: target("t2", 12000, "2026-12-13", "accepted") }),
    product({ product_id: "sc", name: "Scratch 150", line_id: "l2", days_left: null, sold_per_day: null, sold_days: 1, runs_out_on: null, below_min_on: null, urgency: "unknown", request: target("t3", 10000, null) }),
    product({ product_id: "old", name: "Sent already", line_id: "l2", request: target("t4", 10000, "2026-12-08", "dispatched") }),
    product({ product_id: "nl", name: "No line yet", line_id: null, urgency: "soon", runs_out_on: "2026-12-12", request: target("t5", 10000, "2026-12-12") }),
    product({ product_id: "ok", name: "Fine for now", line_id: "l2", below_min_on: "2026-12-12" }),
    product({ product_id: "far", name: "Far off", line_id: "l2", below_min_on: "2026-12-30" }),
  ],
};

test("the database's answer is read, and anything missing is empty", () => {
  const f = parseForecast(ANSWER, TODAY);
  assert.equal(f.products.length, 7);
  const rb = f.products[0];
  assert.equal(rb.sold_per_day, 100);
  assert.equal(rb.days_left, 2);
  assert.equal(rb.request?.target, 10000);
  assert.equal(f.products.find((p) => p.product_id === "sc")?.sold_per_day, null);
  assert.deepEqual(parseForecast(null, TODAY), { today: TODAY, synced_at: null, lines: [], products: [] });
  assert.equal(parseForecast({ products: [product({ request: { status: "nonsense" }, urgency: "x" })] }, TODAY).products[0].request, null, "an unknown status is no target");
});

test("days in words", () => {
  assert.equal(daysText(null), null);
  assert.equal(daysText(0.4), "1 din se kam");
  assert.equal(daysText(1.9), "1 din");
  assert.equal(daysText(5.2), "5 din");
  assert.equal(workText(2), "2 din ka kaam");
  assert.equal(workText(2.4), "2.5 din ka kaam");
  assert.equal(workText(1), "1 din ka kaam");
  assert.equal(workText(0.3), "aadhe din ya kam ka kaam");
  assert.equal(dayName(TODAY, TODAY), "aaj");
  assert.equal(dayName("2026-12-08", TODAY), "kal");
  assert.equal(dayName("2026-12-06", TODAY), "beeta kal");
  assert.equal(dayName("2026-12-09", TODAY), "Wed, 9 Dec");
});

test("the live targets, most pressing first; a dispatched one is done", () => {
  const f = parseForecast(ANSWER, TODAY);
  assert.deepEqual(liveTargets(f).map((p) => p.product_id), ["rb", "nl", "rb2", "sc"]);
  const a = f.products[0];
  const same = { ...a, product_id: "x", name: "A", request: { ...a.request!, make_by: "2026-12-09" }, days_left: 1 } as ForecastProduct;
  assert.ok(byPressing(same, a) < 0, "the same date: fewer days left first");
  const x = { ...a, product_id: "x", request: { ...a.request!, make_by: null }, days_left: null, urgency: "unknown" as const };
  assert.ok(byPressing({ ...x, stock: 100, min_units: 5000 }, { ...x, stock: 4000, min_units: 5000 }) < 0, "no dates: the one furthest under its minimum first");
});

test("each line makes its targets one after another", () => {
  const { plans, noLine } = linePlans(parseForecast(ANSWER, TODAY));
  assert.deepEqual(plans.map((p) => p.line.name), ["Rat Balls", "Scratch removers"], "in the lines' order");
  const [rat, scratch] = plans;
  // 10,000 at 5,000 a day: today and tomorrow. Then 12,000: 2.4 more days, so ready on the 5th day.
  assert.deepEqual(rat.queue.map((q) => [q.product.product_id, q.ready_on, q.late_by, q.days]), [
    ["rb", "2026-12-08", 0, 2],
    ["rb2", "2026-12-11", 0, 2.4],
  ]);
  assert.equal(rat.free_on, "2026-12-12");
  assert.deepEqual(rat.queue.map((q) => [q.start_on, q.today_pcs]), [["2026-12-07", 5000], ["2026-12-09", 0]], "today the line makes 5,000 of the first; the second starts on the 3rd day");
  assert.equal(rat.total_pcs, 22000);
  assert.equal(rat.work_days, 4.4);
  const small = parseForecast({ ...ANSWER, lines: [{ id: "l1", name: "Rat Balls", daily_units: 15000, position: 1 }] }, TODAY);
  assert.deepEqual(linePlans(small).plans[0].queue.map((q) => q.today_pcs), [10000, 5000], "a fast line finishes the first today and starts the next");
  assert.deepEqual(scratch.queue.map((q) => [q.product.product_id, q.ready_on, q.late_by]), [["sc", "2026-12-09", 0]], "2.5 days at 4,000 a day; no date, never late");
  assert.deepEqual(noLine.map((p) => p.product_id), ["nl"], "a target without a line is listed apart");
  const tight = parseForecast({ ...ANSWER, lines: [{ id: "l1", name: "Rat Balls", daily_units: 2000, position: 1 }] }, TODAY);
  assert.deepEqual(
    linePlans(tight).plans[0].queue.map((q) => [q.ready_on, q.late_by]),
    [
      ["2026-12-11", 2],
      ["2026-12-17", 4],
    ],
    "a slow line is late: 5 days for the first (needed by the 9th), 6 more for the second (needed by the 13th)",
  );
});

test("a held target waits for its day, after the others", () => {
  const held = { ...ANSWER, products: ANSWER.products.map((p) => (p.product_id === "rb" ? { ...p, request: { ...(p.request as unknown as object), hold_until: "2026-12-10", hold_reason: "material", hold_note: "28MM cap" } } : p)) };
  const f = parseForecast(held, TODAY);
  assert.deepEqual(f.products[0].request?.hold_reason, "material");
  assert.equal(f.products[0].request?.hold_note, "28MM cap");
  const [rat] = linePlans(f).plans;
  // rb2 (12,000 at 5,000 a day) goes first today; rb waits till the 10th, then 2 days: ready the 11th, 2 days after its date.
  assert.deepEqual(rat.queue.map((q) => [q.product.product_id, q.held, q.start_on, q.ready_on, q.today_pcs, q.late_by]), [
    ["rb2", false, "2026-12-07", "2026-12-09", 5000, 0],
    ["rb", true, "2026-12-10", "2026-12-11", 0, 2],
  ]);
  const over = parseForecast({ ...held, products: held.products.map((p) => (p.product_id === "rb" ? { ...p, request: { ...(p.request as unknown as object), hold_until: TODAY } } : p)) }, TODAY);
  assert.equal(linePlans(over).plans[0].queue[0].product.product_id, "rb", "on its day the hold is over");
  assert.equal(parseForecast({ products: [product({ request: { ...target("x", 1, null), hold_reason: "holiday" } })] }, TODAY).products[0].request?.hold_reason, null, "an unknown reason is none");
});

test("coming up: under the minimum within a week at today's speed", () => {
  const f = parseForecast(ANSWER, TODAY);
  assert.deepEqual(comingUp(f).map((p) => p.product_id), ["ok"]);
  assert.deepEqual(comingUp(f, 30).map((p) => p.product_id), ["ok", "far"]);
  assert.equal(expectedTarget(f.products[5]), 10000, "at least 10,000");
  assert.equal(expectedTarget({ ...f.products[5], min_units: 15000, units_per_carton: 82 }), 15006, "a big minimum, in full cartons of 82");
});
