import { Fragment, useEffect, useRef, useState, type MouseEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import CueReview from "./CueReview";
import PlanSet from "./PlanSet";
import { reorder, tally, type Shape } from "./order";
import { arrange, dropSection, duration, groups, moveSection, nudge, OUTLINES, place, PLAY_TIMES, playTime, playTimes, startSection, swapClean } from "./sets";
import { bpmText, compare, percent } from "./mix";
import { Energy, EnergyShift, Icon, level, openMenu, Version, type MenuItem } from "./ui";
import type { Player } from "./player";
import type { AiState, Analysis, DjSet, Draft, SetItem, SetSection, Track } from "./types";

/** Hours and minutes. */
const clock = (s: number) => `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, "0")}`;

/** One set: its running order, how each song leads to the next, and export to Serato. */
export default function SetView({ set, byPath, selected, onSelect, onChange, onUndo, versions, onDuplicate, onDelete, crates, onFill, target, onTarget, flush, draft, onAsk, ai, onAi, onMenu, player, theme, onAnalyses, onReload, onReviewing }: {
  set: DjSet; byPath: Map<string, Track>; selected: string | null; onSelect: (path: string) => void;
  onChange: (patch: Partial<DjSet>) => void; onUndo: (() => void) | null; versions: Map<string, Track[]>; onDuplicate: () => void; onDelete: () => void;
  crates: string[]; onFill: (crate: string, section?: string) => void; target?: string; onTarget: (section: string) => void;
  flush: () => Promise<void>;
  draft?: Draft; onAsk: (prompt: string) => Promise<true | undefined>; ai: AiState; onAi: (to: AiState["connected"]) => void;
  onMenu: (e: MouseEvent, t: Track, more: MenuItem[]) => void; player: Player;
  theme: string; onAnalyses: (found: Record<string, Analysis>) => void; onReload: () => void; onReviewing: (on: boolean) => void;
}) {
  const [asking, setAsking] = useState<"export" | "delete" | null>(null);
  const [cueing, setCueing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [drag, setDrag] = useState<{ from: number; to: number; section?: string } | null>(null);
  const [planning, setPlanning] = useState<boolean | null>(null);  // null: open only when there is something to say
  const [fresh, setFresh] = useState("");  // the section just made, whose name is ready to type over
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { onReviewing(cueing); return () => onReviewing(false); }, [cueing, onReviewing]);

  const { items, sections = [] } = set;
  const change = (patch: Partial<DjSet>) => { setMessage(""); setAsking(null); onChange(patch); };
  const put = (next: SetItem[]) => change({ items: next });
  const lock = (which: (i: SetItem) => boolean, on: boolean) => put(items.map((i) => {
    if (!which(i) || !!i.lock === on) return i;
    const { lock: _, ...rest } = i;
    return on ? { ...rest, lock: true } : rest;
  }));
  const split = (at: number) => {
    const made = { id: crypto.randomUUID(), name: `Section ${sections.length + 1}` };
    setFresh(made.id); onTarget(made.id);
    change(startSection(set, at, made));
    requestAnimationFrame(() => box.current?.querySelector(`[data-section="${made.id}"]`)?.scrollIntoView({ block: "nearest" }));
  };
  const parts = groups(set);
  const times = playTimes(set, byPath);
  const total = times.reduce((a, b) => a + b, 0);
  const tracks = items.map((i) => byPath.get(i.path));
  const steps = tracks.map((t, i) => (i && t && tracks[i - 1] ? compare(tracks[i - 1]!, t) : null));
  const hard = steps.filter((s) => s?.cut).length;
  const bare = tracks.filter((t) => t?.status === "ok" && !t.cues).length;
  const away = tracks.filter((t) => t?.status !== "ok").length;

  const unsure = set.clean ? tracks.filter((t) => t?.label !== "clean").length : 0;
  const setClean = (clean: boolean) => {
    const next = clean ? swapClean(items, byPath, versions) : items, swapped = next.filter((i, n) => i !== items[n]).length;
    change({ clean, items: next });
    if (swapped) setMessage(`Swapped ${swapped} song${swapped > 1 ? "s" : ""} for the clean version in your library. Undo brings the old ones back.`);
  };

  /** Runs on this Mac and costs nothing. `only`: the one section to change, "" for songs without a section. */
  const smooth = (shape: Shape, only?: string) => {
    const group = items.map((i) => i.section ?? "");
    const order = reorder(tracks, shape, { group, fixed: items.map((i, n) => !!i.lock || (only !== undefined && group[n] !== only)) });
    setError("");
    if (order.every((from, to) => from === to)) { setMessage(`This order is already as smooth as Phrase Pilot can make it${items.some((i) => i.lock) ? " with these songs locked" : ""}.`); return; }
    const was = tally(tracks), now = tally(order.map((i) => tracks[i]));
    put(order.map((i) => items[i]));
    setMessage(`Reordered. Tempo cuts ${was.cuts} → ${now.cuts}, key clashes ${was.clashes} → ${now.clashes}.` +
      (sections.length || items.some((i) => i.lock) ? ` ${[sections.length && "Every song stayed in its section", items.some((i) => i.lock) && `${sections.length ? "l" : "L"}ocked songs didn’t move`].filter(Boolean).join(", and ")}.` : "") +
      (items.some((i) => i.note) ? " Notes moved with their songs, so check any about the song before." : "") + " Undo brings the old order back.");
    if (only === undefined) box.current?.scrollTo({ top: 0 });
  };
  const shapes = (only?: string): MenuItem[] => [
    { head: only === undefined ? (sections.length ? "Smoother transitions, inside each section" : "Smoother transitions") : "Smoother transitions in this section" },
    { label: "Best tempo and key flow", run: () => smooth("smooth", only) },
    { head: "Using energy, which is an estimate unless you rated the song" },
    { label: "Keep the energy curve", run: () => smooth("shape", only) },
    { label: only === undefined && sections.length ? "Build each section to a peak" : "Build to a peak", run: () => smooth("build", only) }];
  /** What the song menu offers on top, inside a set. */
  const placing = (i: number): MenuItem[] => [
    { label: items[i].lock ? "Unlock its place" : "Lock in place", keys: "L", run: () => lock((x) => x.path === items[i].path, !items[i].lock) },
    { label: "Start a section here", disabled: !!sections.length && items[i - 1]?.section !== items[i].section, run: () => split(i) },
    ...(sections.length ? [{ head: "Move to section" }, ...sections.filter((s) => s.id !== items[i].section).map((s) => ({
      label: s.name, run: () => put(arrange([...items.filter((_, j) => j !== i), { ...items[i], section: s.id }], sections)) }))] : []), "-"];

  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (cueing || e.metaKey || e.ctrlKey || !(e.target === document.body || (e.target instanceof Element && e.target === box.current))) return;
      const at = items.findIndex((i) => i.path === selected);
      const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
      if (step) {
        e.preventDefault();
        const next = at < 0 ? 0 : Math.min(items.length - 1, Math.max(0, at + step));
        if (!items.length) return;
        if (e.altKey) { const moved = at >= 0 ? nudge(set, at, step) : items; if (moved !== items) put(moved); } else onSelect(items[next].path);
        box.current!.focus({ preventScroll: true });
        requestAnimationFrame(() => box.current?.querySelector(".set-row.on")?.scrollIntoView({ block: "nearest" }));
      } else if (e.key.toLowerCase() === "l" && !e.altKey && !e.repeat && at >= 0) {
        lock((i) => i.path === selected, !items[at].lock);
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

  /** Where the pointer is in the list: how many other songs are above it, and the last section heading above it. */
  const aim = (y: number, from: number) => {
    const r = box.current!.getBoundingClientRect();
    if (y < r.top + 40) box.current!.scrollTop -= 14;
    if (y > r.bottom - 40) box.current!.scrollTop += 14;
    const above = (el: Element) => { const b = el.getBoundingClientRect(); return b.top + b.height / 2 < y; };
    const heads = [...box.current!.querySelectorAll<HTMLElement>(".section-row")];
    return { from, to: [...box.current!.querySelectorAll(".set-row")].filter((el, i) => i !== from && above(el)).length,
      section: (heads.filter(above).slice(-1)[0] ?? heads[0])?.dataset.section || undefined };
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

  const moving = drag && (drag.to !== drag.from || drag.section !== items[drag.from].section) ? drag : null;
  const others = moving ? items.filter((_, i) => i !== moving.from) : [];
  // the line shows on the song it will land before, else the one it lands after, else on an empty section's heading
  const before = moving && others[moving.to]?.section === moving.section ? others[moving.to]?.path : undefined;
  const after = moving && !before && others[moving.to - 1]?.section === moving.section ? others[moving.to - 1]?.path : undefined;
  const heading = moving && !before && !after ? moving.section : undefined;
  const planOpen = !!draft?.since || (planning ?? (!items.length || !!(draft?.message || draft?.error)));
  const mayUndo = onUndo || items.length > 0;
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
          {mayUndo && <button disabled={!onUndo} title="⌘Z" onClick={() => { setMessage(""); onUndo?.(); }}>Undo</button>}
          {items.length > 0 && <button disabled={busy} onClick={() => setAsking("export")}>{busy ? "Exporting…" : "Export to Serato"}</button>}
          <button className="icon-button" aria-label="More set actions" onClick={(e) => openMenu(e, () => [
            { label: "Duplicate set", keys: "⌘D", run: onDuplicate }, "-",
            { label: "Delete set…", danger: true, run: () => setAsking("delete") }])}><Icon name="more" /></button>
        </div>
        <p className="facts-line">
          <span><b>{items.length}</b> song{items.length !== 1 && "s"}</span><span>about <b>{duration(total)}</b></span>
          <label>playing <select aria-label="Usual play time per song" value={set.seconds} onChange={(e) => change({ seconds: Number(e.target.value) })}>
            {[...new Set([...PLAY_TIMES, set.seconds])].sort((x, y) => x - y).map((s) =>
              <option key={s} value={s}>{playTime(s)}</option>)}
          </select> of each</label>
          {hard > 0 && <span className="warn">{hard} cut{hard > 1 && "s"} over 6% tempo change</span>}
          {away > 0 && <span className="error">{away} not on this Mac</span>}
          <label title="Adds the clean version when you have one, lets AI pick only songs known to be clean, and points out the rest"><input type="checkbox" checked={!!set.clean} onChange={(e) => setClean(e.target.checked)} />Clean only</label>
          {unsure > 0 && <span className="warn" title="Listen to them, then right-click and choose Mark as clean">{unsure} not known to be clean</span>}
          {items.length > 0 && <span className="set-tools">
            <button onClick={(e) => { const at = items.findIndex((i) => i.path === selected); openMenu(e, () => [
              { label: at < 0 ? "Start one at the selected song" : `Start one at “${items[at].title}”`, disabled: at < 0 || (sections.length > 0 && items[at - 1]?.section !== items[at].section), run: () => split(at) },
              { label: "Add an empty one at the end", run: () => split(items.length) }]); }}><Icon name="plus" />Section</button>
            <button disabled={items.length < 3 || !!draft?.since} title={items.length < 3 ? "Needs at least 3 songs" : "Find a smoother running order. Runs on this Mac, no key needed."}
              onClick={(e) => openMenu(e, () => shapes())}>Reorder</button>
            <button aria-pressed={planOpen} disabled={!!draft?.since} onClick={() => setPlanning(!planOpen)}>Change with AI</button></span>}
        </p>
        {items.length > 0 && <button className={`cue-bar ${bare ? "" : "done"}`} onClick={() => { setMessage(""); setAsking(null); setCueing(true); }}>
          <Icon name="flag" /><b>{bare ? "Add hot cues to this set" : "Hot cues"}</b>
          <span>{bare ? `${bare} of ${items.length} song${items.length === 1 ? " has" : "s have"} none. You review them first` : "Every song that can have them does"}</span><Icon name="chevron" /></button>}
        {planOpen && <PlanSet draft={draft} onAsk={onAsk} ai={ai} onAi={onAi} empty={!items.length} />}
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
        {items.length > 1 && <Curve parts={sections.length ? parts.filter((p) => p.size) : []} items={items} tracks={tracks} times={times} selected={selected} onSelect={(p) => {
          onSelect(p); requestAnimationFrame(() => box.current?.querySelector(".set-row.on")?.scrollIntoView({ block: "center" })); }} />}
      </div>

      <div className="list set-list" ref={box} tabIndex={0} aria-label={`Songs in ${set.name}`}>
        {!items.length && <div className="empty">
          <p>{sections.length ? "Click a section to choose where new songs go. Then add songs from the library with Enter, add a crate, or describe the set above."
            : "Describe the set above, drag songs onto it in the sidebar, or select a song in the library and press Enter."}</p>
          <div className="starts">
            {!sections.length && <select aria-label="Start from a crate" value="" onChange={(e) => e.target.value && onFill(e.target.value)}>
              <option value="">Start from a crate…</option>{crates.map((c) => <option key={c} value={c}>{c}</option>)}</select>}
            {!sections.length && OUTLINES.map(([name, names]) => <button key={name} title={names.join(", ")}
              onClick={() => change({ sections: names.map((n) => ({ id: crypto.randomUUID(), name: n })) })}>{name} sections</button>)}
          </div></div>}
        {parts.map(({ section, from, size }) => {
          const id = section?.id, inside = items.slice(from, from + size), locked = size > 0 && inside.every((i) => i.lock);
          const cuts = steps.slice(from + 1, from + size).filter((s) => s?.cut).length, at = sections.findIndex((s) => s.id === id);
          return <Fragment key={id ?? "none"}>
            {sections.length > 0 && <div className={`section-row ${heading !== undefined && heading === id ? "drop" : ""}`} data-section={id ?? ""} onPointerDown={() => id && onTarget(id)}>
              {!!id && target === id && <i className="target" title="New songs are added to this section" />}
              {section ? <input className="section-name" aria-label="Section name" key={section.name} defaultValue={section.name} maxLength={60} autoFocus={fresh === id}
                onFocus={(e) => { if (fresh === id) { e.currentTarget.select(); setFresh(""); } }}
                onKeyDown={(e) => { if (e.key === "Escape") e.currentTarget.value = section.name; if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur(); }}
                onBlur={(e) => {
                  const name = e.currentTarget.value.trim();
                  if (!name) e.currentTarget.value = section.name; else if (name !== section.name) change({ sections: sections.map((s) => (s.id === id ? { ...s, name } : s)) });
                }} />
                : <span className="section-name">Not in a section <button className="link" onClick={() => split(0)}>Make them one</button></span>}
              <small>{size ? `${size} song${size > 1 ? "s" : ""} · ${duration(times.slice(from, from + size).reduce((a, b) => a + b, 0))}${cuts ? ` · ${cuts} cut${cuts > 1 ? "s" : ""}` : ""}` : "Empty"}</small>
              {!size && <select aria-label={`Add a crate to ${section?.name}`} value="" onChange={(e) => e.target.value && onFill(e.target.value, id)}>
                <option value="">Add a crate…</option>{crates.map((c) => <option key={c} value={c}>{c}</option>)}</select>}
              {size > 0 && <button className={`icon-button ${locked ? "locked" : ""}`} aria-pressed={locked} aria-label={`Lock every song in ${section?.name ?? "this part"}`}
                title={locked ? "Unlock this section" : "Lock every song here in place"} onClick={() => lock((i) => i.section === id, !locked)}><Icon name="lock" /></button>}
              <button className="icon-button" aria-label={`Actions for ${section?.name ?? "songs without a section"}`} onClick={(e) => openMenu(e, () => [
                ...(size > 2 && !draft?.since ? [...shapes(id ?? ""), "-" as const] : []),
                ...(section ? [{ label: "Move section up", disabled: at === 0, run: () => change(moveSection(set, section.id, -1)) },
                  { label: "Move section down", disabled: at === sections.length - 1, run: () => change(moveSection(set, section.id, 1)) },
                  { label: size ? "Remove heading, keep the songs" : "Remove section", run: () => change(dropSection(set, section.id)) }]
                  : [{ label: "Make these a section", run: () => split(0) }])])}><Icon name="more" /></button>
            </div>}
            {inside.map((item, k) => {
              const i = from + k, t = tracks[i], step = steps[i], playing = player.playing && player.path === item.path;
              return (
                <Fragment key={item.path}>
                  {step && <p className={`step ${step.cut ? "cut" : ""}`} title={step.how}><b>{step.technique}</b>
                    <span className={step.tempo.fit}>{percent(step.tempo.delta)}{step.tempo.times === 2 ? " half-time" : step.tempo.times === 0.5 ? " double-time" : ""}</span>
                    <span className={step.key.fit}>{step.key.name}</span><EnergyShift from={tracks[i - 1]?.energy ?? null} to={t?.energy ?? null} /></p>}
                  <div className={`set-row ${item.path === selected ? "on" : ""} ${drag?.from === i ? "dragging" : ""} ${before === item.path ? "drop" : ""} ${after === item.path ? "drop-end" : ""}`}
                    onClick={() => { onSelect(item.path); }} onDoubleClick={() => t?.status === "ok" && player.play(item.path)}
                    onContextMenu={(e) => { onSelect(item.path); if (t) onMenu(e, t, placing(i)); else openMenu(e, () => placing(i).slice(0, -1)); }}>
                    <span className="grip" title="Drag to move, or use Option with the arrow keys" aria-hidden="true"
                      onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); setDrag({ from: i, to: i, section: item.section }); }}
                      onPointerMove={(e) => drag && setDrag(aim(e.clientY, drag.from))}
                      onPointerUp={() => { if (moving) put(place(items, moving.from, moving.to, moving.section)); setDrag(null); }}
                      onPointerCancel={() => setDrag(null)}>⠿</span>
                    <span className="when" title="Hours and minutes into the set">{clock(starts[i])}</span>
                    <span className="what">
                      <button className="song" onClick={() => onSelect(item.path)}>{playing && <Icon name="play" />}{item.title}</button>
                      <small>{set.clean && !t?.label ? <small className="version unsure" title="Nothing says whether this is clean. Listen, then right-click to mark it">Not checked</small> : <Version label={t?.label ?? ""} />}{item.artist}{t?.status === "cloud" ? " · iCloud only" : t?.status === "missing" ? " · file missing" : !t ? " · not in your library" : ""}</small>
                    </span>
                    <Note value={item.note} onSave={(note) => put(items.map((x, j) => (j === i ? { ...x, note } : x)))} />
                    <span className="n">{t ? bpmText(t.bpm) : "–"}</span>
                    <span className="n">{t?.key ?? "–"}</span>
                    <Energy value={t?.energy ?? null} rated={t?.rated} />
                    <button className={`icon-button x ${item.lock ? "locked" : ""}`} aria-pressed={!!item.lock} aria-label={`Lock ${item.title} in place`}
                      title={item.lock ? "Locked: Reorder and AI leave it here. Click to unlock (L)" : "Lock in place, so Reorder and AI leave it here (L)"}
                      onClick={(e) => { e.stopPropagation(); lock((x) => x.path === item.path, !item.lock); }}><Icon name="lock" /></button>
                    <button className="icon-button x" aria-label={`Take ${item.title} out of the set`} title="Take out (Delete)"
                      onClick={(e) => { e.stopPropagation(); put(items.filter((_, j) => j !== i)); }}><Icon name="x" /></button>
                  </div>
                </Fragment>
              );
            })}
          </Fragment>;
        })}
      </div>
    </>
  );
}

/** The set from start to end: a bar of energy for every song, and its tempo below. Songs without a value leave a gap. */
function Curve({ parts, items, tracks, times, selected, onSelect }: {
  parts: { section: SetSection | null; from: number; size: number }[]; items: SetItem[]; tracks: (Track | undefined)[]; times: number[]; selected: string | null; onSelect: (path: string) => void;
}) {
  const bpms = tracks.map((t) => t?.bpm || 0), known = bpms.filter(Boolean);
  const [low, high] = [Math.min(...known) - 4, Math.max(...known) + 4];
  const total = times.reduce((a, b) => a + b, 0) || 1;
  return (
    <div className="curve" role="group" aria-label="Energy and tempo through the set">
      {parts.length > 0 && <><span /><div className="lane names-lane">{parts.map((p) => (
        <span key={p.section?.id ?? "none"} style={{ flex: times.slice(p.from, p.from + p.size).reduce((a, b) => a + b, 0) / total }} title={p.section?.name}>{p.section?.name}</span>))}</div></>}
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
