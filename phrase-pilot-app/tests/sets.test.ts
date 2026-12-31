import assert from "node:assert/strict";
import { test } from "node:test";
import { arrange, dropSection, duration, findSong, freeName, groups, insert, landing, move, moveSection, newSet, nudge, place, playTimes, startSection } from "../src/sets.ts";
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

const parts = (text: string) => {  // "ab|cd|" is two songs without a section, two in s1 and an empty s2
  const cut = text.split("|");
  return { sections: cut.slice(1).map((_, i) => ({ id: `s${i + 1}`, name: `S${i + 1}` })),
    items: cut.flatMap((l, i) => [...l].map((path) => ({ path, title: "", artist: "", note: "", ...(i ? { section: `s${i}` } : {}) }))) };
};
const show = ({ items, sections = [] }: ReturnType<typeof parts> | { items: any[]; sections?: any[] }) =>
  [undefined, ...sections.map((s) => s.id)].map((id) => items.filter((i) => i.section === id).map((i) => i.path).join("")).join("|");
const inOrder = (p: any) => assert.deepEqual(p.items.map((i: any) => i.path), arrange(p.items, p.sections).map((i) => i.path));

test("sections: starting, removing and moving them never loses or shuffles songs", () => {
  const one = startSection(parts("abcd"), 2, { id: "s1", name: "" });
  assert.equal(show(one), "ab|cd"); inOrder(one);
  const mid = startSection(parts("|abcd|ef"), 1, { id: "new", name: "" });
  assert.equal(show(mid), "|a|bcd|ef"); inOrder(mid);
  assert.equal(show(startSection(parts("ab|cd"), 9, { id: "s9", name: "" })), "ab|cd|");
  assert.equal(show(dropSection(parts("a|bc|de"), "s2")), "a|bcde");
  assert.equal(show(dropSection(parts("|bc|de"), "s1")), "bc|de");
  const swapped = moveSection(parts("a|bc|de"), "s2", -1);
  assert.equal(show(swapped), "a|de|bc"); inOrder(swapped);
  assert.deepEqual(groups(parts("a|bc||d")).map((g) => [g.section?.id, g.from, g.size]), [[undefined, 0, 1], ["s1", 1, 2], ["s2", 3, 0], ["s3", 3, 1]]);
  assert.deepEqual(groups(parts("|a")).map((g) => g.section?.id), ["s1"]);
  assert.equal(groups(parts("")).length, 1);
});

test("a song crosses sections one step at a time, and dropping it names the section", () => {
  const step = (text: string, at: number, by: 1 | -1) => { const p = parts(text), items = nudge(p, at, by); inOrder({ ...p, items }); return show({ ...p, items }); };
  assert.equal(step("|ab|cd", 0, 1), "|ba|cd");
  assert.equal(step("|ab|cd", 1, 1), "|a|bcd");
  assert.equal(step("|ab|cd", 2, -1), "|abc|d");
  assert.equal(step("|ab||cd", 1, 1), "|a|b|cd");
  assert.equal(step("|ab|cd", 0, -1), "|ab|cd");
  assert.equal(step("|ab|cd", 3, 1), "|ab|cd");
  assert.equal(step("x|ab", 1, -1), "xa|b");
  assert.equal(step("ab", 1, 1), "ab");
  const p = parts("|ab|cd|"), items = place(p.items, 0, 2, "s2");
  assert.equal(show({ ...p, items }), "|b|cad|"); inOrder({ ...p, items });
  assert.equal(show({ ...p, items: place(p.items, 0, 3, "s3") }), "|b|cd|a");
});

test("added songs join the section before them, and names stay unique", () => {
  const p = parts("|ab|c"), t = track({ path: "x" });
  assert.equal(show({ ...p, items: insert(p.items, t, 1) }), "|axb|c");
  assert.equal(show({ ...p, items: insert(p.items, t, 3, "s2") }), "|ab|cx");
  assert.equal(freeName("Party", ["Party", "Party 2"]), "Party 3");
});

test("new songs go to the section you picked, else where the set ends, else the first one", () => {
  assert.equal(landing(parts("|ab|c||"), "s1"), "s1");
  assert.equal(landing(parts("|ab|c||"), "gone"), "s2");
  assert.equal(landing(parts("|||"), null), "s1");
  assert.equal(landing(parts("ab"), "s1"), undefined);
});
