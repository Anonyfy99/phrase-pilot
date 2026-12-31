export type Cue = [name: string, ms: number];
export type Analysis = { bpm: number; bar_ms: number; cues: Cue[] };
export type Track = {
  path: string; title: string; artist: string; genre: string; bpm: number; key: string | null;
  seconds: number | null; status: "ok" | "cloud" | "missing"; analysis: Analysis | null;
  song: string; base: string; energy: number | null; cues: number; file: string;
};
/** Title and artist are kept too, so a set still reads well if a song leaves the library. */
export type SetItem = { path: string; title: string; artist: string; note: string };
/** `seconds` is how long you usually play each song. */
export type DjSet = { id: string; name: string; created: number; seconds: number; items: SetItem[] };
/** What Claude is doing, or last did, for one set. */
export type Draft = { since: number | null; message: string; error: string };
