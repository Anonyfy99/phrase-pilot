import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { compare, fits, NO_REC, percent, pitchText } from "../src/mix.ts";
import type { Track } from "../src/types.ts";

const track = (o: object) => ({ path: "/a", bpm: 100, key: "8A", energy: 5, genre: "", ...o }) as Track;
const how = (o: object) => compare(track({}), track(o));

test("technique follows tempo first, then key", () => {
  assert.equal(how({ bpm: 102, key: "9A" }).technique, "Long blend");
  assert.equal(how({ key: "8B" }).technique, "Long blend");
  assert.equal(how({ key: "2B" }).technique, "Drum blend");
  assert.equal(how({ key: null }).technique, "Short blend");
  assert.equal(how({ bpm: 105 }).technique, "Quick mix");
  assert.deepEqual([how({ bpm: 120 }).technique, how({ bpm: 120 }).cut], ["Cut", true]);
  assert.deepEqual([how({ bpm: 0 }).technique, how({ bpm: 0 }).tempo.delta], ["Check by ear", null]);
});

test("half and double time", () => {
  assert.equal(how({ bpm: 50 }).tempo.times, 2);
  assert.equal(how({ bpm: 202 }).tempo.times, 0.5);
  assert.match(pitchText(how({ bpm: 50 }), track({}), track({ bpm: 50 })), /Same tempo, mixed half-time \(50 against 100\)/);
});

test("the pitch advice really lands on the first song's tempo", () => {
  const m = how({ bpm: 104 });
  assert.equal(percent(m.tempo.delta), "+4.0%");
  assert.match(pitchText(m, track({}), track({ bpm: 104 })), /−3\.8%/);  // 104 × 0.9615 = 100
});

test("missing energy is unknown, never zero", () => {
  assert.equal(how({ energy: null }).energy, null);
  assert.equal(how({ energy: 9 }).energy, 4);
});

test("suggestion filters", () => {
  const ok = (o: object, f: object, shared: string[] = []) => fits(track({}), track(o), shared, { ...NO_REC, ...f }, (c) => c === "TWERK");
  assert.deepEqual([4, 5, 6, 7, 9, null].map((energy) => ok({ energy }, { energy: "hold" })), [true, true, true, false, false, false]);
  assert.deepEqual([5, 6, 8, 9, null].map((energy) => ok({ energy }, { energy: "build" })), [false, true, true, false, false]);
  assert.deepEqual([8, 9, null].map((energy) => ok({ energy }, { energy: "peak" })), [false, true, false]);
  assert.deepEqual([4, 5, null].map((energy) => ok({ energy }, { energy: "cool" })), [true, false, false]);
  assert.deepEqual([ok({ key: "2B" }, { key: true }), ok({ key: null }, { key: true }), ok({ bpm: 105 }, { bpm: true })], [false, false, false]);
  assert.deepEqual([ok({}, { from: "shared" }), ok({}, { from: "shared" }, ["x"])], [false, true]);
  assert.deepEqual([ok({}, { from: "crate:TWERK" }), ok({}, { from: "crate:rnb" })], [true, false]);
  assert.deepEqual([ok({ genre: "House" }, { from: "genre:House" }), ok({ genre: "www.x.com" }, { from: "genre:www.x.com" })], [true, false]);
});

test("same key and tempo rules as the Python side", () => {
  const rules = JSON.parse(readFileSync(new URL("./mixing-rules.json", import.meta.url), "utf8"));
  for (const [a, b, fit] of rules.keys) assert.equal(compare(track({ key: a }), track({ key: b })).key.fit, fit, `${a} ${b}`);
  for (const [a, b, times, gap, fit] of rules.tempos) {
    const { tempo } = compare(track({ bpm: a }), track({ bpm: b }));
    assert.deepEqual([tempo.times, tempo.fit], [times, fit], `${a} ${b}`);
    assert.ok(Math.abs(Math.abs(tempo.delta!) - gap) < 0.0006, `${a} ${b}`);
  }
});
