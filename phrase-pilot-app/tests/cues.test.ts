import assert from "node:assert/strict";
import { test } from "node:test";
import { planCues, planSong } from "../src/cues.ts";

const a = { bpm: 100, bar_ms: 2400, cues: [["INTRO", 0], ["START", 20000], ["DROP", 60000], ["MIX OUT", 90000]] as [string, number][] };
const cue = (pad: number, ms: number) => ({ pad, ms, name: "", color: "#fff" });
const song = (existing: ReturnType<typeof cue>[] = [], more = {}) => ({ existing, problem: null, added: false, ...more });
const plain = { guesses: false, mixOut: true, withCues: false };

test("only songs without cues are ticked, and loudness guesses are left out", () => {
  const p = planSong(song(), a, undefined, undefined, undefined, plain);
  assert.deepEqual([p.on, p.chosen.map((c) => c.name)], [true, ["INTRO", "START", "MIX OUT"]]);
  assert.equal(planSong(song(), a, undefined, undefined, undefined, { ...plain, guesses: true }).chosen.length, 4);
  assert.deepEqual(planSong(song(), a, undefined, undefined, undefined, { ...plain, mixOut: false }).chosen.map((c) => c.name), ["INTRO", "START"]);
  assert.equal(planSong(song(), a, undefined, { "MIX OUT": { on: true } }, undefined, { ...plain, mixOut: false }).chosen.length, 3);
  assert.equal(planSong(song([cue(1, 500)]), a, undefined, undefined, undefined, plain).on, false);
  assert.equal(planSong(song([cue(1, 500)]), a, undefined, undefined, undefined, { ...plain, withCues: true }).on, true);
  assert.equal(planSong(song([cue(1, 500)]), a, undefined, undefined, true, plain).on, true);
  assert.equal(planSong(song(), a, undefined, undefined, false, { ...plain, withCues: true }).on, false);
});

test("your changes win, and saved cues aren't added twice", () => {
  const p = planSong(song([cue(1, 20050)]), a, undefined, { INTRO: { on: false }, DROP: { on: true, ms: 62400 } }, true, plain);
  assert.deepEqual(p.chosen.map((c) => [c.name, c.ms]), [["DROP", 62400], ["MIX OUT", 90000]]);
});

test("a song that already has these cues is done, not a problem", () => {
  const p = planSong(song(a.cues.map(([, ms], i) => cue(i + 1, ms))), a, undefined, undefined, undefined, plain);
  assert.deepEqual([p.done, p.on], [true, false]);
});

test("songs that can't be done are never on, even if ticked", () => {
  const seven = [1, 2, 3, 4, 5, 6, 7].map((p) => cue(p, 200000 + p * 1000));
  for (const [s, an, err, words] of [[song([], { problem: "File missing" }), a, undefined, "missing"], [song([], { added: true }), a, undefined, "already in"],
    [song(), null, "No beatgrid", "beatgrid"], [song(), null, undefined, "Waiting"], [song(seven), a, undefined, "Only 1 pad free: untick 2"],
    [song([...seven, cue(8, 300000)]), a, undefined, "All 8"]] as const) {
    const p = planSong(s, an, err, undefined, true, plain);
    assert.equal(p.on, false); assert.ok(p.why.includes(words), p.why);
  }
  assert.equal(planSong(song(), a, undefined, { INTRO: { on: false }, START: { on: false }, "MIX OUT": { on: false } }, true, plain).on, false);
});

test("MIX OUT starts unticked for a single song too", () => {
  assert.deepEqual(planCues(a, []).filter((c) => c.on).map((c) => c.name), ["INTRO", "START"]);
});
