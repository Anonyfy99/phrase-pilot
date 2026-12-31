import type { Analysis, HotCue } from "./types";

/** The colors Serato shows these cues in once they are added. */
export const CUE_COLORS: Record<string, string> = { INTRO: "#3ea65b", START: "#58a6e8", DROP: "#e5534b", BREAKDOWN: "#e39a35", "MIX OUT": "#b07be0" };
/** Only the biggest rise and fall in loudness, so these start unticked. */
export const GUESSES = ["DROP", "BREAKDOWN"];
export const PADS = [1, 2, 3, 4, 5, 6, 7, 8];
export type Edits = Record<string, { ms?: number; on?: boolean }>;
export type PlannedCue = { name: string; ms: number; taken: boolean; on: boolean };

/** Suggested cues with your changes. A cue within a tenth of a second of a saved one counts as already there. */
export const planCues = (a: Analysis | null, existing: HotCue[], edits: Edits = {}, guesses = false): PlannedCue[] =>
  (a?.cues ?? []).map(([name, suggested]) => {
    const ms = edits[name]?.ms ?? suggested;
    const taken = existing.some((c) => Math.abs(c.ms - ms) <= 100);
    return { name, ms, taken, on: !taken && (edits[name]?.on ?? (guesses || !GUESSES.includes(name))) };
  });
export const freePads = (existing: HotCue[]) => PADS.filter((p) => !existing.some((c) => c.pad === p));

/** What to do with one song of a set, and why not if it's left out. `done`: nothing is wrong, it just needs nothing. */
export type SongPlan = { done: boolean; cues: PlannedCue[]; chosen: PlannedCue[]; ready: boolean; on: boolean; why: string };
export function planSong(s: { existing: HotCue[]; problem: string | null; added: boolean }, a: Analysis | null, error: string | undefined,
  edits: Edits | undefined, pick: boolean | undefined, options: { guesses: boolean; withCues: boolean }): SongPlan {
  const cues = planCues(a, s.existing, edits, options.guesses), chosen = cues.filter((c) => c.on), free = freePads(s.existing).length;
  const covered = cues.length > 0 && cues.every((c) => c.taken);
  const why = s.problem ?? (s.added ? "Phrase Pilot’s cues are already in this song" : error ? error : !a ? "Waiting"
    : !free ? "All 8 pads are in use" : covered ? "Already has cues at these points"
    : chosen.length > free ? `Only ${free} pad${free > 1 ? "s" : ""} free: untick ${chosen.length - free}` : "");
  const ready = !why && chosen.length > 0;
  return { done: !s.problem && (s.added || covered), cues, chosen, ready, on: ready && (pick ?? (options.withCues || !s.existing.length)), why };
}
