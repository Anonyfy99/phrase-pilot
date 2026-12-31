import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import "./App.css";

type Cue = [name: string, ms: number];
type Analysis = { bpm: number; bar_ms: number; cues: Cue[] };
type Track = {
  path: string; title: string; artist: string; genre: string; bpm: number; key: string | null;
  seconds: number | null; status: "ok" | "cloud" | "missing"; analysis: Analysis | null;
};
type Library = { tracks: Track[]; crates: Record<string, string[]> };
type Info = {
  matches: Match[]; existing: { pad: number; ms: number; name: string }[]; tag_error: string | null; can_undo: boolean;
};
type Deck = {
  id: number; path: string; title: string; artist: string; bpm: number; key: string; deck: string; played: boolean;
};
type LiveState = { running: boolean; decks: Deck[] };
type Match = { path: string; score: number; key_score: number; bpm_score: number };
type Filters = { text: string; min: string; max: string; key: string };
type SmartCrate = Filters & { name: string };
type SortKey = "title" | "artist" | "bpm" | "key";

const ROW = 44;
const NO_FILTERS: Filters = { text: "", min: "", max: "", key: "" };
const KEYS = Array.from({ length: 12 }, (_, i) => [`${i + 1}A`, `${i + 1}B`]).flat();
const CUE_COLORS: Record<string, string> = {
  INTRO: "var(--intro)", START: "var(--start)", DROP: "var(--drop)",
  BREAKDOWN: "var(--break)", "MIX OUT": "var(--mixout)",
};

/** Only the biggest rise and fall in loudness, so these start unticked. */
const GUESSES = ["DROP", "BREAKDOWN"];

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const bpmText = (b: number) => (b > 0 ? b.toFixed(b % 1 ? 1 : 0) : "–");
const keyRank = (k: string | null) => (k ? parseInt(k) * 2 + (k.endsWith("B") ? 1 : 0) : 99);

function keysMatch(a: string, b: string | null) {
  if (!b) return false;
  const [na, nb] = [parseInt(a), parseInt(b)];
  if (na === nb) return true;
  const step = Math.min((na - nb + 12) % 12, (nb - na + 12) % 12);
  return step === 1 && a.slice(-1) === b.slice(-1);
}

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
  const [showLive, setShowLive] = useState(false);
  const [live, setLive] = useState<LiveState | null>(null);
  const [liveError, setLiveError] = useState("");

  const load = useCallback(() => {
    setLoadError("");
    invoke<Library>("library").then(setLib, (e) => setLoadError(String(e)));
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
  useEffect(() => localStorage.setItem("smartCrates", JSON.stringify(smart)), [smart]);

  const byPath = useMemo(() => new Map(lib?.tracks.map((t) => [t.path, t])), [lib]);

  const rows = useMemo(() => {
    if (!lib) return [];
    const inCrate = crate === null ? null : new Set(lib.crates[crate]);
    const text = filters.text.trim().toLowerCase();
    const min = parseFloat(filters.min) || 0;
    const max = parseFloat(filters.max) || Infinity;
    const limited = min > 0 || max < Infinity;
    return lib.tracks
      .filter((t) =>
        (!inCrate || inCrate.has(t.path)) &&
        (!text || `${t.title} ${t.artist} ${t.genre}`.toLowerCase().includes(text)) &&
        (!limited || (t.bpm > 0 && t.bpm >= min && t.bpm <= max)) &&
        (!filters.key || keysMatch(filters.key, t.key)))
      .sort((a, b) => sort.dir * (
        sort.by === "bpm" ? a.bpm - b.bpm
        : sort.by === "key" ? keyRank(a.key) - keyRank(b.key)
        : a[sort.by].localeCompare(b[sort.by], undefined, { sensitivity: "base" })));
  }, [lib, crate, filters, sort]);

  const saveAnalysis = useCallback((path: string, analysis: Analysis) => {
    setLib((l) => l && { ...l, tracks: l.tracks.map((t) => (t.path === path ? { ...t, analysis } : t)) });
  }, []);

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
        <button className={showLive ? "on" : ""} onClick={() => setShowLive(true)}>
          <span>Live in Serato</span>{live?.decks.some((d) => d.played) && <em>playing</em>}
        </button>
        <button className={!showLive && crate === null && !filtered ? "on" : ""}
          onClick={() => { setShowLive(false); setCrate(null); setFilters(NO_FILTERS); }}>
          <span>All tracks</span><em>{lib.tracks.length}</em>
        </button>
        <h2>Smart crates</h2>
        {smart.map((s) => (
          <div className="smart" key={s.name}>
            <button onClick={() => {
              setShowLive(false);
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
          <button key={name} title={name} className={!showLive && crate === name ? "on" : ""}
            onClick={() => { setShowLive(false); setCrate(name); }}>
            <span>{name}</span><em>{paths.filter((p) => byPath.has(p)).length}</em>
          </button>
        ))}
      </nav>

      {showLive ? (
        <main><Live state={live} error={liveError} byPath={byPath} onSelect={setSelected} /></main>
      ) : <main>
        <div className="filters">
          <input type="search" placeholder="Search title, artist or genre" aria-label="Search"
            value={filters.text} onChange={(e) => set({ text: e.target.value })} />
          <input className="num" inputMode="decimal" placeholder="BPM from" aria-label="Lowest BPM"
            value={filters.min} onChange={(e) => set({ min: e.target.value })} />
          <input className="num" inputMode="decimal" placeholder="to" aria-label="Highest BPM"
            value={filters.max} onChange={(e) => set({ max: e.target.value })} />
          <select aria-label="Mixes with key" value={filters.key} onChange={(e) => set({ key: e.target.value })}>
            <option value="">Any key</option>
            {KEYS.map((k) => <option key={k} value={k}>Mixes with {k}</option>)}
          </select>
        </div>
        <div className="head">
          {header("title", "Title")}{header("artist", "Artist")}{header("bpm", "BPM")}{header("key", "Key")}
          <span className="col-time">Time</span>
        </div>
        <TrackList rows={rows} selected={selected} onSelect={setSelected} />
        <footer>{rows.length.toLocaleString()} tracks · read-only copy of your Serato library
          <button onClick={load}>Reload</button>
          {loadError && <span className="error">{loadError}</span>}
        </footer>
      </main>}

      <aside aria-label="Selected track">
        {track
          ? <Detail key={track.path} track={track} byPath={byPath} onSelect={setSelected} onAnalysis={saveAnalysis} />
          : <p className="empty">Pick a track to see what mixes well after it and where its cue points could go.</p>}
      </aside>
    </div>
  );
}

/** Draws only the visible rows, so thousands of tracks scroll smoothly. */
function TrackList({ rows, selected, onSelect }: {
  rows: Track[]; selected: string | null; onSelect: (path: string) => void;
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

  const first = Math.max(0, Math.floor(view.top / ROW) - 6);
  const shown = rows.slice(first, first + Math.ceil(view.height / ROW) + 12);
  return (
    <div className="list" ref={box} onScroll={(e) => {
      const top = e.currentTarget.scrollTop;
      setView((v) => ({ ...v, top }));
    }}>
      {!rows.length && <p className="empty">No tracks match these filters.</p>}
      <div style={{ height: rows.length * ROW, position: "relative" }}>
        {shown.map((t, i) => (
          <button key={t.path} className={`track ${t.status} ${t.path === selected ? "on" : ""}`}
            style={{ top: (first + i) * ROW }} onClick={() => onSelect(t.path)}>
            <span className="col-title">{t.title}
              {t.status !== "ok" && <small>{t.status === "cloud" ? "iCloud" : "missing"}</small>}</span>
            <span className="col-artist">{t.artist}</span>
            <span className="col-bpm">{bpmText(t.bpm)}</span>
            <span className="col-key">{t.key ?? "–"}</span>
            <span className="col-time">{t.seconds ? clock(t.seconds) : "–"}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function Matches({ list, byPath, onSelect }: {
  list: Match[]; byPath: Map<string, Track>; onSelect: (path: string) => void;
}) {
  return list.map((m) => {
    const t = byPath.get(m.path);
    return t && (
      <button className="match" key={m.path} onClick={() => onSelect(m.path)}>
        <span><b>{t.title}</b><small>{t.artist}{t.status === "cloud" && " · iCloud only"}</small></span>
        <span className="nums">{bpmText(t.bpm)}<small>{t.key}</small></span>
      </button>
    );
  });
}

/** What Serato is playing now and what could follow it. */
function Live({ state, error, byPath, onSelect }: {
  state: LiveState | null; error: string; byPath: Map<string, Track>; onSelect: (path: string) => void;
}) {
  const [found, setFound] = useState<{ id: number | null; matches: Match[] } | null>(null);
  const [matchError, setMatchError] = useState("");
  const current = state?.decks.find((d) => d.played);
  const onDecks = state?.decks.map((d) => d.id).join() ?? "";
  useEffect(() => {
    let live = true;
    setMatchError("");
    if (current) {
      invoke<{ id: number | null; matches: Match[] }>("live_matches").then(
        (r) => live && setFound(r), (e) => live && setMatchError(String(e)));
    }
    return () => { live = false; };
  }, [current?.id, onDecks]);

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
          {matchError && <p className="error">{matchError}</p>}
          {!matchError && found?.id !== current.id && <p className="hint">Finding matches…</p>}
          {found?.id === current.id && (found.matches.length
            ? <Matches list={found.matches} byPath={byPath} onSelect={onSelect} />
            : <p className="hint">Nothing unplayed in your library is close enough in key and tempo.</p>)}
        </section>
      )}
    </div>
  );
}

function Detail({ track, byPath, onSelect, onAnalysis }: {
  track: Track; byPath: Map<string, Track>;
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

  const refresh = useCallback(() => invoke<Info>("detail", { path: track.path }).then(
    setInfo, (e) => setInfoError(String(e))), [track.path]);
  useEffect(() => { refresh(); }, [refresh]);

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
      <p className="facts"><b>{bpmText(track.bpm)}</b> BPM <b>{track.key ?? "–"}</b> key</p>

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
        {infoError && <p className="error">{infoError}</p>}
        {!info && !infoError && <p className="hint">Finding matches…</p>}
        {info?.matches.length === 0 && <p className="hint">{track.bpm > 0 && track.key
          ? "Nothing in your library is close enough in key and tempo."
          : "Serato has no BPM or key for this track. Analyze it in Serato first."}</p>}
        {info && <Matches list={info.matches} byPath={byPath} onSelect={onSelect} />}
      </section>
    </>
  );
}
