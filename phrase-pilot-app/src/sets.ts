import type { DjSet, SetItem, SetSection, Track } from "./types";

export const newSet = (name: string, seconds = 90, clean = false): DjSet =>
  ({ id: crypto.randomUUID(), name, created: Date.now(), seconds, items: [], ...(clean ? { clean } : {}) });

/** Moves one item so that it ends up at index `to`. */
export function move<T>(list: T[], from: number, to: number): T[] {
  const out = [...list];
  out.splice(to, 0, ...out.splice(from, 1));
  return out;
}

/** Adds a song at `at`. It joins the section of the song before it unless you name another. */
export const insert = (items: SetItem[], t: Track, at: number, section = items[at - 1]?.section): SetItem[] =>
  [...items.slice(0, at), { path: t.path, title: t.title, artist: t.artist, note: "", ...(section ? { section } : {}) }, ...items.slice(at)];

type Parts = Pick<DjSet, "items" | "sections">;
const into = ({ section: _, ...item }: SetItem, section?: string): SetItem => (section ? { ...item, section } : item);

/** Puts songs in the order of their sections, without changing the order inside one. Songs with no section come first. */
export function arrange(items: SetItem[], sections: SetSection[] = []): SetItem[] {
  const rank = new Map(sections.map((s, i) => [s.id, i]));
  return items.map((i) => (i.section && !rank.has(i.section) ? into(i) : i))
    .map((i, n) => [rank.get(i.section ?? "") ?? -1, n, i] as const).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[2]);
}

/** The set cut into its sections, empty ones included. `from` is the place of the first song. */
export function groups({ items, sections = [] }: Parts): { section: SetSection | null; from: number; size: number }[] {
  const size = (id?: string) => items.filter((i) => i.section === id).length;
  const loose = size();
  let from = loose;
  return [...(loose || !sections.length ? [{ section: null, from: 0, size: loose }] : []),
    ...sections.map((section) => { const g = { section, from, size: size(section.id) }; from += g.size; return g; })];
}

/** Moves a song so that `to` other songs come before it, into the section you name. */
export const place = (items: SetItem[], from: number, to: number, section?: string): SetItem[] =>
  move(items, from, to).map((i, n) => (n === to ? into(i, section) : i));

/** One step up (-1) or down (1). At the edge of a section the song crosses into the next one. */
export function nudge({ items, sections = [] }: Parts, at: number, step: 1 | -1): SetItem[] {
  const id = items[at].section, near = items[at + step];
  if (near && near.section === id) return move(items, at, at + step);
  const next = sections.findIndex((s) => s.id === id) + step;  // -1 is the songs before any section
  if (next >= sections.length || (next < 0 && !(next === -1 && near))) return items;
  return items.map((i, n) => (n === at ? into(i, sections[next]?.id) : i));
}

/** A new section from song `at` to the end of the section it is in. Past the last song it starts out empty. */
export function startSection({ items, sections = [] }: Parts, at: number, made: SetSection): Parts {
  const old = items[at]?.section, where = at < items.length ? sections.findIndex((s) => s.id === old) + 1 : sections.length;
  return { sections: [...sections.slice(0, where), made, ...sections.slice(where)],
    items: items.map((i, n) => (n >= at && i.section === old ? into(i, made.id) : i)) };
}

/** The section that new songs join: the one you picked, else the last with songs in it, else the first. */
export function landing({ items, sections = [] }: Parts, picked?: string | null): string | undefined {
  if (sections.some((s) => s.id === picked)) return picked!;
  return items.length ? items[items.length - 1].section : sections[0]?.id;
}

/** Takes a section away. Its songs join the one before it. */
export function dropSection({ items, sections = [] }: Parts, id: string): Parts {
  const at = sections.findIndex((s) => s.id === id), rest = sections.filter((s) => s.id !== id);
  return { sections: rest, items: arrange(items.map((i) => (i.section === id ? into(i, sections[at - 1]?.id) : i)), rest) };
}

export function moveSection({ items, sections = [] }: Parts, id: string, step: 1 | -1): Parts {
  const at = sections.findIndex((s) => s.id === id), next = move(sections, at, at + step);
  return { sections: next, items: arrange(items, next) };
}

/** A name nothing else has yet: "Party", then "Party 2". */
export function freeName(wanted: string, taken: string[]): string {
  let name = wanted, n = 2;
  while (taken.includes(name)) name = `${wanted} ${n++}`;
  return name;
}

/** The position in the set of any version of this song, or -1. */
export const findSong = (items: SetItem[], t: Track, byPath: Map<string, Track>) =>
  items.findIndex((i) => i.path === t.path || byPath.get(i.path)?.base === t.base);

/** The version to use in a clean-only set: a copy of the same song known to be clean and on this Mac, or the song itself. */
export const cleanCopy = (t: Track, versions: Map<string, Track[]>): Track =>
  t.label === "clean" ? t : versions.get(t.base)?.find((v) => v.label === "clean" && v.status === "ok") ?? t;

/** The same set with clean versions where you have them. Places, notes, sections and locks stay. */
export const swapClean = (items: SetItem[], byPath: Map<string, Track>, versions: Map<string, Track[]>): SetItem[] => items.map((i) => {
  const t = byPath.get(i.path), c = t && cleanCopy(t, versions);
  return !c || c === t ? i : { ...i, path: c.path, title: c.title, artist: c.artist };
});

/** Seconds each song plays: the usual time, or the whole song when it is shorter. */
export const playTimes = (set: DjSet, byPath: Map<string, Track>) =>
  set.items.map((i) => Math.min(set.seconds, byPath.get(i.path)?.seconds ?? Infinity));

export const duration = (s: number) => {
  const min = Math.round(s / 60);
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`;
};

export const PLAY_TIMES = [45, 60, 75, 90, 120, 150, 180, 240];
export const playTime = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
/** Starting points for a new set: a name for the button, and its sections. */
export const OUTLINES: [string, string[]][] = [
  ["Club night", ["Warm-up", "Build", "Peak", "Closing"]],
  ["House party", ["Arrivals", "Throwbacks", "Main floor", "Last songs"]],
];
