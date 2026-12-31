export type Cue = [name: string, ms: number];
export type Analysis = { bpm: number; bar_ms: number; cues: Cue[] };
export type Track = {
  path: string; title: string; artist: string; album: string; genre: string; year: string; bpm: number; key: string | null;
  seconds: number | null; status: "ok" | "cloud" | "missing"; analysis: Analysis | null; added: number | null;
  song: string; base: string; energy: number | null; cues: number; file: string;
};
/** `damaged`: crates that couldn’t be read, by name. */
export type Library = { tracks: Track[]; crates: Record<string, string[]>; damaged: string[] };
/** One possible next song. The list comes best first. */
export type Match = { path: string; crates: string[] };
export type HotCue = { pad: number; ms: number; name: string; color: string };
export type Info = {
  matches: Match[]; existing: HotCue[]; tag_error: string | null; can_undo: boolean; added: number[];
};
/** One song's saved hot cues. `added`: Phrase Pilot put cues in. `batch`: the whole-set run that did. */
export type CueState = { path: string; existing: HotCue[]; problem: string | null; added: boolean; batch: string | null };
export type Deck = {
  id: number; path: string; title: string; artist: string; bpm: number; key: string; deck: string; played: boolean;
};
export type LiveState = { running: boolean; decks: Deck[] };
/** Title and artist are kept too, so a set still reads well if a song leaves the library. */
/** `section` is the id of the section it plays in; `lock` keeps it where it is when the order is changed for you. */
export type SetItem = { path: string; title: string; artist: string; note: string; section?: string; lock?: boolean };
export type SetSection = { id: string; name: string };
/** `seconds` is how long you usually play each song. */
export type DjSet = { id: string; name: string; created: number; seconds: number; items: SetItem[]; sections?: SetSection[] };
export type AiModel = { id: string; name: string; price: [number, number] | null };
/** The AI service connected for planning sets, and the ones to choose from. */
export type AiState = {
  connected: { provider: string; name: string; model: string } | null;
  providers: { id: string; name: string; starts: string[]; keys: string | null }[];
};
/** What the AI is doing, or last did, for one set. */
export type Draft = { since: number | null; message: string; error: string };
