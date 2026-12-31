export type Filters = { text: string; min: string; max: string; key: string };
export type Searchable = {
  path: string; title: string; artist: string; genre: string; file: string; bpm: number; key: string | null; song: string;
};

export const NO_FILTERS: Filters = { text: "", min: "", max: "", key: "" };

/** Lower case, without accents, so "beyonce" finds "Beyoncé". */
export const fold = (s: string) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();

/** What the search box looks through for one track. */
export const searchText = (t: Searchable, crates: string[]) =>
  fold([t.title, t.artist, t.genre, t.file, ...crates].join(" "));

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

/** Every word must appear somewhere, in any order. */
export function filterTracks<T extends Searchable>(tracks: T[], f: Filters, text: Map<string, string>): T[] {
  const words = fold(f.text).split(/\s+/).filter(Boolean);
  return tracks.filter((t) =>
    words.every((w) => text.get(t.path)?.includes(w)) &&
    tempoFit(t.bpm, f.min, f.max) > 0 &&
    (!f.key || keysMatch(f.key, t.key)));
}

/** Keeps the first copy of each song. Tracks arrive with the best copy first. */
export function oneCopyEach<T extends Searchable>(tracks: T[]): T[] {
  const seen = new Set<string>();
  return tracks.filter((t) => !seen.has(t.song) && seen.add(t.song));
}
