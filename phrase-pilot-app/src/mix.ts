import { PROVEN } from "./filter.ts";
import type { Track } from "./types";

type Song = Pick<Track, "bpm" | "key" | "energy">;
export type Fit = "good" | "ok" | "bad" | "unknown";
export type Mix = {
  /** How much faster (+) or slower (-) the second song is, after counting half or double time. */
  tempo: { delta: number | null; times: 1 | 2 | 0.5; fit: Fit };
  key: { name: string; fit: Fit };
  /** Change in energy, or null when either song hasn't been measured. */
  energy: number | null;
  technique: string;
  how: string;
  cut: boolean;
};

/** Same scale as key_score in camelot.py. */
function keyStep(a: string, b: string): Mix["key"] {
  const [na, nb, la, lb] = [parseInt(a), parseInt(b), a.slice(-1), b.slice(-1)];
  if (na === nb) return la === lb ? { name: "Same key", fit: "good" } : { name: "Relative key", fit: "good" };
  const step = Math.min((na - nb + 12) % 12, (nb - na + 12) % 12);
  if (la === lb && step === 1) return { name: "One step", fit: "good" };
  if (la === lb && step === 2) return { name: "Two steps", fit: "ok" };
  return { name: "Keys clash", fit: "bad" };
}

/** What it takes to get from one song to the next. Tempo limits match recommend.py. */
export function compare(a: Song, b: Song): Mix {
  const key = a.key && b.key ? keyStep(a.key, b.key) : { name: "Key unknown", fit: "unknown" as Fit };
  const energy = a.energy && b.energy ? b.energy - a.energy : null;
  if (!(a.bpm > 0 && b.bpm > 0)) {
    return { tempo: { delta: null, times: 1, fit: "unknown" }, key, energy, cut: false,
      technique: "Check by ear", how: "One of these songs has no tempo, so it can’t be compared. Analyze it in Serato." };
  }
  const times = ([1, 2, 0.5] as const).reduce((x, y) =>
    (Math.abs(b.bpm * y / a.bpm - 1) < Math.abs(b.bpm * x / a.bpm - 1) ? y : x), 1 as 1 | 2 | 0.5);
  const delta = b.bpm * times / a.bpm - 1, gap = Number(Math.abs(delta).toFixed(6));  // 100 to 103 is 3%, not a hair over
  const [technique, how] =
    gap > 0.06 ? ["Cut", "Too far apart to beatmatch comfortably. Cut on the 1, or echo out and start the next song clean."]
    : gap > 0.03 ? ["Quick mix", "Match the tempo, then change over within 4 to 8 bars."]
    : key.fit === "good" ? ["Long blend", "Tempo and key both fit. Blend over 16 bars and swap the bass halfway."]
    : key.fit === "unknown" ? ["Short blend", "The tempo fits, but a key is missing. Keep it to 8 bars and listen for a clash."]
    : ["Drum blend", "The tempo fits, the keys don’t. Mix over drums only so the melodies never overlap."];
  return { tempo: { delta, times, fit: gap <= 0.03 ? "good" : gap <= 0.06 ? "ok" : "bad" }, key, energy, technique, how, cut: gap > 0.06 };
}

export const percent = (d: number | null) =>
  d === null ? "–" : Math.abs(d) < 0.0005 ? "0%" : `${d > 0 ? "+" : "−"}${Math.abs(d * 100).toFixed(1)}%`;

/** What to do with the next song's pitch so it plays at this song's tempo. */
export function pitchText(m: Mix, a: Song, b: Song) {
  if (m.tempo.delta === null) return "Tempo missing";
  const time = m.tempo.times === 2 ? `, mixed half-time (${bpmText(b.bpm)} against ${bpmText(a.bpm)})`
    : m.tempo.times === 0.5 ? `, mixed double-time (${bpmText(b.bpm)} against ${bpmText(a.bpm)})` : "";
  const pitch = 1 / (1 + m.tempo.delta) - 1;
  return (Math.abs(pitch) < 0.0005 ? "Same tempo" : `Pitch the next song ${percent(pitch)} to match`) + time;
}

export type EnergyWish = "any" | "hold" | "build" | "peak" | "cool" | "proven";
export type RecFilter = { energy: EnergyWish; key: boolean; bpm: boolean; clean: boolean; from: string };
export const NO_REC: RecFilter = { energy: "any", key: false, bpm: false, clean: false, from: "" };

/** `from` is "", "shared", "crate:NAME" or "genre:NAME". Songs missing the information asked for are left out. */
export function fits(a: Track, b: Track, shared: string[], f: RecFilter, inside: (crate: string, path: string) => boolean) {
  const m = compare(a, b), d = m.energy;
  if (f.energy === "hold" && (d === null || Math.abs(d) > 1)) return false;
  if (f.energy === "build" && (d === null || d < 1 || d > 3)) return false;
  if (f.energy === "peak" && (b.energy ?? 0) < 9) return false;
  if (f.energy === "cool" && (d === null || d >= 0)) return false;
  if (f.energy === "proven" && b.plays < PROVEN) return false;
  if (f.clean && b.label !== "clean") return false;
  if (f.key && m.key.fit !== "good") return false;
  if (f.bpm && m.tempo.fit !== "good") return false;
  if (f.from === "shared" && !shared.length) return false;
  if (f.from.startsWith("crate:") && !inside(f.from.slice(6), b.path)) return false;
  return !f.from.startsWith("genre:") || genreOf(b) === f.from.slice(6);
}

/** The genre tag, unless it's empty or a download site's advert. */
export const genreOf = (t: Pick<Track, "genre">) => (/[.@]|^other$/i.test(t.genre.trim()) ? "" : t.genre.trim());

export const bpmText = (b: number) => (b > 0 ? b.toFixed(b % 1 ? 1 : 0) : "–");
export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
