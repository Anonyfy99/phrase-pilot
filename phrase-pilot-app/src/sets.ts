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

export const duration = (s: number) => {
  const min = Math.round(s / 60);
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`;
};
