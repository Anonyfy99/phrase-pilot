import { Fragment, useEffect, useRef, useState, type MouseEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import CueReview from "./CueReview";
import PlanSet from "./PlanSet";
import { reorder, tally, type Shape } from "./order";
import { duration, move, playTimes } from "./sets";
import { bpmText, compare, percent } from "./mix";
import { Energy, EnergyShift, Icon, level, openMenu } from "./ui";
import type { Player } from "./player";
import type { AiState, Analysis, DjSet, Draft, SetItem, Track } from "./types";

const PLAY_TIMES = [45, 60, 75, 90, 120, 150, 180, 240];
/** Hours and minutes. */
const clock = (s: number) => `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, "0")}`;

/** One set: its running order, how each song leads to the next, and export to Serato. */
export default function SetView({ set, byPath, selected, onSelect, onChange, onUndo, onDelete, flush, draft, onAsk, ai, onAi, onMenu, player, theme, onAnalyses, onReload, onReviewing }: {
  set: DjSet; byPath: Map<string, Track>; selected: string | null; onSelect: (path: string) => void;
  onChange: (patch: Partial<DjSet>) => void; onUndo: (() => void) | null; onDelete: () => void;
  flush: () => Promise<void>;
  draft?: Draft; onAsk: (prompt: string) => Promise<true | undefined>; ai: AiState; onAi: (to: AiState["connected"]) => void;
  onMenu: (e: MouseEvent, t: Track) => void; player: Player;
  theme: string; onAnalyses: (found: Record<string, Analysis>) => void; onReload: () => void; onReviewing: (on: boolean) => void;
}) {
  const [asking, setAsking] = useState<"export" | "delete" | null>(null);
  const [cueing, setCueing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { onReviewing(cueing); return () => onReviewing(false); }, [cueing, onReviewing]);

  const { items } = set;
  const put = (next: SetItem[]) => { setMessage(""); setAsking(null); onChange({ items: next }); };
  const times = playTimes(set, byPath);
  const total = times.reduce((a, b) => a + b, 0);
  const tracks = items.map((i) => byPath.get(i.path));
  const steps = tracks.map((t, i) => (i && t && tracks[i - 1] ? compare(tracks[i - 1]!, t) : null));
  const hard = steps.filter((s) => s?.cut).length;
  const bare = tracks.filter((t) => t?.status === "ok" && !t.cues).length;
  const away = tracks.filter((t) => t?.status !== "ok").length;

  /** Runs on this Mac and costs nothing. */
  const smooth = (shape: Shape) => {
    const order = reorder(tracks, shape);
    setError("");
    if (order.every((from, to) => from === to)) { setMessage("This order is already as smooth as Phrase Pilot can make it."); return; }
    const was = tally(tracks), now = tally(order.map((i) => tracks[i]));
    put(order.map((i) => items[i]));
    setMessage(`Reordered. Tempo cuts ${was.cuts} → ${now.cuts}, key clashes ${was.clashes} → ${now.clashes}.` +
      (items.some((i) => i.note) ? " Notes moved with their songs, so check any about the song before." : "") + " Undo brings the old order back.");
    box.current?.scrollTo({ top: 0 });
  };

  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (cueing || e.metaKey || e.ctrlKey || !(e.target === document.body || (e.target instanceof Element && e.target === box.current))) return;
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

  if (cueing) return <CueReview set={set} byPath={byPath} player={player} theme={theme} onAnalyses={onAnalyses}
    onClose={() => setCueing(false)} onWritten={onReload} />;

  let clockAt = 0;
  const starts = times.map((t) => { const at = clockAt; clockAt += t; return at; });
  return (
    <>
      <div className="set-head">
        <div className="set-title">
          <input className="set-name" aria-label="Set name" key={set.name} defaultValue={set.name} maxLength={80}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
            onBlur={(e) => {
              const name = e.currentTarget.value.trim();
              if (!name) e.currentTarget.value = set.name; else if (name !== set.name) onChange({ name });
            }} />
          <button disabled={!onUndo} title="⌘Z" onClick={() => { setMessage(""); onUndo?.(); }}>Undo</button>
          <button disabled={items.length < 3 || !!draft?.since} title={items.length < 3 ? "Needs at least 3 songs" : "Find a smoother running order. Runs on this Mac, no key needed."}
            onClick={(e) => openMenu(e, () => [
              { head: "Smoother transitions" },
              { label: "Keep the energy curve", run: () => smooth("shape") },
              { label: "Build to a peak (can change song 1)", run: () => smooth("build") },
              { label: "Best tempo and key flow only", run: () => smooth("smooth") }])}>Reorder</button>
          <button disabled={busy || !items.length} onClick={() => setAsking("export")}>{busy ? "Exporting…" : "Export to Serato"}</button>
          <button className="icon-button" aria-label="More set actions" onClick={(e) => openMenu(e, () => [
            { label: "Delete set…", danger: true, run: () => setAsking("delete") }])}><Icon name="more" /></button>
        </div>
        <p className="facts-line">
          <span><b>{items.length}</b> song{items.length !== 1 && "s"}</span><span>about <b>{duration(total)}</b></span>
          <label>playing <select aria-label="Usual play time per song" value={set.seconds} onChange={(e) => onChange({ seconds: Number(e.target.value) })}>
            {[...new Set([...PLAY_TIMES, set.seconds])].sort((x, y) => x - y).map((s) =>
              <option key={s} value={s}>{Math.floor(s / 60)}:{String(s % 60).padStart(2, "0")}</option>)}
          </select> of each</label>
          {hard > 0 && <span className="warn">{hard} cut{hard > 1 && "s"} over 6% tempo change</span>}
          {away > 0 && <span className="error">{away} not on this Mac</span>}
        </p>
        {items.length > 0 && <button className="cue-bar" onClick={() => { setMessage(""); setAsking(null); setCueing(true); }}>
          <Icon name="flag" /><b>Add hot cues to this set</b>
          <span>{bare ? `${bare} of ${items.length} song${items.length === 1 ? " has" : "s have"} none. ` : ""}You review them first</span><Icon name="chevron" /></button>}
        <PlanSet draft={draft} onAsk={onAsk} ai={ai} onAi={onAi} empty={!items.length} />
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
              <button className="danger" onClick={onDelete}>Delete set</button>
              <button onClick={() => setAsking(null)}>Cancel</button>
            </div>
          </div>
        )}
        {message && <p className="quiet" role="status">{message}</p>}
        {error && <p className="error">{error}</p>}
        {items.length > 1 && <Curve items={items} tracks={tracks} times={times} selected={selected} onSelect={(p) => {
          onSelect(p); requestAnimationFrame(() => box.current?.querySelector(".set-row.on")?.scrollIntoView({ block: "center" })); }} />}
      </div>

      <div className="list set-list" ref={box} tabIndex={0} aria-label={`Songs in ${set.name}`}>
        {!items.length && <div className="empty"><p>This set is empty.</p><p>Describe it above, drag songs onto it in the sidebar, or select a song in the library and press Enter.</p></div>}
        {items.map((item, i) => {
          const t = tracks[i], step = steps[i], playing = player.playing && player.path === item.path;
          const line = drag && drag.to !== drag.from && (drag.to > drag.from ? i === drag.to + 1 : i === drag.to);
          return (
            <Fragment key={item.path}>
              {step && <p className={`step ${step.cut ? "cut" : ""}`} title={step.how}><b>{step.technique}</b>
                <span className={step.tempo.fit}>{percent(step.tempo.delta)}{step.tempo.times === 2 ? " half-time" : step.tempo.times === 0.5 ? " double-time" : ""}</span>
                <span className={step.key.fit}>{step.key.name}</span><EnergyShift from={tracks[i - 1]?.energy ?? null} to={t?.energy ?? null} /></p>}
              <div className={`set-row ${item.path === selected ? "on" : ""} ${drag?.from === i ? "dragging" : ""} ${line ? "drop" : ""} ${drag && drag.to > drag.from && drag.to === i && i === items.length - 1 ? "drop-end" : ""}`}
                onClick={() => { onSelect(item.path); }} onDoubleClick={() => t?.status === "ok" && player.play(item.path)}
                onContextMenu={(e) => { onSelect(item.path); if (t) onMenu(e, t); }}>
                <span className="grip" title="Drag to move, or use Option with the arrow keys" aria-hidden="true"
                  onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); setDrag({ from: i, to: i }); }}
                  onPointerMove={(e) => drag && setDrag({ from: drag.from, to: place(e.clientY, drag.from) })}
                  onPointerUp={() => { if (drag && drag.to !== drag.from) put(move(items, drag.from, drag.to)); setDrag(null); }}
                  onPointerCancel={() => setDrag(null)}>⠿</span>
                <span className="when" title="Hours and minutes into the set">{clock(starts[i])}</span>
                <span className="what">
                  <button className="song" onClick={() => onSelect(item.path)}>{playing && <Icon name="play" />}{item.title}</button>
                  <small>{item.artist}{t?.status === "cloud" ? " · iCloud only" : t?.status === "missing" ? " · file missing" : !t ? " · not in your library" : ""}</small>
                </span>
                <Note value={item.note} onSave={(note) => put(items.map((x, j) => (j === i ? { ...x, note } : x)))} />
                <span className="n">{t ? bpmText(t.bpm) : "–"}</span>
                <span className="n">{t?.key ?? "–"}</span>
                <Energy value={t?.energy ?? null} />
                <button className="icon-button x" aria-label={`Take ${item.title} out of the set`} title="Take out (Delete)"
                  onClick={(e) => { e.stopPropagation(); put(items.filter((_, j) => j !== i)); }}><Icon name="x" /></button>
              </div>
            </Fragment>
          );
        })}
      </div>
    </>
  );
}

/** The set from start to end: a bar of energy for every song, and its tempo below. Songs without a value leave a gap. */
function Curve({ items, tracks, times, selected, onSelect }: {
  items: SetItem[]; tracks: (Track | undefined)[]; times: number[]; selected: string | null; onSelect: (path: string) => void;
}) {
  const bpms = tracks.map((t) => t?.bpm || 0), known = bpms.filter(Boolean);
  const [low, high] = [Math.min(...known) - 4, Math.max(...known) + 4];
  const total = times.reduce((a, b) => a + b, 0) || 1;
  return (
    <div className="curve" role="group" aria-label="Energy and tempo through the set">
      <span className="axis" title="Estimated from the sound">Energy est.</span>
      <div className="lane">
        {items.map((item, i) => {
          const t = tracks[i], e = t?.energy;
          return (
            <button key={item.path} style={{ flex: times[i] / total }} className={item.path === selected ? "on" : ""} aria-label={`${item.title}, energy ${e ?? "unknown"}`}
              title={`${item.title}\nEnergy ${e ?? "not measured"}, ${t?.bpm ? `${bpmText(t.bpm)} BPM` : "tempo missing"}, ${t?.key ?? "key missing"}`} onClick={() => onSelect(item.path)}>
              {e && <i className={level(e)} style={{ height: `${e * 10}%` }} />}
            </button>
          );
        })}
      </div>
      {known.length > 1 && <><span className="axis">Tempo<small>{bpmText(Math.min(...known))} to {bpmText(Math.max(...known))}</small></span>
        <div className="lane tempo-lane">
          {items.map((item, i) => <span key={item.path} style={{ flex: times[i] / total }} className={steps(bpms, i) ? "jump" : ""}>
            {bpms[i] > 0 && <i style={{ bottom: `${(bpms[i] - low) / (high - low) * 100}%` }} />}</span>)}
        </div></>}
    </div>
  );
}
const steps = (bpms: number[], i: number) => i > 0 && compare({ bpm: bpms[i - 1], key: null, energy: null }, { bpm: bpms[i], key: null, energy: null }).cut;

function Note({ value, onSave }: { value: string; onSave: (note: string) => void }) {
  const [open, setOpen] = useState(false);
  const cancelled = useRef(false);
  if (!open) return <button className={`set-note ${value ? "" : "blank"}`} onClick={(e) => { e.stopPropagation(); cancelled.current = false; setOpen(true); }}><span>{value || "Add note"}</span></button>;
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
