import assert from "node:assert/strict";
import { test } from "node:test";
import { answer, nameWords, type BotData } from "./helper-bot.ts";

const data: BotData = {
  supplies: [
    { name: "PET 24MM 250ML BOSTON BOTTLE WHITE", also: ["250ml Bottle", "250ml बोतल"], stock: "12 boxes", low: false, daysLeft: 20 },
    { name: "24MM MINI TRIGGER PUMP", also: ["Trigger"], stock: "300 pcs", low: true, daysLeft: 2 },
  ],
  products: [
    { name: "Rat 100ml", ready: 120, made7: 500 },
    { name: "New Lizard Repellent", ready: -40, made7: 0 },
  ],
  targets: [{ key: "t1", light: "bad", title: "Rat 100ml", value: "2 din" }],
  dispatches: [],
};

test("name words drop the Hinglish filler", () => {
  assert.deepEqual(nameWords("250ml bottle kitni bachi?"), ["250ml", "bottle"]);
});

test("a supply by its name or its godown name", () => {
  const a = answer("trigger kitne bache", data);
  assert.equal(a.lines?.length, 1);
  assert.match(a.lines![0].text, /TRIGGER PUMP: 300 pcs · 2 din chalega · kam hai/);
  assert.match(answer("250ml bottle", data).lines![0].text, /BOSTON BOTTLE WHITE: 12 boxes/);
});

test("ready stock of a named product", () => {
  const a = answer("rat 100ml ready kitna", data);
  assert.deepEqual(a.lines?.map((l) => l.text), ["Rat 100ml: 120 pcs ready · is hafte 500 bana"]);
});

test("what is low, what to make, dispatches", () => {
  assert.match(answer("Kya kam hai?", data).text, /1 saman kam hai/);
  assert.match(answer("Aaj kya banana hai?", data).lines![0].text, /Rat 100ml · 2 din/);
  assert.match(answer("Agla dispatch?", data).text, /koi dispatch khula nahi/);
});

test("an unknown question asks for a name", () => {
  assert.match(answer("xyz abc", data).text, /Samjha nahi/);
});
