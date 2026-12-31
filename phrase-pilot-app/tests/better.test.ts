import assert from "node:assert/strict";
import { test } from "node:test";
import { filterTracks, NO_FILTERS } from "../src/filter.ts";
import { fits, NO_REC } from "../src/mix.ts";
import { bestPlaces } from "../src/order.ts";
import { ENOUGH, ratedCount, toRate } from "../src/rating.ts";
import { cleanCopy, swapClean } from "../src/sets.ts";
import type { Track } from "../src/types.ts";

const track = (o: Partial<Track>): Track => ({ path: "/a", title: "T", artist: "A", album: "", genre: "", year: "", bpm: 100, key: "8A", seconds: 200, status: "ok",
  analysis: null, added: null, song: "a", base: "a", energy: 5, cues: 0, file: "", rated: false, plays: 0, label: "", checked: false, ...o });

test("clean, explicit and played filters, and nothing unknown passes as clean", () => {
  const songs = [track({ title: "C", label: "clean", plays: 3 }), track({ title: "D", label: "dirty", plays: 2 }), track({ title: "U" })];
  const got = (f: object) => filterTracks(songs, { ...NO_FILTERS, ...f }, new Map()).map((t) => t.title).join("");
  assert.deepEqual([got({ version: "clean" }), got({ version: "dirty" }), got({ version: "unknown" })], ["C", "D", "U"]);
  assert.deepEqual([got({ plays: "proven" }), got({ plays: "some" }), got({ plays: "none" })], ["C", "CD", "U"]);
  const next = (f: object) => songs.filter((t) => fits(songs[2], t, [], { ...NO_REC, ...f }, () => false)).map((t) => t.title).join("");
  assert.deepEqual([next({}), next({ clean: true }), next({ energy: "proven" })], ["CDU", "C", "C"]);
});

test("a clean-only set swaps in the clean copy and keeps notes, sections and locks", () => {
  const plain = track({ path: "/1" }), clean = track({ path: "/2", title: "T (Clean)", label: "clean" }), cloud = track({ path: "/3", base: "b", label: "clean", status: "cloud" }), other = track({ path: "/4", base: "b" });
  const byPath = new Map([plain, clean, cloud, other].map((t) => [t.path, t])), versions = new Map([["a", [plain, clean]], ["b", [cloud, other]]]);
  assert.equal(cleanCopy(plain, versions), clean);
  assert.equal(cleanCopy(other, versions), other);  // the clean one isn't on this Mac
  const items = [{ path: "/1", title: "T", artist: "A", note: "slow", section: "x", lock: true }, { path: "/gone", title: "G", artist: "", note: "" }];
  assert.deepEqual(swapClean(items, byPath, versions), [{ path: "/2", title: "T (Clean)", artist: "A", note: "slow", section: "x", lock: true }, items[1]]);
});

test("best places avoid tempo cuts and sit between songs that fit", () => {
  const s = (bpm: number, key: string, artist: string) => ({ bpm, key, energy: 5, artist });
  const set = [s(75, "1A", "a"), s(76, "1A", "b"), s(100, "8A", "c"), s(101, "8A", "d"), s(126, "4B", "e"), s(127, "4B", "f")];
  assert.equal(bestPlaces(set, s(100, "8A", "x"))[0], 3);
  assert.ok(!bestPlaces(set, s(100, "8A", "x")).includes(0));
  assert.deepEqual(bestPlaces(set, s(0, "8A", "x")), []);
  assert.equal(bestPlaces(set, s(180, "11B", "x")).length, 3);  // nothing fits, so the least bad
});

test("songs to rate are spread over the estimate, best known first, one version each, and never twice", () => {
  const all = Array.from({ length: 400 }, (_, i) => track({ path: `/${i}`, base: `${i >> 1}`, energy: 1 + ((i >> 1) % 10), plays: i, status: i > 380 ? "cloud" : "ok" }));
  const q = toRate(all);
  assert.equal(q.length, ENOUGH);
  assert.equal(new Set(q.map((t) => t.base)).size, ENOUGH);
  for (let e = 1; e <= 10; e++) assert.equal(q.filter((t) => t.energy === e).length, 10);
  assert.ok(q.every((t) => t.status === "ok") && q[0].plays > 300);
  const some = all.map((t) => (Number(t.base) < 30 ? { ...t, rated: true } : t));
  assert.equal(ratedCount(some), 30);
  assert.ok(toRate(some).length === ENOUGH - 30 && toRate(some).every((t) => !t.rated));
});
