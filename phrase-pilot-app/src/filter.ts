export type Filters = {
  text: string; min: string; max: string; key: string;
  /** Lowest and highest energy, 1 to 10; 0 means no limit. */
  energy: [number, number]; cues: "" | "yes" | "no";
  /** "2016", "2010s", or "none" for files without a year. */
  year: string;
  version: "" | "clean" | "dirty" | "unknown"; plays: "" | "proven" | "some" | "none";
};
/** Sessions a song has to be played in to count as one you rely on. */
export const PROVEN = 3;
export type Searchable = {
  path: string; title: string; artist: string; genre: string; file: string; bpm: number; key: string | null; song: string;
  energy: number | null; cues: number; year?: string; label?: string; plays?: number;
};

export const NO_FILTERS: Filters = { text: "", min: "", max: "", key: "", energy: [0, 0], cues: "", year: "", version: "", plays: "" };

/** The year in the file, or null. 1970 is what software writes when it doesn't know. */
export function yearOf({ year }: { year?: string }): number | null {
  const y = Number(/^\d{4}/.exec(year ?? "")?.[0] ?? 0);
  return y >= 1900 && y <= new Date().getFullYear() + 1 && y !== 1970 ? y : null;
}
export const decade = (y: number) => `${Math.floor(y / 10) * 10}s`;

/** Lower case, without accents, so "beyonce" finds "Beyoncé". */
export const fold = (s: string) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();

/** What the search box looks through for one track. */
export const searchText = (t: Searchable, crates: string[]) =>
{
  const y = yearOf(t);
  return fold([t.title, t.artist, t.genre, t.file, ...crates, ...(y ? [y, decade(y)] : [])].join(" "));
};
const splitWords = (s: string) => fold(s).split(/\s+/).filter(Boolean);
/** How one typed word is looked for. "2010" means that year, not the whole 2010s. */
const finder = (w: string): ((text: string) => boolean) => {
  if (!/^(19|20)\d\d$/.test(w)) return (text) => text.includes(w);
  const year = new RegExp(`${w}(?!s)`);
  return (text) => year.test(text);
};

/** Letters to change, add, drop or swap to turn one word into the other, or `most` + 1 when it takes more. */
function typos(a: string, b: string, most: number): number {
  if (Math.abs(a.length - b.length) > most) return most + 1;
  let older: number[] = [], old = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(old[j] + 1, row[j - 1] + 1, old[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], older[j - 2] + 1);
    }
    if (Math.min(...row) > most) return most + 1;
    older = old; old = row;
  }
  return old[b.length];
}

const vocabulary = new WeakMap<Map<string, string>, string[]>();
/** Songs whose words are nearly what was typed, or null when something matches exactly (or nothing was typed). */
export function nearMatches(typed: string, text: Map<string, string>): Set<string> | null {
  const words = splitWords(typed), all = [...text];
  if (!words.length || all.some(([, t]) => words.every((w) => finder(w)(t)))) return null;
  let known = vocabulary.get(text);
  if (!known) { known = [...new Set(all.flatMap(([, t]) => t.split(/[^\p{L}\p{N}]+/u)))].filter((w) => w.length > 2); vocabulary.set(text, known); }
  const close = (w: string): string[] => {
    if (w.length < 4 || /^\d+s?$/.test(w)) return [];
    const most = w.length >= 8 ? 2 : 1;
    let least = most, found: string[] = [];
    for (const k of known) {
      const d = Math.min(typos(w, k, least), w.length >= 5 && k.length > w.length ? typos(w, k.slice(0, w.length), least) : Infinity);
      if (d < least) { least = d; found = [k]; } else if (d === least) found.push(k);
    }
    return found;
  };
  const search = (options: ((t: string) => boolean)[]) => new Set(all.filter(([, t]) => options.every((o) => o(t))).map(([p]) => p));
  const near = words.map((w) => { const c = close(w); return (t: string) => c.some((k) => t.includes(k)); });
  const strange = words.map((w) => !all.some(([, t]) => finder(w)(t)));
  const first = search(words.map((w, i) => (strange[i] ? near[i] : finder(w))));  // change only the words nothing has
  return first.size ? first : search(words.map((w, i) => (t) => finder(w)(t) || near[i](t)));
}

export const fitsYear = (t: { year?: string }, want: string) => {
  if (!want) return true;
  const y = yearOf(t);
  return want === "none" ? y === null : y !== null && (want.endsWith("s") ? decade(y) === want : String(y) === want);
};

/** 1, 2 (tagged at half speed), 0.5 (tagged at double speed), or 0 when the tempo is outside the range. */
export function tempoFit(bpm: number, min: string, max: string): number {
  const [low, high] = [parseFloat(min) || 0, parseFloat(max) || Infinity];
  if (!low && high === Infinity) return 1;
  if (bpm <= 0) return 0;
  // with only one limit, half and double time would let nearly everything through
  const speeds = low && high < Infinity ? [1, 2, 0.5] : [1];
  return speeds.find((m) => bpm * m >= low && bpm * m <= high) ?? 0;
}

export function keysMatch(a: string, b: string | null) {
  if (!b) return false;
  const [na, nb] = [parseInt(a), parseInt(b)];
  if (na === nb) return true;
  const step = Math.min((na - nb + 12) % 12, (nb - na + 12) % 12);
  return step === 1 && a.slice(-1) === b.slice(-1);
}

/** Every word must appear somewhere, in any order. `near` replaces that test when only near matches were found. */
export function filterTracks<T extends Searchable>(tracks: T[], f: Filters, text: Map<string, string>, near: Set<string> | null = null): T[] {
  const words = splitWords(f.text).map(finder);
  return tracks.filter((t) =>
    (near ? near.has(t.path) : words.every((has) => has(text.get(t.path) ?? ""))) &&
    fitsYear(t, f.year) &&
    (!f.version || (t.label || "unknown") === f.version) &&
    (!f.plays || (f.plays === "none" ? !t.plays : (t.plays ?? 0) >= (f.plays === "proven" ? PROVEN : 1))) &&
    tempoFit(t.bpm, f.min, f.max) > 0 &&
    (!f.key || keysMatch(f.key, t.key)) &&
    (!f.energy[0] || (t.energy !== null && t.energy >= f.energy[0] && t.energy <= f.energy[1])) &&
    (!f.cues || (f.cues === "yes") === t.cues > 0));
}

/** Keeps the first copy of each song. Tracks arrive with the best copy first. */
export function oneCopyEach<T extends Searchable>(tracks: T[]): T[] {
  const seen = new Set<string>();
  return tracks.filter((t) => !seen.has(t.song) && seen.add(t.song));
}

export const anyFilter = (f: Filters) => !!(f.text || f.min || f.max || f.key || f.energy[0] || f.cues || f.year || f.version || f.plays);

/** Stands for the songs that are in none of your crates. */
export const NO_CRATE = "In no crate";
export type Crate = { label: string; name: string; real: boolean; children: Crate[] };

/** Turns "Parties / Starters" into nested crates. A parent that isn't a crate itself is only a folder. */
export function crateTree(names: string[]): Crate[] {
  const top: Crate[] = [];
  for (const name of names) {
    let level = top, path = "";
    for (const label of name.split(" / ")) {
      path = path ? `${path} / ${label}` : label;
      let node = level.find((c) => c.name === path);
      if (!node) { node = { label, name: path, real: false, children: [] }; level.push(node); }
      node.real ||= path === name;
      level = node.children;
    }
  }
  return top;
}
