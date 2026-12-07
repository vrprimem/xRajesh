import assert from "node:assert/strict";
import { test } from "node:test";
import { controlRoom, dispatchSignals, planSignals, supplySignals } from "./signals.ts";

const today = "2026-12-08";

test("a dispatch is red when late or due today, orange tomorrow, green later; only late ones are tagged late", () => {
  const d = (id: string, due_on: string, status = "planned") => ({ id, number: 1, status, due_on, lines: [{ cartons: 4 }], cartons: [{ status: "loaded" }] });
  const rows = dispatchSignals([d("a", "2026-12-07"), d("b", today), d("c", "2026-12-09"), d("e", "2026-12-20"), d("f", today, "closed")], today, "en", (id) => `/d/${id}`);
  assert.deepEqual(
    rows.map((r) => [r.key, r.light, r.tags?.includes("late") ?? false]),
    [
      ["dispatch:a", "bad", true],
      ["dispatch:b", "bad", false],
      ["dispatch:c", "warn", false],
      ["dispatch:e", "ok", false],
    ],
  );
  assert.equal(rows[0]!.value, "1/4");
  // On the road only for VRPRIME.
  assert.equal(dispatchSignals([d("f", today, "closed")], today, "en", (id) => id, true)[0]!.tags?.includes("road"), true);
});

test("a supply is red when finished, orange when low, and left out when fine or switched off", () => {
  const s = (id: string, on_hand: number, low_level: number | null, active = true) => ({ id, name: `Item ${id}`, simple_name: `Cheez ${id}`, kind: "trigger", unit: "pcs", on_hand, low_level, active });
  const rows = supplySignals([s("a", 0, 10), s("b", 5, 10), s("c", 50, 10), s("d", 0, null), s("e", 0, 10, false)], "hi", "/s", (i) => `${i.on_hand}`);
  assert.deepEqual(
    rows.map((r) => [r.title, r.light]),
    [
      ["Cheez a", "bad"],
      ["Cheez b", "warn"],
    ],
  );
  assert.deepEqual(rows[1]!.tags, ["kind:supply", "supply:trigger"]);
});

test("only open send plans need an answer", () => {
  const rows = planSignals([{ id: "p", number: 2, due_on: "2026-12-10", status: "open" }, { id: "q", number: 3, due_on: today, status: "accepted" }], today, "#plans");
  assert.deepEqual(rows.map((r) => [r.key, r.light]), [["plan:p", "warn"]]);
});

test("the control room counts its big numbers from the rows' tags", () => {
  const rows = [
    { key: "1", light: "bad" as const, title: "A", tags: ["kind:target", "late", "ans:none"] },
    { key: "2", light: "warn" as const, title: "B", tags: ["kind:target", "held"] },
  ];
  const { stats, filters } = controlRoom(rows, [{ name: "Line A" }], { trigger: "Trigger" });
  assert.deepEqual(stats.map((s) => s.value), [2, 1, 1, 1]);
  assert.ok(filters.some((f) => f.key === "line:Line A"));
  assert.ok(filters.some((f) => f.key === "supply:trigger" && f.label === "Trigger"));
});
