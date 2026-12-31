import type { Track } from "./types";

/** What you can say about a song's energy, and where that sits on the scale of 10. */
export const RATES: [string, number][] = [["Background", 2], ["Warm-up", 4], ["Groove", 6], ["High", 8], ["Peak", 10]];
/** Enough ratings to test an energy score against. */
export const ENOUGH = 100;

const best = (tracks: Track[]) => {
  const seen = new Set<string>();
  return tracks.filter((t) => !seen.has(t.base) && seen.add(t.base));
};
export const ratedCount = (tracks: Track[]) => best(tracks).filter((t) => t.rated).length;

/** The songs to rate next: evenly spread over the estimate's ten levels, and in each the ones you play most, as you know those best. */
export function toRate(tracks: Track[]): Track[] {
  const left = best(tracks).filter((t) => t.status === "ok" && !t.rated && t.energy);
  const levels = Array.from({ length: 10 }, (_, i) => left.filter((t) => t.energy === i + 1).sort((a, b) => b.plays - a.plays));
  const out: Track[] = [], want = Math.max(0, ENOUGH - ratedCount(tracks)), mixed = [4, 9, 1, 6, 0, 7, 3, 8, 2, 5];  // so the order gives nothing away
  for (let i = 0; out.length < want && levels.some((l) => l.length > i); i++) for (const l of mixed) if (levels[l][i]) out.push(levels[l][i]);
  return out.slice(0, want);
}
