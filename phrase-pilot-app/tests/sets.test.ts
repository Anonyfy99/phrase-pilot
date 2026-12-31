import assert from "node:assert/strict";
import { test } from "node:test";
import { change, duration, findSong, insert, move, newSet, playTimes } from "../src/sets.ts";
import type { Track } from "../src/types.ts";

const track = (o: object) => ({ path: "/a", title: "A", artist: "", bpm: 100, key: "8A", energy: 5, base: "a", song: "a", seconds: 200, ...o }) as Track;

test("moving and inserting keep every other song in order", () => {
  assert.deepEqual(move(["a", "b", "c", "d"], 0, 2), ["b", "c", "a", "d"]);
  assert.deepEqual(move(["a", "b", "c", "d"], 3, 0), ["d", "a", "b", "c"]);
  const items = insert(insert([], track({ path: "/1" }), 0), track({ path: "/2" }), 0);
  assert.deepEqual(items.map((i) => i.path), ["/2", "/1"]);
});

test("another copy of a song counts as the same song", () => {
  const a = track({ path: "/1", base: "x" }), copy = track({ path: "/2", base: "x" }), other = track({ path: "/3", base: "y" });
  const byPath = new Map([a, copy, other].map((t) => [t.path, t]));
  const items = insert([], a, 0);
  assert.equal(findSong(items, copy, byPath), 0);
  assert.equal(findSong(items, other, byPath), -1);
});

test("play time never exceeds the song", () => {
  const a = track({ path: "/1", seconds: 40 }), b = track({ path: "/2", seconds: null });
  const set = { ...newSet("x"), items: insert(insert([], a, 0), b, 1) };
  assert.deepEqual(playTimes(set, new Map([a, b].map((t) => [t.path, t]))), [40, 90]);
  assert.equal(duration(5400), "1 h 30 min");
  assert.equal(duration(90 * 3), "5 min");
});

test("changes between songs", () => {
  assert.deepEqual(change(track({}), track({ bpm: 102, key: "9A" })), { level: "Easy blend", notes: ["2% faster", "Key fits"] });
  assert.deepEqual(change(track({}), track({ bpm: 50 })), { level: "Easy blend", notes: ["Half time", "Same key"] });
  assert.deepEqual(change(track({}), track({ key: "2B", energy: 9 })), { level: "Quick cut", notes: ["Key clash", "Energy 5 to 9"] });
  assert.equal(change(track({}), track({ bpm: 120 })).level, "Hard switch");
  assert.equal(change(track({}), track({ bpm: 0 })).level, "Tempo unknown");
});
