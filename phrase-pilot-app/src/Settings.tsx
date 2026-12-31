import { useEffect, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Connect } from "./PlanSet";
import { DENSITIES } from "./TrackTable";
import { playTime, PLAY_TIMES } from "./sets";
import { ENOUGH } from "./rating";
import { Dialog } from "./ui";
import type { AiState } from "./types";

export type Theme = "dark" | "light" | "system";
const THEMES: [Theme, string][] = [["dark", "Dark"], ["light", "Light"], ["system", "Follow macOS"]];
const Row = ({ label, children }: { label: string; children: ReactNode }) => <div className="setting"><span>{label}</span><div>{children}</div></div>;

export default function Settings({ onClose, theme, onTheme, height, onHeight, allCopies, onAllCopies, seconds, onSeconds, clean, onClean, rated, onRate, ai, onAi }: {
  onClose: () => void; theme: Theme; onTheme: (t: Theme) => void; height: number; onHeight: (h: number) => void;
  allCopies: boolean; onAllCopies: (on: boolean) => void; seconds: number; onSeconds: (s: number) => void;
  clean: boolean; onClean: (on: boolean) => void; rated: number; onRate: () => void;
  ai: AiState; onAi: (to: AiState["connected"]) => void;
}) {
  const [connecting, setConnecting] = useState(false);
  return (
    <Dialog title="Settings" onClose={onClose}>
      <Row label="Theme"><select aria-label="Theme" value={theme} onChange={(e) => onTheme(e.target.value as Theme)}>
        {THEMES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Row>
      <Row label="Song list"><select aria-label="Row height" value={height} onChange={(e) => onHeight(Number(e.target.value))}>
        {DENSITIES.map(([label, h]) => <option key={h} value={h}>{label} rows</option>)}</select>
        <label><input type="checkbox" checked={allCopies} onChange={(e) => onAllCopies(e.target.checked)} />Show every copy of a song</label></Row>
      <Row label="New sets"><label>Each song plays for <select aria-label="Usual play time in new sets" value={seconds} onChange={(e) => onSeconds(Number(e.target.value))}>
        {PLAY_TIMES.map((s) => <option key={s} value={s}>{playTime(s)}</option>)}</select></label>
        <label><input type="checkbox" checked={clean} onChange={(e) => onClean(e.target.checked)} />Clean songs only</label></Row>
      <Row label="Energy"><p>{rated ? `You’ve rated ${rated} of ${ENOUGH} songs. ` : "Estimated from the sound, and often too low for sparse songs. "}Rating {ENOUGH} by ear shows how far off the estimate is.</p>
        <button onClick={onRate}>Rate songs</button></Row>
      <Row label="AI service">{connecting ? <Connect ai={ai} onClose={() => setConnecting(false)} onAi={(to) => { setConnecting(false); onAi(to); }} />
        : <p>{ai.connected ? `${ai.connected.name}, using ${ai.connected.model}. ` : "None. Planning sets with AI needs your own API key. "}
          <button className="link" disabled={!ai.providers.length} onClick={() => setConnecting(true)}>{ai.connected ? "Change" : "Connect a key"}</button></p>}</Row>
      <Row label="Song backups"><Backups /></Row>
      <Row label="Folder access"><p>macOS decides which folders Phrase Pilot can open. To change that, open System Settings, then Privacy & Security, then Files & Folders.</p></Row>
    </Dialog>
  );
}

type Use = { files: number; bytes: number; spare: number; spare_bytes: number };
const size = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.round(b / 1e6)} MB`);
const count = (n: number, one: string) => `${n.toLocaleString()} ${one}${n === 1 ? "" : "s"}`;

/** What the song backups take up, and a way to clear the ones no undo needs. */
function Backups() {
  const [use, setUse] = useState<Use | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  useEffect(() => { invoke<Use>("backups").then(setUse, (e) => setError(String(e))); }, []);
  const tidy = () => {
    const before = use!.spare;
    setBusy(true); setError("");
    invoke<Use>("tidy_backups").then((u) => { setUse(u); setDone(`Moved ${count(before, "backup")} to the Trash.`); }, (e) => setError(String(e))).finally(() => setBusy(false));
  };
  return <>
    {!use && !error && <p>Checking…</p>}
    {use && <p>{!use.files ? "None yet. One is made each time cues are added to a song."
      : `${count(use.files, "backup")}, ${size(use.bytes)} at most. Each is a song as it was before Phrase Pilot added cues. ` + (use.spare
        ? `${count(use.spare, "backup")} (${size(use.spare_bytes)}) ${use.spare === 1 ? "is" : "are"} no longer needed, because you took those cues out again.`
        : "All of them are still needed to undo cues, so there is nothing to clear.")}</p>}
    {!!use?.spare && <button disabled={busy} onClick={tidy}>{busy ? "Moving…" : `Move ${use.spare} to the Trash`}</button>}
    {done && <p role="status">{done}</p>}
    {error && <p className="error">{error}</p>}
  </>;
}

/** Everything the keyboard can do. */
export const Shortcuts = ({ all }: { all?: boolean }) => (
  <dl className="keys"><dt>↑ ↓</dt><dd>Move through songs</dd><dt>Space</dt><dd>Play or pause</dd><dt>1 to 8</dt><dd>Play from a hot cue</dd><dt>↩</dt><dd>Add to the set</dd>
    <dt>C</dt><dd>Compare the list with a song</dd><dt>⌘K</dt><dd>Find anything</dd>
    {all && <><dt>⌘F or /</dt><dd>Search songs</dd><dt>⌘N, ⌘D</dt><dd>New set, duplicate the set</dd><dt>⌥↑ ⌥↓</dt><dd>Move a song in a set, also into the next section</dd>
      <dt>L</dt><dd>Lock a song in a set, or unlock it</dd><dt>Delete</dt><dd>Take a song out of a set</dd><dt>⌘Z</dt><dd>Undo the last change to a set</dd>
      <dt>⌘B, ⌘I</dt><dd>Show or hide the sidebar and the song panel</dd><dt>⌘1, ⌘2</dt><dd>All songs, Live in Serato</dd><dt>⌘R</dt><dd>Read the library again</dd><dt>⌘,</dt><dd>Settings</dd></>}</dl>
);
