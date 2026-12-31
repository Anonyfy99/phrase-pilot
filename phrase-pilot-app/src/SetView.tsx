import { Fragment, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import AskClaude from "./AskClaude";
import { change, duration, move, playTimes } from "./sets";
import type { DjSet, Draft, SetItem, Track } from "./types";

const PLAY_TIMES = [45, 60, 75, 90, 120, 150, 180, 240];
const clock = (s: number) => `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, "0")}`;

/** One set: its running order, how each song leads to the next, and export to Serato. */
export default function SetView({ set, byPath, selected, onSelect, onChange, onUndo, onDelete, flush, draft, onAsk, hasKey, onKey }: {
  set: DjSet; byPath: Map<string, Track>; selected: string | null; onSelect: (path: string) => void;
  onChange: (patch: Partial<DjSet>) => void; onUndo: (() => void) | null; onDelete: () => void;
  flush: () => Promise<void>;
  draft?: Draft; onAsk: (prompt: string) => Promise<true | undefined>; hasKey: boolean; onKey: (has: boolean) => void;
}) {
  const [asking, setAsking] = useState<"export" | "delete" | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);

  const { items } = set;
  const put = (next: SetItem[]) => { setMessage(""); setAsking(null); onChange({ items: next }); };
  const times = playTimes(set, byPath);
  const total = times.reduce((a, b) => a + b, 0);
  const tracks = items.map((i) => byPath.get(i.path));
  const steps = tracks.map((t, i) => (i && t && tracks[i - 1] ? change(tracks[i - 1]!, t) : null));
  const hard = steps.filter((s) => s?.level === "Hard switch").length;
  const away = tracks.filter((t) => t?.status !== "ok").length;

  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || !(e.target === document.body || (e.target instanceof Element && e.target === box.current))) return;
      const at = items.findIndex((i) => i.path === selected);
      const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
      if (step) {
        e.preventDefault();
        const next = at < 0 ? 0 : Math.min(items.length - 1, Math.max(0, at + step));
        if (!items.length) return;
        if (e.altKey) { if (at >= 0 && next !== at) put(move(items, at, next)); } else onSelect(items[next].path);
        box.current!.focus({ preventScroll: true });
        requestAnimationFrame(() => box.current?.querySelector(".set-row.on")?.scrollIntoView({ block: "nearest" }));
      } else if ((e.key === "Backspace" || e.key === "Delete") && at >= 0) {
        e.preventDefault();
        put(items.filter((_, i) => i !== at));
        const near = items[at + 1] ?? items[at - 1];
        if (near) onSelect(near.path);
      }
    };
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  });

  /** Where the pointer is in the list: the number of other songs whose middle is above it. */
  const place = (y: number, from: number) => {
    const rows = [...box.current!.querySelectorAll<HTMLElement>(".set-row")];
    const r = box.current!.getBoundingClientRect();
    if (y < r.top + 40) box.current!.scrollTop -= 14;
    if (y > r.bottom - 40) box.current!.scrollTop += 14;
    return rows.filter((el, i) => { const b = el.getBoundingClientRect(); return i !== from && b.top + b.height / 2 < y; }).length;
  };

  const exportSet = async () => {
    setBusy(true); setError(""); setMessage(""); setAsking(null);
    try {
      await flush();
      const r = await invoke<{ name: string; count: number; skipped: string[] }>("export_set", { id: set.id });
      setMessage(`Added to Serato as the crate “${r.name}” with ${r.count} song${r.count === 1 ? "" : "s"}. Open Serato to see it.` +
        (r.skipped.length ? ` Left out because they’re no longer in your library: ${r.skipped.join(", ")}.` : ""));
    } catch (e) { setError(String(e)); } finally { setBusy(false); }
  };

  return (
    <>
      <div className="set-head">
        <input className="set-name" aria-label="Set name" key={set.name} defaultValue={set.name} maxLength={80}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          onBlur={(e) => {
            const name = e.currentTarget.value.trim();
            if (!name) e.currentTarget.value = set.name; else if (name !== set.name) onChange({ name });
          }} />
        <p className="facts-line">
          <span><b>{items.length}</b> song{items.length !== 1 && "s"}, about <b>{duration(total)}</b></span>
          <label>at <select aria-label="Usual play time per song" value={set.seconds} onChange={(e) => onChange({ seconds: Number(e.target.value) })}>
            {[...new Set([...PLAY_TIMES, set.seconds])].sort((a, b) => a - b).map((s) =>
              <option key={s} value={s}>{Math.floor(s / 60)}:{String(s % 60).padStart(2, "0")}</option>)}
          </select> a song</label>
          {hard > 0 && <span>{hard} hard switch{hard > 1 && "es"}</span>}
          {away > 0 && <span className="error">{away} not on this Mac</span>}
        </p>
        <AskClaude draft={draft} onAsk={onAsk} hasKey={hasKey} onKey={onKey} empty={!items.length} />
        <div className="actions">
          <button className="action" disabled={busy || !items.length} onClick={() => setAsking("export")}>
            {busy ? "Exporting…" : "Export to Serato"}</button>
          <button className="link" disabled={!onUndo} onClick={() => { setMessage(""); onUndo?.(); }}>Undo</button>
          <button className="link" onClick={() => setAsking("delete")}>Delete set</button>
        </div>
        {asking === "export" && (
          <div className="note">
            This adds a new crate called “{set.name}” to Serato, in this order. Your other crates stay as they are. Serato has to be closed.
            {away > 0 && ` ${away} of these songs won’t play until ${away > 1 ? "they are" : "it is"} back on this Mac.`}
            <div className="actions">
              <button className="action" onClick={exportSet}>Add crate</button>
              <button onClick={() => setAsking(null)}>Cancel</button>
            </div>
          </div>
        )}
        {asking === "delete" && (
          <div className="note">
            Delete “{set.name}”? Crates you already exported stay in Serato.
            <div className="actions">
              <button className="action" onClick={onDelete}>Delete set</button>
              <button onClick={() => setAsking(null)}>Cancel</button>
            </div>
          </div>
        )}
        {message && <p className="hint">{message}</p>}
        {error && <p className="error">{error}</p>}
      </div>

      <div className="list set-list" ref={box} tabIndex={0} aria-label={`Songs in ${set.name}`}>
        {!items.length && <div className="empty">This set is empty. Ask Claude for a first version, or open a crate, pick a song and press Enter to add it.</div>}
        {items.map((item, i) => {
          const t = tracks[i], step = steps[i];
          const start = times.slice(0, i).reduce((a, b) => a + b, 0);
          const line = drag && drag.to !== drag.from && (drag.to > drag.from ? i === drag.to + 1 : i === drag.to);
          return (
            <Fragment key={item.path}>
              {step && <p className={`step ${step.level === "Hard switch" ? "hard" : ""}`}><b>{step.level}</b> {step.notes.join(" · ")}</p>}
              <div className={`set-row ${item.path === selected ? "on" : ""} ${drag?.from === i ? "dragging" : ""} ${line ? "drop" : ""} ${drag && drag.to > drag.from && drag.to === i && i === items.length - 1 ? "drop-end" : ""}`}
                onClick={() => { onSelect(item.path); }}>
                <span className="grip" title="Drag to move, or use Option with the arrow keys" aria-hidden="true"
                  onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); setDrag({ from: i, to: i }); }}
                  onPointerMove={(e) => drag && setDrag({ from: drag.from, to: place(e.clientY, drag.from) })}
                  onPointerUp={() => { if (drag && drag.to !== drag.from) put(move(items, drag.from, drag.to)); setDrag(null); }}
                  onPointerCancel={() => setDrag(null)}>⠿</span>
                <span className="when">{clock(start)}</span>
                <span className="what">
                  <button className="song" onClick={() => onSelect(item.path)}>{item.title}</button>
                  <small>{item.artist}{t?.status === "cloud" ? " · iCloud only" : t?.status === "missing" ? " · file missing" : !t ? " · not in your library" : ""}</small>
                  <Note value={item.note} onSave={(note) => put(items.map((x, j) => (j === i ? { ...x, note } : x)))} />
                </span>
                <span className="col-bpm">{t && t.bpm > 0 ? t.bpm.toFixed(t.bpm % 1 ? 1 : 0) : "–"}</span>
                <span className="col-key">{t?.key ?? "–"}</span>
                <span className="col-energy" title="Energy, 1 to 10">{t?.energy ?? "–"}</span>
                <button className="x" aria-label={`Take ${item.title} out of the set`}
                  onClick={(e) => { e.stopPropagation(); put(items.filter((_, j) => j !== i)); }}>×</button>
              </div>
            </Fragment>
          );
        })}
      </div>
    </>
  );
}

function Note({ value, onSave }: { value: string; onSave: (note: string) => void }) {
  const [open, setOpen] = useState(false);
  const cancelled = useRef(false);
  if (!open) return <button className={`set-note ${value ? "" : "blank"}`} onClick={(e) => { e.stopPropagation(); cancelled.current = false; setOpen(true); }}>{value || "Add note"}</button>;
  return (
    <input className="set-note" autoFocus aria-label="Transition note" placeholder="How to bring it in" defaultValue={value} maxLength={200}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === "Escape") cancelled.current = true;
        if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
      }}
      onBlur={(e) => {
        const note = e.currentTarget.value.trim();
        setOpen(false);
        if (!cancelled.current && note !== value) onSave(note);
      }} />
  );
}
