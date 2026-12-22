import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { ANSWERS_HI, QC_TEXT, answer, readQcLang, resultText } from "./qc-text.ts";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

test("Hindi unless English was chosen", () => {
  assert.deepEqual([undefined, "", "hi", "xx", "en"].map(readQcLang), ["hi", "hi", "hi", "hi", "en"]);
});

test("every refusal of the database has its Hindi", () => {
  const raised = [...read("supabase/migrations/20261222100000_qc.sql").matchAll(/raise exception '((?:[^']|'')+)'/g)].map((m) => m[1].replaceAll("''", "'"));
  assert.ok(raised.length > 15);
  for (const r of raised) {
    const shown = `${r[0].toUpperCase()}${r.slice(1)}.`;
    assert.ok(ANSWERS_HI[shown], shown);
  }
});

test("every message of the server actions has its Hindi", () => {
  const src = read("src/server/actions/qc.ts");
  const said = [...src.matchAll(/(?:message: |"Whole|\(1, |\(100, |\(0, |\(10, |max\(500, |\? |: )"([A-Z][^"]+)"/g)].map((m) => m[1]);
  assert.ok(said.length > 10);
  for (const s of said) assert.ok(ANSWERS_HI[s], s);
  assert.equal(answer("hi", "Could not save the weight. Check your connection and try again."), QC_TEXT.hi.offline);
  assert.equal(answer("en", "Weights saved"), "Weights saved");
});

test("every Hindi sentence is in Hindi", () => {
  const plain = Object.entries(QC_TEXT.hi).filter(([k, v]) => typeof v === "string" && k !== "title") as [string, string][];
  for (const [k, v] of [...plain, ...Object.entries(ANSWERS_HI)]) assert.match(v, /[\u0900-\u097F]/, k);
});

test("the result of a weighing, in words", () => {
  assert.match(resultText(QC_TEXT.en, 100, { light: "red", byWeight: 98, picked: false }).title, /about 2 short/);
  assert.match(resultText(QC_TEXT.hi, 100, { light: "red", byWeight: 98, picked: false }).title, /लगभग 2 कम/);
});
