import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { filterTracks, NO_FILTERS, oneCopyEach, searchText, tempoFit, type Filters } from "./filter";
import SetView from "./SetView";
import { findSong, insert, newSet } from "./sets";
import type { Analysis, DjSet, Draft, SetItem, Track } from "./types";
import "./App.css";

type Library = { tracks: Track[]; crates: Record<string, string[]> };
type Info = {
  matches: Match[]; existing: { pad: number; ms: number; name: string }[]; tag_error: string | null; can_undo: boolean;
};
type Deck = {
  id: number; path: string; title: string; artist: string; bpm: number; key: string; deck: string; played: boolean;
};
type LiveState = { running: boolean; decks: Deck[] };
type Match = { path: string; difficulty: string; reasons: string[] };
type Mode = "any" | "hold" | "lift" | "cool";
type SmartCrate = Filters & { name: string };
type SortKey = "title" | "artist" | "bpm" | "key";

const ROW = 44;
const NONE: string[] = [];
const MODES: [Mode, string][] = [["any", "Any energy"], ["hold", "Hold"], ["lift", "Lift"], ["cool", "Cool down"]];
const KEYS = Array.from({ length: 12 }, (_, i) => [`${i + 1}A`, `${i + 1}B`]).flat();
const CUE_COLORS: Record<string, string> = {
  INTRO: "var(--intro)", START: "var(--start)", DROP: "var(--drop)",
  BREAKDOWN: "var(--break)", "MIX OUT": "var(--mixout)",
};

/** Only the biggest rise and fall in loudness, so these start unticked. */
const GUESSES = ["DROP", "BREAKDOWN"];

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const bpmText = (b: number) => (b > 0 ? b.toFixed(b % 1 ? 1 : 0) : "–");
/** True when a shortcut key was meant for the page, not for a text box or a button. */
const freeKey = (e: KeyboardEvent) => !e.metaKey && !e.ctrlKey && !e.altKey &&
  (e.target === document.body || (e.target instanceof Element && e.target.matches(".list, [role=option]")));
const keyRank = (k: string | null) => (k ? parseInt(k) * 2 + (k.endsWith("B") ? 1 : 0) : 99);

function loadSmart(): SmartCrate[] {
  try { return JSON.parse(localStorage.getItem("smartCrates") ?? "[]"); } catch { return []; }
}

export default function App() {
  const [lib, setLib] = useState<Library | null>(null);
  const [loadError, setLoadError] = useState("");
  const [crate, setCrate] = useState<string | null>(null);
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [smart, setSmart] = useState<SmartCrate[]>(loadSmart);
  const [naming, setNaming] = useState<string | null>(null);
  const [sort, setSort] = useState<{ by: SortKey; dir: 1 | -1 }>({ by: "title", dir: 1 });
  const [selected, setSelected] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>("any");
  const [allCopies, setAllCopies] = useState(false);
  const [scanning, setScanning] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const [view, setView] = useState<"library" | "live" | "set">("library");
  const [sets, setSets] = useState<DjSet[]>([]);
  const [setId, setSetId] = useState<string | null>(() => localStorage.getItem("activeSet"));
  const [setsError, setSetsError] = useState("");
  const [past, setPast] = useState<Record<string, DjSet[]>>({});
  const [hasKey, setHasKey] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const saving = useRef<Promise<void>>(Promise.resolve());
  const [live, setLive] = useState<LiveState | null>(null);
  const [liveError, setLiveError] = useState("");

  const load = useCallback(() => {
    setLoadError("");
    const read = () => invoke<Library>("library").then(setLib);
    read().then(() => {
      setScanning(true);  // new or changed songs only, so usually instant
      return invoke<{ read: number }>("scan").then((r) => { if (r.read) return read(); });
    }).catch((e) => setLoadError(String(e))).finally(() => setScanning(false));
  }, []);
  useEffect(load, [load]);
  useEffect(() => {
    let timer = 0, stopped = false;
    const poll = () => invoke<LiveState>("now_playing")
      .then((s) => { setLive(s); setLiveError(""); }, (e) => setLiveError(String(e)))
      .finally(() => { if (!stopped) timer = window.setTimeout(poll, 3000); });
    poll();
    return () => { stopped = true; clearTimeout(timer); };
  }, []);
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (e.key === "/" && freeKey(e) && search.current) { e.preventDefault(); search.current.focus(); search.current.select(); }
    };
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  }, []);
  useEffect(() => localStorage.setItem("smartCrates", JSON.stringify(smart)), [smart]);

  const byPath = useMemo(() => new Map(lib?.tracks.map((t) => [t.path, t])), [lib]);

  const texts = useMemo(() => {
    const inside = new Map<string, string[]>();
    for (const [name, paths] of Object.entries(lib?.crates ?? {}))
      for (const p of paths) inside.set(p, [...(inside.get(p) ?? []), name]);
    return new Map(lib?.tracks.map((t) => [t.path, searchText(t, inside.get(t.path) ?? [])]));
  }, [lib]);
  const copies = useMemo(() => {
    const m = new Map<string, Track[]>();
    for (const t of lib?.tracks ?? []) m.set(t.song, [...(m.get(t.song) ?? []), t]);
    return m;
  }, [lib]);

  const count = (paths: string[]) => {
    const known = paths.map((p) => byPath.get(p)).filter((t) => !!t);
    return allCopies ? known.length : new Set(known.map((t) => t.song)).size;
  };

  const rows = useMemo(() => {
    if (!lib) return [];
    const inCrate = crate === null ? null : new Set(lib.crates[crate]);
    const found = filterTracks(inCrate ? lib.tracks.filter((t) => inCrate.has(t.path)) : lib.tracks, filters, texts);
    return (allCopies ? found : oneCopyEach(found))
      .sort((a, b) => sort.dir * (
        sort.by === "bpm" ? a.bpm - b.bpm
        : sort.by === "key" ? keyRank(a.key) - keyRank(b.key)
        : a[sort.by].localeCompare(b[sort.by], undefined, { sensitivity: "base" })));
  }, [lib, crate, filters, sort, texts, allCopies]);

  const saveAnalysis = useCallback((path: string, analysis: Analysis) => {
    setLib((l) => l && { ...l, tracks: l.tracks.map((t) => (t.path === path ? { ...t, analysis } : t)) });
  }, []);

  const active = sets.find((s) => s.id === setId);
  const latest = useRef<DjSet | undefined>(undefined);  // up to date even before the next redraw
  latest.current = active;
  const allSets = useRef(sets);  // the same, for every set
  allSets.current = sets;
  useEffect(() => { invoke<boolean>("has_key").then(setHasKey, () => {}); }, []);
  useEffect(() => {
    invoke<{ sets: DjSet[]; unreadable: string[] }>("sets").then((r) => {
      setSets(r.sets);
      if (r.unreadable.length) setSetsError(`Couldn’t read ${r.unreadable.join(", ")} in the sets folder.`);
    }, (e) => setSetsError(String(e)));
  }, []);
  useEffect(() => { if (setId) localStorage.setItem("activeSet", setId); }, [setId]);

  /** Shows the new version at once and saves it. Saves run one after another so an older one can't win. */
  const store = (next: DjSet) => {
    if (!latest.current || latest.current.id === next.id) latest.current = next;
    allSets.current = allSets.current.map((s) => (s.id === next.id ? next : s));
    setSets((l) => (l.some((s) => s.id === next.id) ? l.map((s) => (s.id === next.id ? next : s)) : [...l, next]));
    saving.current = saving.current.catch(() => {}).then(() => invoke<void>("save_set", { set: next }))
      .then(() => setSetsError(""));
    saving.current.catch((e) => setSetsError(`This set isn’t saved: ${e}`));
  };
  const changeSet = (old: DjSet, patch: Partial<DjSet>) => {
    setPast((p) => ({ ...p, [old.id]: [...(p[old.id] ?? []).slice(-49), old] }));
    store({ ...old, ...patch });
  };
  const undoSet = (id: string) => {
    const before = past[id]?.slice(-1)[0];
    if (!before) return;
    setPast((p) => ({ ...p, [id]: p[id].slice(0, -1) }));
    setDrafts((d) => (d[id]?.since == null ? { ...d, [id]: { since: null, message: "", error: "" } } : d));
    store(before);
  };
  const createSet = () => {
    let name = "New set", n = 2;
    while (sets.some((s) => s.name === name)) name = `New set ${n++}`;
    const made = newSet(name);
    setSetId(made.id);
    return made;
  };
  /** Asks Claude to plan or change a set. It carries on if you look at something else meanwhile; Undo takes it back. */
  const askClaude = async (from: DjSet, prompt: string) => {
    const report = (d: Partial<Draft>) => setDrafts((all) => ({ ...all, [from.id]: { since: null, message: "", error: "", ...d } }));
    report({ since: Date.now() });
    try {
      const r = await invoke<{ name: string; items: SetItem[]; summary: string; cost: number; dropped: number }>(
        "draft_set", { ask: { prompt, seconds: from.seconds, items: from.items } });
      const now = allSets.current.find((s) => s.id === from.id);
      if (!now) return;  // deleted meanwhile
      const unnamed = /^New set( \d+)?$/.test(now.name) && r.name;
      changeSet(now, { items: r.items, ...(unnamed ? { name: r.name } : {}) });
      const cost = r.cost < 0.01 ? "under 1 cent" : `about $${r.cost.toFixed(2)}`;
      report({ message: `${r.summary} (Cost ${cost}.${now.items !== from.items ? " You changed the set while Claude was working: Undo brings your version back." : ""})` });
      return true;
    } catch (e) { report({ error: String(e) }); }
  };
  const deleteSet = (id: string) => {
    saving.current = saving.current.catch(() => {}).then(() => invoke<void>("delete_set", { id }));
    saving.current.then(() => { setSets((l) => l.filter((s) => s.id !== id)); setView("library"); },
      (e) => setSetsError(`Couldn’t delete the set: ${e}`));
  };
  /** Adds a song after the selected one when that is in the set and showing, otherwise at the end. */
  const addToSet = (t: Track) => {
    const current = latest.current;
    const target = current ?? createSet();
    if (findSong(target.items, t, byPath) >= 0) return;
    const at = view === "set" ? target.items.findIndex((i) => i.path === selected) : -1;
    const items = insert(target.items, t, at < 0 ? target.items.length : at + 1);
    if (current) changeSet(target, { items }); else store({ ...target, items });
  };
  const inSet = (t: Track) => !!active && findSong(active.items, t, byPath) >= 0;

  const set = (patch: Partial<Filters>) => setFilters((f) => ({ ...f, ...patch }));
  const filtered = Object.values(filters).some(Boolean);
  const track = selected ? byPath.get(selected) : undefined;

  if (!lib) {
    return (
      <div className="splash">
        <h1>Phrase Pilot</h1>
        {loadError
          ? <><p className="error">{loadError}</p><button onClick={load}>Try again</button></>
          : <p>Reading your Serato library…</p>}
      </div>
    );
  }

  const header = (by: SortKey, label: string) => (
    <button className={`col-${by}`} aria-label={`Sort by ${label}`}
      onClick={() => setSort((s) => ({ by, dir: s.by === by && s.dir === 1 ? -1 : 1 }))}>
      {label}{sort.by === by && (sort.dir === 1 ? " ↑" : " ↓")}
    </button>
  );

  return (
    <div className="app">
      <nav aria-label="Crates">
        <h1>Phrase Pilot</h1>
        <button className={view === "live" ? "on" : ""} onClick={() => setView("live")}>
          <span>Live in Serato</span>{live?.decks.some((d) => d.played) && <em>playing</em>}
        </button>
        <button className={view === "library" && crate === null && !filtered ? "on" : ""}
          onClick={() => { setView("library"); setCrate(null); setFilters(NO_FILTERS); }}>
          <span>All tracks</span><em>{allCopies ? lib.tracks.length : copies.size}</em>
        </button>
        <h2>Sets</h2>
        {sets.map((s) => (
          <button key={s.id} title={s.name} className={view === "set" && s.id === setId ? "on" : ""}
            onClick={() => { setSetId(s.id); setView("set"); }}>
            <span>{s.name}{s.id === setId && view !== "set" && <small> adding here</small>}</span><em>{s.items.length}</em>
          </button>
        ))}
        <button className="save" onClick={() => { store(createSet()); setView("set"); }}>+ New set</button>
        {setsError && <p className="error hint">{setsError}</p>}
        <h2>Smart crates</h2>
        {smart.map((s) => (
          <div className="smart" key={s.name}>
            <button onClick={() => {
              setView("library");
              setCrate(null);
              setFilters({ text: s.text, min: s.min, max: s.max, key: s.key });
            }}><span>{s.name}</span></button>
            <button className="x" aria-label={`Remove smart crate ${s.name}`}
              onClick={() => setSmart((l) => l.filter((x) => x.name !== s.name))}>×</button>
          </div>
        ))}
        {!smart.length && !filtered && <p className="hint">Set filters, then save them here.</p>}
        {filtered && naming === null && <button className="save" onClick={() => setNaming("")}>+ Save these filters</button>}
        {naming !== null && (
          <form onSubmit={(e) => {
            e.preventDefault();
            const name = naming.trim();
            if (name) setSmart((l) => [...l.filter((s) => s.name !== name), { ...filters, name }]);
            setNaming(null);
          }}>
            <input autoFocus placeholder="Name, then Enter" aria-label="Smart crate name" value={naming}
              onChange={(e) => setNaming(e.target.value)} onBlur={() => setNaming(null)}
              onKeyDown={(e) => e.key === "Escape" && setNaming(null)} />
          </form>
        )}
        <h2>Serato crates</h2>
        {Object.entries(lib.crates).map(([name, paths]) => (
          <button key={name} title={name} className={view === "library" && crate === name ? "on" : ""}
            onClick={() => { setView("library"); setCrate(name); }}>
            <span>{name}</span><em>{count(paths)}</em>
          </button>
        ))}
      </nav>

      {view === "live" ? (
        <main><Live state={live} error={liveError} byPath={byPath} mode={mode} onMode={setMode} onSelect={setSelected} /></main>
      ) : view === "set" && active ? (
        <main>
          <SetView key={active.id} set={active} byPath={byPath} selected={selected} onSelect={setSelected}
            onChange={(patch) => changeSet(active, patch)} onDelete={() => deleteSet(active.id)}
            onUndo={past[active.id]?.length ? () => undoSet(active.id) : null} flush={() => saving.current}
            draft={drafts[active.id]} onAsk={(prompt) => askClaude(active, prompt)} hasKey={hasKey} onKey={setHasKey} />
        </main>
      ) : <main>
        <div className="filters">
          <input type="search" ref={search} placeholder="Search songs and crates  ( / )" aria-label="Search"
            value={filters.text} onChange={(e) => set({ text: e.target.value })} />
          <input className="num" inputMode="decimal" placeholder="BPM from" aria-label="Lowest BPM"
            value={filters.min} onChange={(e) => set({ min: e.target.value })} />
          <input className="num" inputMode="decimal" placeholder="to" aria-label="Highest BPM"
            value={filters.max} onChange={(e) => set({ max: e.target.value })} />
          <select aria-label="Mixes with key" value={filters.key} onChange={(e) => set({ key: e.target.value })}>
            <option value="">Any key</option>
            {KEYS.map((k) => <option key={k} value={k}>Mixes with {k}</option>)}
          </select>
          <button className="clear" disabled={!filtered} onClick={() => setFilters(NO_FILTERS)}>Clear</button>
        </div>
        <div className="head">
          {header("title", "Title")}{header("artist", "Artist")}{header("bpm", "BPM")}{header("key", "Key")}
          <span className="col-time">Time</span>
        </div>
        <TrackList rows={rows} selected={selected} onSelect={setSelected} onAdd={addToSet} filters={filters}
          copies={allCopies ? null : copies} empty={filtered ? (
            <>No songs {crate ? `in ${crate} ` : ""}match your filters: {[
              filters.text.trim() && `“${filters.text.trim()}”`,
              (filters.min || filters.max) && `BPM ${filters.min || "any"} to ${filters.max || "any"}`,
              filters.key && `mixes with ${filters.key}`].filter(Boolean).join(", ")}.
              <button className="action" onClick={() => setFilters(NO_FILTERS)}>Clear filters</button></>
          ) : "This crate is empty."} />
        <footer>{rows.length.toLocaleString()} {allCopies ? "file" : "song"}{rows.length !== 1 && "s"}
          <label><input type="checkbox" checked={allCopies} onChange={(e) => setAllCopies(e.target.checked)} /> Show every copy</label>
          <span>{scanning ? "Checking for new songs…" : "Only adding cues changes your song files"}</span>
          <button onClick={load}>Reload</button>
          {loadError && <span className="error">{loadError}</span>}
        </footer>
      </main>}

      <aside aria-label="Selected track">
        {track
          ? <Detail key={track.path} track={track} byPath={byPath} mode={mode} onMode={setMode}
              skip={view === "set" && active ? active.items.map((i) => i.path) : NONE}
              setName={active?.name ?? "a new set"} inSet={inSet} onAdd={addToSet}
              copies={copies.get(track.song) ?? []} onSelect={setSelected} onAnalysis={saveAnalysis} />
          : <p className="empty">Pick a track to see what mixes well after it and where its cue points could go.</p>}
      </aside>
    </div>
  );
}

/** Draws only the visible rows, so thousands of tracks scroll smoothly. */
function TrackList({ rows, selected, onSelect, onAdd, filters, copies, empty }: {
  rows: Track[]; selected: string | null; onSelect: (path: string) => void; onAdd: (t: Track) => void;
  filters: Filters; copies: Map<string, Track[]> | null; empty: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, height: 800 });
  useEffect(() => {
    const el = box.current!;
    const watch = new ResizeObserver(() => setView((v) => ({ ...v, height: el.clientHeight })));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  useEffect(() => { box.current!.scrollTop = 0; setView((v) => ({ ...v, top: 0 })); }, [rows.length]);

  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      const picked = e.key === "Enter" && freeKey(e) && !e.repeat && rows.find((t) => t.path === selected);
      if (picked) { e.preventDefault(); onAdd(picked); return; }
      const down = e.key === "ArrowDown";
      if (!down && e.key !== "ArrowUp") return;
      if (!freeKey(e) && !(e.target instanceof HTMLInputElement && e.target.type === "search")) return;
      e.preventDefault();
      if (!rows.length) return;
      const at = rows.findIndex((t) => t.path === selected);
      const next = at < 0 ? 0 : Math.min(rows.length - 1, Math.max(0, at + (down ? 1 : -1)));
      const el = box.current!;
      el.focus({ preventScroll: true });
      el.scrollTop = Math.min(next * ROW, Math.max(el.scrollTop, (next + 1) * ROW - el.clientHeight));
      onSelect(rows[next].path);
    };
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  }, [rows, selected, onSelect, onAdd]);

  const first = Math.max(0, Math.floor(view.top / ROW) - 6);
  const speed = (t: Track) => {
    const fit = tempoFit(t.bpm, filters.min, filters.max);
    return fit === 2 ? <small title="Tagged at half speed">half</small>
      : fit === 0.5 ? <small title="Tagged at double speed">double</small> : null;
  };
  const shown = rows.slice(first, first + Math.ceil(view.height / ROW) + 12);
  return (
    <div className="list" ref={box} tabIndex={0} role="listbox" aria-label="Songs"
      aria-activedescendant={shown.some((t) => t.path === selected) ? "selected-song" : undefined} onScroll={(e) => {
      const top = e.currentTarget.scrollTop;
      setView((v) => ({ ...v, top }));
    }}>
      {!rows.length && <div className="empty">{empty}</div>}
      <div style={{ height: rows.length * ROW, position: "relative" }}>
        {shown.map((t, i) => (
          <button key={t.path} role="option" tabIndex={-1} aria-selected={t.path === selected}
            id={t.path === selected ? "selected-song" : undefined} className={`track ${t.status} ${t.path === selected ? "on" : ""}`}
            style={{ top: (first + i) * ROW }} onClick={() => onSelect(t.path)}>
            <span className="col-title">{t.title}
              {t.status !== "ok" && <small>{t.status === "cloud" ? "iCloud" : "missing"}</small>}
              {(copies?.get(t.song)?.length ?? 0) > 1 && <small>{copies!.get(t.song)!.length} copies</small>}</span>
            <span className="col-artist">{t.artist}</span>
            <span className="col-bpm">{speed(t)}{bpmText(t.bpm)}</span>
            <span className="col-key">{t.key ?? "–"}</span>
            <span className="col-time">{t.seconds ? clock(t.seconds) : "–"}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Where the energy should go next. */
function EnergyChoice({ mode, onMode }: { mode: Mode; onMode: (m: Mode) => void }) {
  return (
    <div className="modes" role="group" aria-label="Energy of the next song">
      {MODES.map(([m, label]) => (
        <button key={m} aria-pressed={m === mode} className={m === mode ? "on" : ""} onClick={() => onMode(m)}>{label}</button>
      ))}
    </div>
  );
}

function Matches({ list, byPath, onSelect, onAdd, inSet, setName }: {
  list: Match[]; byPath: Map<string, Track>; onSelect: (path: string) => void;
  onAdd?: (t: Track) => void; inSet?: (t: Track) => boolean; setName?: string;
}) {
  return list.map((m) => {
    const t = byPath.get(m.path);
    return t && (
      <div className="match-row" key={m.path}><button className="match" onClick={() => onSelect(m.path)}>
        <span><b>{t.title}</b><small>{t.artist}{t.status === "cloud" && " · iCloud only"}</small>
          <small className="why"><i>{m.difficulty}</i> · {m.reasons.join(" · ")}</small></span>
        <span className="nums">{bpmText(t.bpm)}<small>{t.key}</small></span>
      </button>
      {onAdd && <button className="plus" disabled={inSet?.(t)} title={inSet?.(t) ? `Already in ${setName}` : `Add to ${setName}`}
        aria-label={`Add ${t.title} to ${setName}`} onClick={() => onAdd(t)}>{inSet?.(t) ? "✓" : "+"}</button>}</div>
    );
  });
}

const noMatch = (mode: Mode, energy?: number | null) =>
  mode === "any" ? "Nothing left to suggest from your library."
  : !energy ? "This song’s energy hasn’t been measured, so choose Any energy."
  : "No songs with that energy. Try Any energy.";

/** What Serato is playing now and what could follow it. */
function Live({ state, error, byPath, mode, onMode, onSelect }: {
  state: LiveState | null; error: string; byPath: Map<string, Track>;
  mode: Mode; onMode: (m: Mode) => void; onSelect: (path: string) => void;
}) {
  const [found, setFound] = useState<{ id: number | null; matches: Match[] } | null>(null);
  const [matchError, setMatchError] = useState("");
  const current = state?.decks.find((d) => d.played);
  const onDecks = state?.decks.map((d) => d.id).join() ?? "";
  useEffect(() => {
    let live = true;
    setMatchError("");
    if (current) {
      invoke<{ id: number | null; matches: Match[] }>("live_matches", { mode }).then(
        (r) => live && setFound(r), (e) => live && setMatchError(String(e)));
    }
    return () => { live = false; };
  }, [current?.id, onDecks, mode]);

  if (error) return <div className="live"><p className="error">{error}</p></div>;
  if (!state) return <div className="live"><p className="hint">Looking for Serato…</p></div>;
  if (!state.running) return <div className="live"><h2 className="title">Serato isn’t open</h2><p>Open Serato DJ and play a track. It will show up here by itself.</p></div>;
  const waiting = state.decks.filter((d) => d !== current);
  const known = current && byPath.get(current.path);
  return (
    <div className="live">
      {current ? (
        <>
          <p className="deck">Playing on deck {current.deck}</p>
          <h2 className="title">{known
            ? <button onClick={() => onSelect(current.path)}>{current.title}</button> : current.title}</h2>
          <p className="by">{current.artist || "Unknown artist"}</p>
          <p className="facts"><b>{bpmText(current.bpm)}</b> BPM <b>{known?.key ?? (current.key || "–")}</b> key</p>
        </>
      ) : <><h2 className="title">Nothing playing yet</h2><p>Serato is open. Play a track to get suggestions.</p></>}
      {waiting.map((d) => (
        <p className="waiting" key={d.id}>Deck {d.deck}: <b>{d.title}</b> {d.played ? "also playing" : "loaded"}, {bpmText(d.bpm)} BPM</p>
      ))}
      {current && (
        <section>
          <h3>Play next</h3>
          <EnergyChoice mode={mode} onMode={onMode} />
          {matchError && <p className="error">{matchError}</p>}
          {!matchError && found?.id !== current.id && <p className="hint">Finding matches…</p>}
          {found?.id === current.id && (found.matches.length
            ? <Matches list={found.matches} byPath={byPath} onSelect={onSelect} />
            : <p className="hint">{noMatch(mode, known?.energy)}</p>)}
        </section>
      )}
    </div>
  );
}

function Detail({ track, byPath, mode, onMode, skip, setName, inSet, onAdd, copies, onSelect, onAnalysis }: {
  track: Track; byPath: Map<string, Track>; mode: Mode; onMode: (m: Mode) => void; copies: Track[];
  skip: string[]; setName: string; inSet: (t: Track) => boolean; onAdd: (t: Track) => void;
  onSelect: (path: string) => void; onAnalysis: (path: string, a: Analysis) => void;
}) {
  const [info, setInfo] = useState<Info | null>(null);
  const [infoError, setInfoError] = useState("");
  const [edits, setEdits] = useState<Record<string, { ms?: number; on?: boolean }>>({});
  const [busy, setBusy] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [now, setNow] = useState(0);
  const [length, setLength] = useState(track.seconds ?? 0);
  const audio = useRef<HTMLAudioElement>(null);

  const asked = useRef(0);
  const skipped = [...skip].sort().join("\n");  // moving songs around needs no new lookup
  const refresh = useCallback(() => {
    const id = ++asked.current;  // only the newest answer counts
    return invoke<Info>("detail", { path: track.path, mode, skip: skipped.split("\n").filter(Boolean) }).then(
      (r) => { if (id === asked.current) { setInfo(r); setInfoError(""); } },
      (e) => { if (id === asked.current) setInfoError(String(e)); });
  }, [track.path, mode, skipped]);
  useEffect(() => {
    const timer = window.setTimeout(refresh, 150);  // so holding an arrow key doesn't look up every song passed
    return () => clearTimeout(timer);
  }, [refresh]);

  const run = (label: string, job: () => Promise<unknown>) => {
    setBusy(label); setError(""); setMessage(""); setConfirming(false);
    job().catch((e) => setError(String(e))).finally(() => setBusy(""));
  };
  const playFrom = (s: number) => {
    const el = audio.current;
    if (!el) return;
    el.currentTime = s;
    el.play().catch((e) => setError(`Could not play this file: ${e.message}`));
  };

  const a = track.analysis;
  const existing = info?.existing ?? [];
  const cues = (a?.cues ?? []).map(([name, suggested]) => {
    const ms = edits[name]?.ms ?? suggested;
    const taken = existing.some((c) => Math.abs(c.ms - ms) <= 100);
    return { name, ms, taken, on: !taken && (edits[name]?.on ?? !GUESSES.includes(name)) };
  });
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      const el = audio.current;
      if (!freeKey(e) || !el) return;
      if (e.key === " ") {
        e.preventDefault();
        if (el.paused) playFrom(el.currentTime); else el.pause();
      }
      const cue = existing.find((c) => String(c.pad) === e.key);
      if (cue) playFrom(cue.ms / 1000);
    };
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  });
  const chosen = cues.filter((c) => c.on);
  const end = Math.max(length, ...cues.map((c) => c.ms / 1000), ...existing.map((c) => c.ms / 1000), 1);
  const edit = (name: string, patch: { ms?: number; on?: boolean }) => {
    setConfirming(false);
    setEdits((e) => ({ ...e, [name]: { ...e[name], ...patch } }));
  };
  const nudge = (name: string, ms: number, bars: number) => {
    const moved = Math.round(ms + bars * a!.bar_ms);
    if (moved < 0 || moved / 1000 >= end) return;
    edit(name, { ms: moved });
    playFrom(moved / 1000);
  };

  return (
    <>
      <h2 className="title">{track.title}</h2>
      <p className="by">{track.artist || "Unknown artist"}</p>
      <p className="facts"><b>{bpmText(track.bpm)}</b> BPM <b>{track.key ?? "–"}</b> key{track.energy && <> <b>{track.energy}</b> energy</>}</p>
      <button className="action add" disabled={inSet(track)} onClick={() => onAdd(track)}>
        {inSet(track) ? `In ${setName}` : `Add to ${setName}`}</button>
      {copies.length > 1 && (
        <details className="copies">
          <summary>{copies.length} copies in your library</summary>
          {copies.map((c) => (
            <button key={c.path} title={c.path} disabled={c.path === track.path} onClick={() => onSelect(c.path)}>
              {c.path.split("/").slice(-2).join("/")}
              <small>{c.path === track.path ? "this one" : c.status === "cloud" ? "iCloud" : c.status === "missing" ? "missing" : c.cues ? `${c.cues} cues` : "no cues"}</small>
            </button>
          ))}
        </details>
      )}

      {track.status === "cloud" && <p className="note">This file is only in iCloud. Download it in Finder, then press Reload to play or analyze it.</p>}
      {track.status === "missing" && <p className="note">The file isn’t where Serato expects it.</p>}

      {track.status === "ok" && (
        <audio ref={audio} controls preload="metadata" src={convertFileSrc(track.path)}
          onTimeUpdate={(e) => setNow(e.currentTarget.currentTime)}
          onLoadedMetadata={(e) => Number.isFinite(e.currentTarget.duration) && setLength(e.currentTarget.duration)}
          onError={() => setError("Could not open this file for playback.")} />
      )}
      {(cues.length > 0 || existing.length > 0) && (
        <div className="bar">
          <i style={{ left: `${(now / end) * 100}%` }} />
          {existing.map((c) => <u key={c.pad} title={`In the song: ${c.name || `cue ${c.pad}`}`} style={{ left: `${c.ms / 10 / end}%` }} />)}
          {cues.map((c) => (
            <button key={c.name} title={c.name} aria-label={`Play from ${c.name}`} disabled={track.status !== "ok"}
              style={{ left: `${c.ms / 10 / end}%`, background: CUE_COLORS[c.name] }} onClick={() => playFrom(c.ms / 1000)} />
          ))}
        </div>
      )}

      {existing.length > 0 && (
        <section>
          <h3>Hot cues in the song</h3>
          <div className="cues">
            {existing.map((c) => (
              <button key={c.pad} onClick={() => playFrom(c.ms / 1000)}>
                <span className="pad">{c.pad}</span>{c.name || "No name"}<time>{clock(c.ms / 1000)}</time>
              </button>
            ))}
          </div>
        </section>
      )}

      <section>
        <h3>Suggested cues</h3>
        {cues.map((c) => (
          <div className="cue" key={c.name}>
            <input type="checkbox" aria-label={`Add ${c.name}`} checked={c.on} disabled={c.taken}
              onChange={(e) => edit(c.name, { on: e.target.checked })} />
            <button className="name" disabled={track.status !== "ok"} onClick={() => playFrom(c.ms / 1000)}>
              <span className="dot" style={{ background: CUE_COLORS[c.name] }} />{c.name}
              {c.taken ? <small>already there</small> : GUESSES.includes(c.name) && <small>guess</small>}
            </button>
            <button className="nudge" aria-label={`Move ${c.name} back one bar`} title="Back one bar" onClick={() => nudge(c.name, c.ms, -1)}>−</button>
            <time>{clock(c.ms / 1000)}</time>
            <button className="nudge" aria-label={`Move ${c.name} forward one bar`} title="Forward one bar" onClick={() => nudge(c.name, c.ms, 1)}>+</button>
          </div>
        ))}
        {track.status === "ok" && (
          <div className="actions">
            {!a && <button className="action" disabled={!!busy} onClick={() => run("analyze", () =>
              invoke<Analysis>("analyze", { path: track.path }).then((r) => onAnalysis(track.path, r)))}>
              {busy === "analyze" ? "Listening to the track…" : "Find cue points"}</button>}
            {chosen.length > 0 && info && !info.can_undo && !info.tag_error && !confirming && (
              <button className="action" disabled={!!busy} onClick={() => setConfirming(true)}>
                {busy === "write" ? "Adding…" : `Add ${chosen.length} cue${chosen.length > 1 ? "s" : ""} to song`}</button>
            )}
            {info?.can_undo && <button className="action" disabled={!!busy} onClick={() => run("undo", () =>
              invoke("undo_cues", { path: track.path }).then(() => { setMessage("Cues taken out again."); return refresh(); }))}>
              {busy === "undo" ? "Undoing…" : "Undo added cues"}</button>}
          </div>
        )}
        {confirming && (
          <div className="note">
            This changes the song file so Serato can see the cues. A backup is kept, and existing cues stay as they are. Serato has to be closed.
            <div className="actions">
              <button className="action" onClick={() => run("write", () =>
                invoke("write_cues", { path: track.path, cues: chosen.map((c) => [c.name, c.ms]) })
                  .then(() => { setMessage("Added. The cues will be on the pads next time you load this song in Serato."); return refresh(); }))}>
                Add to song</button>
              <button onClick={() => setConfirming(false)}>Cancel</button>
            </div>
          </div>
        )}
        {message && <p className="hint">{message}</p>}
        {info?.tag_error && <p className="error">{info.tag_error}</p>}
        {error && <p className="error">{error}</p>}
      </section>

      <section>
        <h3>Play next</h3>
        <EnergyChoice mode={mode} onMode={onMode} />
        {infoError && <p className="error">{infoError}</p>}
        {!info && !infoError && <p className="hint">Finding matches…</p>}
        {info?.matches.length === 0 && <p className="hint">{noMatch(mode, track.energy)}</p>}
        {info && <Matches list={info.matches} byPath={byPath} onSelect={onSelect} onAdd={onAdd} inSet={inSet} setName={setName} />}
      </section>
    </>
  );
}
