import assert from "node:assert/strict";
import { test } from "node:test";
import { reorder, tally, type Shape } from "../src/order.ts";

const song = (bpm: number, key: string | null, energy: number | null, artist = "") => ({ bpm, key, energy, artist });
const sorted = (o: number[]) => [...o].sort((a, b) => a - b);
let seed = 3;
const pick = (n: number) => { seed = (seed * 16807) % 2147483647; return seed % n; };
const party = Array.from({ length: 120 }, () => song([72, 75, 100, 104, 113, 126, 145][pick(7)] + pick(3), `${pick(12) + 1}${"AB"[pick(2)]}`, pick(10) + 1, `a${pick(40)}`));

test("every song stays exactly once, and the same set gives the same answer", () => {
  for (const shape of ["shape", "build", "smooth"] as Shape[]) {
    const o = reorder(party, shape);
    assert.deepEqual(sorted(o), party.map((_, i) => i));
    assert.deepEqual(o, reorder(party, shape));
  }
});

test("far fewer cuts and clashes, keeping the first song", () => {
  const o = reorder(party, "smooth"), before = tally(party), after = tally(o.map((i) => party[i]));
  assert.equal(o[0], 0);
  assert.ok(after.cuts < before.cuts / 4 && after.clashes < before.clashes / 2, JSON.stringify([before, after]));
});

test("build rises, shape follows the curve the set had", () => {
  const mean = (l: number[]) => l.reduce((a, b) => a + b, 0) / l.length;
  const up = reorder(party, "build").map((i) => party[i].energy!);
  assert.ok(mean(up.slice(75, 105)) > mean(up.slice(0, 30)) + 4, `${up}`);
  const hill = Array.from({ length: 60 }, (_, i) => song(100 + pick(40), "8A", i > 20 && i < 40 ? 9 : 2));
  const kept = reorder(hill, "shape").map((i) => hill[i].energy!);
  assert.ok(mean(kept.slice(23, 37)) > mean(kept.slice(0, 15)) + 4, `${kept}`);
});

test("missing information and tiny sets don't break it", () => {
  assert.deepEqual(reorder([], "smooth"), []);
  assert.deepEqual(reorder([undefined, undefined], "build"), [0, 1]);
  assert.deepEqual(sorted(reorder([song(0, null, null), undefined, song(100, "8A", 5), song(100, null, null)], "shape")), [0, 1, 2, 3]);
  assert.deepEqual(reorder([song(100, "8A", 5), song(101, "8A", 5), song(102, "8A", 5)], "smooth"), [0, 1, 2]);
});
