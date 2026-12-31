import type { DjSet, SetItem, Track } from "./types";

export const newSet = (name: string): DjSet =>
  ({ id: crypto.randomUUID(), name, created: Date.now(), seconds: 90, items: [] });

/** Moves one item so that it ends up at index `to`. */
export function move<T>(list: T[], from: number, to: number): T[] {
  const out = [...list];
  out.splice(to, 0, ...out.splice(from, 1));
  return out;
}

export const insert = (items: SetItem[], t: Track, at: number): SetItem[] =>
  [...items.slice(0, at), { path: t.path, title: t.title, artist: t.artist, note: "" }, ...items.slice(at)];

/** The position in the set of any version of this song, or -1. */
export const findSong = (items: SetItem[], t: Track, byPath: Map<string, Track>) =>
  items.findIndex((i) => i.path === t.path || byPath.get(i.path)?.base === t.base);

/** Seconds each song plays: the usual time, or the whole song when it is shorter. */
export const playTimes = (set: DjSet, byPath: Map<string, Track>) =>
  set.items.map((i) => Math.min(set.seconds, byPath.get(i.path)?.seconds ?? Infinity));

/** Same scale as key_score in camelot.py. */
function keyScore(a: string, b: string) {
  const [na, nb, la, lb] = [parseInt(a), parseInt(b), a.slice(-1), b.slice(-1)];
  if (na === nb) return la === lb ? 1 : 0.9;
  const step = Math.min((na - nb + 12) % 12, (nb - na + 12) % 12);
  return la !== lb ? 0 : step === 1 ? 0.85 : step === 2 ? 0.4 : 0;
}

export type Change = { level: "Easy blend" | "Quick cut" | "Hard switch" | "Tempo unknown"; notes: string[] };

/** What it takes to get from one song to the next. Uses the same limits as recommend.py. */
export function change(a: Track, b: Track): Change {
  const notes: string[] = [];
  let gap: number | null = null;
  if (a.bpm > 0 && b.bpm > 0) {
    const m = [1, 2, 0.5].reduce((x, y) => (Math.abs(b.bpm * y / a.bpm - 1) < Math.abs(b.bpm * x / a.bpm - 1) ? y : x));
    const shift = b.bpm * m / a.bpm - 1;
    gap = Math.abs(shift);
    if (Math.round(gap * 100)) notes.push(`${Math.round(gap * 100)}% ${shift > 0 ? "faster" : "slower"}`);
    if (m !== 1) notes.push(m === 2 ? "Half time" : "Double time");
  }
  const key = a.key && b.key ? keyScore(a.key, b.key) : null;
  if (key !== null) notes.push(key === 1 ? "Same key" : key >= 0.85 ? "Key fits" : key ? "Key is a stretch" : "Key clash");
  if (a.energy && b.energy && Math.abs(a.energy - b.energy) >= 3) notes.push(`Energy ${a.energy} to ${b.energy}`);
  return {
    notes,
    level: gap === null ? "Tempo unknown" : gap > 0.06 ? "Hard switch"
      : gap <= 0.03 && (key ?? 0) >= 0.85 ? "Easy blend" : "Quick cut",
  };
}

export const duration = (s: number) => {
  const min = Math.round(s / 60);
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`;
};
