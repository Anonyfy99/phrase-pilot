import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";

type Use = { files: number; bytes: number; spare: number; spare_bytes: number };
const size = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.round(b / 1e6)} MB`);
const count = (n: number, one: string) => `${n.toLocaleString()} ${one}${n === 1 ? "" : "s"}`;

/** What the song backups take up, and a way to clear the ones no undo needs. */
export default function Backups({ onClose }: { onClose: () => void }) {
  const [use, setUse] = useState<Use | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  useEffect(() => { invoke<Use>("backups").then(setUse, (e) => setError(String(e))); }, []);
  useEffect(() => {
    const press = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    window.addEventListener("keydown", press, true);
    return () => window.removeEventListener("keydown", press, true);
  }, [onClose]);
  const tidy = () => {
    const before = use!.spare;
    setBusy(true); setError("");
    invoke<Use>("tidy_backups").then((u) => { setUse(u); setDone(`Moved ${count(before, "backup")} to the Trash.`); }, (e) => setError(String(e))).finally(() => setBusy(false));
  };
  return (
    <div className="shade dim" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette dialog" role="dialog" aria-label="Song backups">
        <h2>Song backups</h2>
        {!use && !error && <p>Checking…</p>}
        {use && <>
          <p>{use.files ? `${count(use.files, "backup")}, ${size(use.bytes)} at most. Each is a song as it was before Phrase Pilot added cues.` : "There are no backups yet. One is made each time cues are added to a song."}</p>
          {use.files > 0 && <p>{use.spare ? `${count(use.spare, "backup")} (${size(use.spare_bytes)}) ${use.spare === 1 ? "is" : "are"} no longer needed, because you took those cues out again.` : "All of them are still needed to undo cues, so there is nothing to clear."}</p>}
        </>}
        {done && <p role="status">{done}</p>}
        {error && <p className="error">{error}</p>}
        <div className="actions">
          {!!use?.spare && <button disabled={busy} onClick={tidy}>{busy ? "Moving…" : `Move ${use.spare} to the Trash`}</button>}
          <button className="action" autoFocus onClick={onClose}>Done</button>
        </div>
      </div>
    </div>
  );
}
