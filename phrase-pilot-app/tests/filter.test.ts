import assert from "node:assert/strict";
import { test } from "node:test";
import { crateTree, filterTracks, nearMatches, NO_FILTERS, yearOf, oneCopyEach, searchText, tempoFit } from "../src/filter.ts";

const track = (o: object) => ({ path: "/a", title: "", artist: "", genre: "", file: "", bpm: 100, key: "8A", song: "a", energy: 5, cues: 0, ...o });
const alone = track({ path: "/1", title: "Alone", artist: "Barno Bay", song: "1" });
const halo = track({ path: "/2", title: "Halo", artist: "Beyoncé", bpm: 72, key: "3B", song: "2", energy: null, cues: 4 });
const text = new Map([[alone.path, searchText(alone, ["Afro"])], [halo.path, searchText(halo, [])]]);
const find = (f: object) => filterTracks([alone, halo], { ...NO_FILTERS, ...f }, text).map((t) => t.title);

test("words match in any order, without accents, and in crate names", () => {
  assert.deepEqual(find({ text: "barno alone" }), ["Alone"]);
  assert.deepEqual(find({ text: "  ALONE barno " }), ["Alone"]);
  assert.deepEqual(find({ text: "beyonce" }), ["Halo"]);
  assert.deepEqual(find({ text: "afro" }), ["Alone"]);
  assert.deepEqual(find({ text: "barno halo" }), []);
});

test("years and decades, with 1970 as unknown", () => {
  const songs = ["2016", "2010-05-01", "1994", "1970", "", "0"].map((year, i) => track({ path: `/${i}`, title: `T${i}`, year }));
  const all = new Map(songs.map((t) => [t.path, searchText(t, [])]));
  const got = (f: object) => filterTracks(songs, { ...NO_FILTERS, ...f }, all).map((t) => t.title).join();
  assert.deepEqual(songs.map(yearOf), [2016, 2010, 1994, null, null, null]);
  assert.equal(got({ text: "2010" }), "T1");
  assert.equal(got({ text: "2010s" }), "T0,T1");
  assert.equal(got({ text: "90s" }), "T2");
  assert.equal(got({ year: "2010s" }), "T0,T1");
  assert.equal(got({ year: "2016" }), "T0");
  assert.equal(got({ year: "none" }), "T3,T4,T5");
});

test("near matches forgive typos, only when nothing matches exactly", () => {
  const asaro = track({ path: "/3", title: "Long Way Down", artist: "Asaro" }), wiz = track({ path: "/4", title: "Essence", artist: "Wexford" });
  const all = new Map([alone, halo, asaro, wiz].map((t) => [t.path, searchText(t, [])]));
  const near = (s: string) => { const r = nearMatches(s, all); return r && [...r].join(); };
  assert.equal(near("asaroo"), "/3");
  assert.equal(near("barno alonee"), "/1");
  assert.equal(near("beyocne"), "/2");
  assert.equal(near("wexfrod esence"), "/4");
  assert.equal(near("asaro"), null);
  assert.equal(near(""), null);
  assert.equal(near("barno halo"), "");
  assert.equal(near("zzzzzz"), "");
  assert.equal(near("2017"), "");
  assert.deepEqual(filterTracks([alone, asaro], { ...NO_FILTERS, text: "asaroo" }, all, nearMatches("asaroo", all)).map((t) => t.artist), ["Asaro"]);
});

test("a full BPM range includes half and double time, one limit does not", () => {
  assert.equal(tempoFit(145, "140", "152"), 1);
  assert.equal(tempoFit(72, "140", "152"), 2);
  assert.equal(tempoFit(150, "70", "80"), 0.5);
  assert.equal(tempoFit(100, "140", "152"), 0);
  assert.equal(tempoFit(72, "140", ""), 0);
  assert.equal(tempoFit(0, "140", "152"), 0);
  assert.equal(tempoFit(0, "", ""), 1);
  assert.deepEqual(find({ min: "140", max: "152" }), ["Halo"]);
});

test("key filter and copies", () => {
  assert.deepEqual(find({ key: "9A" }), ["Alone"]);
  assert.deepEqual(oneCopyEach([alone, { ...alone, path: "/3" }, halo]).map((t) => t.path), ["/1", "/2"]);
});

test("energy and cue filters leave out songs that weren't measured", () => {
  assert.deepEqual(find({ energy: [4, 7] }), ["Alone"]);
  assert.deepEqual(find({ energy: [1, 10] }), ["Alone"]);
  assert.deepEqual(find({ cues: "yes" }), ["Halo"]);
  assert.deepEqual(find({ cues: "no" }), ["Alone"]);
});

test("crates nest, and a missing parent becomes a folder", () => {
  const tree = crateTree(["Afro", "Night", "Night / Late", "Night / Late / Final", "Gone / Kid"]);
  assert.deepEqual(tree.map((c) => [c.label, c.real, c.children.length]), [["Afro", true, 0], ["Night", true, 1], ["Gone", false, 1]]);
  assert.equal(tree[1].children[0].children[0].name, "Night / Late / Final");
});
