import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { anyFilter, decade, filterTracks, nearMatches, NO_CRATE, NO_FILTERS, oneCopyEach, PROVEN, searchText, yearOf, type Filters } from "./filter";
import { compare, NO_REC, type RecFilter } from "./mix";
import Inspector from "./Inspector";
import Live from "./Live";
import Rate from "./Rate";
import { ratedCount } from "./rating";
import { bestPlaces } from "./order";
import Palette, { type Command } from "./Palette";
import SetView from "./SetView";
import Settings, { Shortcuts, type Theme } from "./Settings";
import Sidebar, { type SmartCrate } from "./Sidebar";
import TrackTable, { sortTracks, type ColumnId, type Sort } from "./TrackTable";
import { topGenres, type Desk } from "./Transitions";
import { arrange, cleanCopy, findSong, freeName, insert, landing, newSet } from "./sets";
import { usePlayer } from "./player";
import { Dialog, Divider, freeKey, Icon, MenuHost, openMenu, Slow, usePersist, type MenuItem } from "./ui";
import type { AiState, Analysis, DjSet, Draft, Library, LiveState, SetItem, Track } from "./types";
import "./App.css";

const KEYS = Array.from({ length: 12 }, (_, i) => [`${i + 1}A`, `${i + 1}B`]).flat();
const LEVELS: [string, [number, number]][] = [["Any energy", [0, 0]], ["Low, 1 to 3", [1, 3]], ["Medium, 4 to 7", [4, 7]], ["High, 8 to 10", [8, 10]],
  ...Array.from({ length: 10 }, (_, i): [string, [number, number]] => [`Only ${i + 1}`, [i + 1, i + 1]])];
const NAV = { min: 200, max: 340, usual: 236 }, INSPECTOR = { min: 340, max: 520, usual: 372 };

export default function App() {
  const [lib, setLib] = useState<Library | null>(null);
  const [readAt, setReadAt] = useState(Date.now());
  const [loadError, setLoadError] = useState("");
  const [crate, setCrate] = useState<string | null>(null);
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [smart, setSmart] = usePersist<SmartCrate[]>("smartCrates", []);
  const [naming, setNaming] = useState<string | null>(null);
  const [sort, setSort] = usePersist<Sort>("sort", { by: "title", dir: 1 });
  const [columns, setColumns] = usePersist<ColumnId[]>("columns", ["title", "artist", "bpm", "key", "energy", "time", "cues"]);
  const [height, setHeight] = usePersist("rowHeight", 32);
  const [navWidth, setNavWidth] = usePersist("navWidth", NAV.usual);
  const [sideWidth, setSideWidth] = usePersist("inspectorWidth", INSPECTOR.usual);
  const [navOpen, setNavOpen] = usePersist("navOpen", true);
  const [sideOpen, setSideOpen] = usePersist("inspectorOpen", true);
  const [theme, setTheme] = usePersist<Theme>("theme", "dark");
  const [systemDark, setSystemDark] = useState(() => matchMedia("(prefers-color-scheme: dark)").matches);
  const [allCopies, setAllCopies] = usePersist("allCopies", false);
  const [selected, setSelected] = useState<string | null>(null);
  const [belongs, setBelongs] = useState<{ crate: string; paths: string[] | null; ranked: boolean } | null>(null);  // songs that may belong in a crate; paths: null while looking
  const [marks, setMarks] = useState<Set<string>>(new Set());
  const [compared, setCompared] = useState<string | null>(null);
  const [wish, setWish] = useState<RecFilter>(NO_REC);
  const [reveal, setReveal] = useState(0);
  const [reviewing, setReviewing] = useState(false);  // cues for a whole set: the song panel would show a second, separate plan
  const [palette, setPalette] = useState(false);
  const [dialog, setDialog] = useState<"settings" | "keys" | "rate" | null>(null);
  const closeDialog = useCallback(() => setDialog(null), []);
  const [seconds, setSeconds] = usePersist("playTime", 90);
  const [cleanSets, setCleanSets] = usePersist("cleanSets", false);
  const [liveSide, setLiveSide] = usePersist("liveInspector", false);  // Live has its own list of next songs, so the panel starts closed there
  const [scanning, setScanning] = useState(false);
  const [size, setSize] = useState(innerWidth);
  const search = useRef<HTMLInputElement>(null);
  const [view, setView] = useState<"library" | "live" | "set">("library");
  const [sets, setSets] = useState<DjSet[]>([]);
  const [setId, setSetId] = useState<string | null>(() => localStorage.getItem("activeSet"));
  const [setsError, setSetsError] = useState("");
  const [part, setPart] = useState<string | null>(null);  // the section you last picked, which new songs join
  const [past, setPast] = useState<Record<string, DjSet[]>>({});
  const [ai, setAi] = useState<AiState>({ connected: null, providers: [] });
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const saving = useRef<Promise<void>>(Promise.resolve());
  const [live, setLive] = useState<LiveState | null>(null);
  const [liveError, setLiveError] = useState("");
  const player = usePlayer();

  const load = useCallback(() => {
    setLoadError("");
    const read = () => invoke<Library>("library").then((l) => { setLib(l); setReadAt(Date.now()); });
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
    const wide = () => setSize(innerWidth), media = matchMedia("(prefers-color-scheme: dark)"), dark = () => setSystemDark(media.matches);
    window.addEventListener("resize", wide); media.addEventListener("change", dark);
    return () => { window.removeEventListener("resize", wide); media.removeEventListener("change", dark); };
  }, []);
  const look = theme === "system" ? (systemDark ? "dark" : "light") : theme;
  document.documentElement.dataset.theme = look;  // before drawing, so the waveform reads the right colors

  const byPath = useMemo(() => new Map(lib?.tracks.map((t) => [t.path, t])), [lib]);
  const crateNames = useMemo(() => Object.keys(lib?.crates ?? {}), [lib]);
  const crateSets = useMemo(() => {
    const all = new Map(Object.entries(lib?.crates ?? {}).map(([n, p]) => [n, new Set(p)])), used = new Set([...all.values()].flatMap((s) => [...s]));
    const songs = new Set(lib?.tracks.filter((t) => used.has(t.path)).map((t) => t.song));  // a copy in a crate counts for the song
    return all.set(NO_CRATE, new Set(lib?.tracks.filter((t) => !songs.has(t.song)).map((t) => t.path)));
  }, [lib]);
  const inside = useCallback((c: string, path: string) => !!crateSets.get(c)?.has(path), [crateSets]);
  const genres = useMemo(() => topGenres(lib?.tracks ?? []), [lib]);
  const texts = useMemo(() => {
    const within = new Map<string, string[]>();
    for (const [name, paths] of Object.entries(lib?.crates ?? {}))
      for (const p of paths) within.set(p, [...(within.get(p) ?? []), name]);
    return new Map(lib?.tracks.map((t) => [t.path, searchText(t, within.get(t.path) ?? [])]));
  }, [lib]);
  const copies = useMemo(() => {
    const m = new Map<string, Track[]>();
    for (const t of lib?.tracks ?? []) { const l = m.get(t.song); if (l) l.push(t); else m.set(t.song, [t]); }
    return m;
  }, [lib]);
  const versions = useMemo(() => {  // every version of a song: clean, explicit, intro edits
    const m = new Map<string, Track[]>();
    for (const t of lib?.tracks ?? []) { const l = m.get(t.base); if (l) l.push(t); else m.set(t.base, [t]); }
    return m;
  }, [lib]);
  const counts = useMemo(() => new Map([...crateSets].map(([name, paths]) => {
    const known = [...paths].map((p) => byPath.get(p)).filter((t) => !!t);
    return [name, allCopies ? known.length : new Set(known.map((t) => t.song)).size];
  })), [crateSets, byPath, allCopies]);
  const total = allCopies ? lib?.tracks.length ?? 0 : copies.size;

  const compareTo = compared ? byPath.get(compared) ?? null : null;
  const years = useMemo(() => [...new Set(lib?.tracks.map(yearOf).filter((y) => y !== null))].sort((a, b) => b - a), [lib]);
  const near = useMemo(() => nearMatches(filters.text, texts), [filters.text, texts]);
  const rows = useMemo(() => {
    if (!lib) return [];
    if (belongs) {
      const songs = (belongs.paths ?? []).map((p) => byPath.get(p)).filter((t) => !!t), found = filterTracks(songs, filters, texts, near);
      return belongs.ranked ? found : sortTracks(found, sort, compareTo);
    }
    const inCrate = crate === null ? null : crateSets.get(crate) ?? new Set<string>();
    const found = filterTracks(inCrate ? lib.tracks.filter((t) => inCrate.has(t.path)) : lib.tracks, filters, texts, near);
    return sortTracks(allCopies ? found : oneCopyEach(found), sort, compareTo);
  }, [lib, crate, crateSets, filters, sort, texts, near, allCopies, compareTo, belongs, byPath]);

  const saveAnalysis = useCallback((path: string, analysis: Analysis) => {
    setLib((l) => l && { ...l, tracks: l.tracks.map((t) => (t.path === path ? { ...t, analysis } : t)) });
  }, []);

  const saveAnalyses = useCallback((found: Record<string, Analysis>) => {
    setLib((l) => l && { ...l, tracks: l.tracks.map((t) => (found[t.path] ? { ...t, analysis: found[t.path] } : t)) });
  }, []);

  /** Your own word on songs. It is kept beside your sets, and the song files are not touched. Null takes it back. */
  const mark = useCallback((songs: Track[], say: { energy: number | null } | { label: "clean" | "dirty" | null }) => {
    return invoke<void>("mark", { ask: { paths: songs.map((t) => t.path), ...say } }).then(() => {
      if ("energy" in say ? say.energy === null : say.label === null) return invoke<Library>("library").then(setLib);  // the original has to be read again
      const paths = new Set(songs.map((t) => t.path)), bases = new Set(songs.map((t) => t.base));
      setLib((l) => l && { ...l, tracks: l.tracks.map((t) => "energy" in say ? (bases.has(t.base) ? { ...t, energy: say.energy, rated: true } : t)
        : paths.has(t.path) ? { ...t, label: say.label!, checked: true } : t) });
    });
  }, []);
  const rate = useCallback((t: Track, energy: number) => mark([t], { energy }), [mark]);

  const active = sets.find((s) => s.id === setId);
  const latest = useRef<DjSet | undefined>(undefined);  // up to date even before the next redraw
  latest.current = active;
  const allSets = useRef(sets);  // the same, for every set
  allSets.current = sets;
  useEffect(() => { invoke<AiState>("ai").then(setAi, () => {}); }, []);
  useEffect(() => {
    invoke<{ sets: DjSet[]; unreadable: string[] }>("sets").then((r) => {
      setSets(r.sets);
      setSetId((id) => (r.sets.some((s) => s.id === id) ? id : r.sets[r.sets.length - 1]?.id ?? null));
      if (r.unreadable.length) setSetsError(`Couldn’t read ${r.unreadable.join(", ")} in the sets folder.`);
    }, (e) => setSetsError(String(e)));
  }, []);
  useEffect(() => { if (setId) localStorage.setItem("activeSet", setId); }, [setId]);

  /** Shows the new version at once and saves it. Saves run one after another so an older one can't win. */
  const store = (next: DjSet) => {
    if (!latest.current || latest.current.id === next.id) latest.current = next;
    allSets.current = allSets.current.some((s) => s.id === next.id) ? allSets.current.map((s) => (s.id === next.id ? next : s)) : [...allSets.current, next];
    setSets((l) => (l.some((s) => s.id === next.id) ? l.map((s) => (s.id === next.id ? next : s)) : [...l, next]));
    saving.current = saving.current.catch(() => {}).then(() => invoke<void>("save_set", { set: next }))
      .then(() => setSetsError(""));
    saving.current.catch((e) => setSetsError(`This set isn’t saved: ${e}`));
  };
  const changeSet = (old: DjSet, patch: Partial<DjSet>) => {
    setPast((p) => ({ ...p, [old.id]: [...(p[old.id] ?? []).slice(-49), old] }));
    const next = { ...old, ...patch };
    store({ ...next, items: arrange(next.items, next.sections) });
  };
  const undoSet = (id: string) => {
    const before = past[id]?.slice(-1)[0];
    if (!before) return;
    setPast((p) => ({ ...p, [id]: p[id].slice(0, -1) }));
    setDrafts((d) => (d[id]?.since == null ? { ...d, [id]: { since: null, message: "", error: "" } } : d));
    store(before);
  };
  const createSet = (wanted = "New set") => {
    const made = newSet(freeName(wanted, allSets.current.map((s) => s.name)), seconds, cleanSets);
    setSetId(made.id);
    return made;
  };
  const duplicateSet = (from: DjSet) => {
    store({ ...from, id: createSet().id, name: freeName(`${from.name.slice(0, 70)} copy`, allSets.current.map((s) => s.name)), created: Date.now() });
    setView("set");
  };
  /** Asks the connected AI to plan or change a set. It carries on if you look at something else meanwhile; Undo takes it back. */
  const askAi = async (from: DjSet, prompt: string) => {
    const report = (d: Partial<Draft>) => setDrafts((all) => ({ ...all, [from.id]: { since: null, message: "", error: "", ...d } }));
    report({ since: Date.now() });
    try {
      const r = await invoke<{ name: string; items: SetItem[]; summary: string; cost: number | null; tokens: number | null; dropped: number }>(
        "draft_set", { ask: { prompt, seconds: from.seconds, items: from.items, sections: from.sections ?? [], clean: !!from.clean } });
      const now = allSets.current.find((s) => s.id === from.id);
      if (!now) return;  // deleted meanwhile
      const unnamed = /^New set( \d+)?$/.test(now.name) && r.name;
      changeSet(now, { items: r.items, ...(unnamed ? { name: r.name } : {}) });
      const used = r.cost !== null ? `Cost ${r.cost < 0.01 ? "under 1 cent" : `about $${r.cost.toFixed(2)}`}.` : r.tokens ? `Used ${r.tokens.toLocaleString()} tokens.` : "";
      const more = [used, r.dropped ? `${r.dropped} suggestion${r.dropped > 1 ? "s" : ""} left out: not in your library, or repeated.` : "",
        now.items !== from.items ? "You changed the set meanwhile: Undo brings your version back." : ""].filter(Boolean).join(" ");
      report({ message: `${r.summary}${more && ` (${more})`}` });
      return true;
    } catch (e) { report({ error: String(e) }); }
  };
  const deleteSet = (id: string) => {
    saving.current = saving.current.catch(() => {}).then(() => invoke<void>("delete_set", { id }));
    saving.current.then(() => { setSets((l) => l.filter((s) => s.id !== id)); setView("library"); },
      (e) => setSetsError(`Couldn’t delete the set: ${e}`));
  };
  /** Adds songs to a set: after the selected one when the set is showing, otherwise at the end of a section or the set. Repeats are left out. */
  const addSongs = (songs: Track[], to?: DjSet, section?: string) => {
    const current = to ?? latest.current;
    const target = current ?? createSet();
    let items = target.items;
    let at = !section && view === "set" && target.id === setId ? items.findIndex((i) => i.path === selected) + 1 : 0;
    const end = section ?? landing(target, part);
    for (const song of songs) {
      const t = target.clean ? cleanCopy(song, versions) : song;
      if (findSong(items, t, byPath) >= 0) continue;
      items = at ? insert(items, t, at) : insert(items, t, items.length, end);
      if (at) at++;
    }
    if (items === target.items) return;
    if (current) changeSet(target, { items }); else store({ ...target, items });
  };
  const addToSet = (t: Track) => addSongs([t]);
  const startSet = (songs: Track[], name?: string) => {
    const made = createSet(name);
    let items: SetItem[] = [];
    for (const song of songs) { const t = made.clean ? cleanCopy(song, versions) : song; if (findSong(items, t, byPath) < 0) items = insert(items, t, items.length); }
    store({ ...made, items });
    setView("set");
  };
  const have = useMemo(() => {
    const s = new Set<string>();
    for (const i of active?.items ?? []) { s.add(i.path); const b = byPath.get(i.path)?.base; if (b) s.add(b); }
    return s;
  }, [active?.items, byPath]);
  const inSet = useCallback((t: Track) => have.has(t.path) || have.has(t.base), [have]);
  const setTracks = useMemo(() => active?.items.map((i) => byPath.get(i.path)), [active?.items, byPath]);
  const chosen = selected ? byPath.get(selected) : undefined;
  /** Where the selected song would fit in the open set. */
  const places = useMemo(() => {
    if (!active || !chosen || !setTracks || setTracks.length < 2 || inSet(chosen)) return [];
    const t = active.clean ? cleanCopy(chosen, versions) : chosen, { items } = active;
    return bestPlaces(setTracks, t).map((at) => {
      const [a, b] = [setTracks[at - 1], setTracks[at]];
      return { at, label: at ? `after ${items[at - 1].title}` : `first, before ${items[0].title}`,
        how: [a && `${compare(a, t).technique} in`, b && `${compare(t, b).technique.toLowerCase()} into ${items[at].title}`].filter(Boolean).join(", ") };
    });
  }, [active, chosen, setTracks, inSet, versions]);
  const placeSong = (at: number) => {
    if (!active || !chosen) return;
    changeSet(active, { items: insert(active.items, active.clean ? cleanCopy(chosen, versions) : chosen, at, active.items[at ? at - 1 : 0]?.section) });
  };
  const setName = active?.name ?? "a new set";

  const set = (patch: Partial<Filters>) => setFilters((f) => ({ ...f, ...patch }));
  const filtered = anyFilter(filters);
  const smartOn = view === "library" && crate === null && filtered
    ? smart.find((s) => JSON.stringify({ ...NO_FILTERS, ...s, name: 0 }) === JSON.stringify({ ...NO_FILTERS, ...filters, name: 0 }))?.name ?? null : null;
  const track = selected ? byPath.get(selected) : undefined;
  const open = useCallback((path: string) => { setSelected(path); setMarks(new Set()); setReveal((n) => n + 1); }, []);
  const goCrate = (name: string | null) => { setView("library"); setCrate(name); setBelongs(null); setMarks(new Set()); };
  const findBelongs = (name: string) => {
    goCrate(name); setFilters(NO_FILTERS); setBelongs({ crate: name, paths: null, ranked: true });
    const done = (paths: string[]) => setBelongs((b) => (b?.crate === name ? { ...b, paths } : b));
    invoke<string[]>("belongs", { name }).then(done, (e) => { done([]); setLoadError(String(e)); });
  };
  const goSong = useCallback((path: string) => {  // shows it in the list even if it was filtered out
    setView("library"); setCrate(null); setBelongs(null); setFilters(NO_FILTERS); setMarks(new Set()); setSelected(path); setTimeout(() => setReveal((n) => n + 1));
  }, []);
  const focusSearch = () => { setView("library"); setTimeout(() => { search.current?.focus(); search.current?.select(); }); };
  const toggleCompare = (path: string) => {
    if (compared === path) { setCompared(null); if (sort.by === "mix") setSort({ by: "title", dir: 1 }); } else setCompared(path);
  };
  const marked = rows.filter((t) => marks.has(t.path));

  const songMenu = (e: MouseEvent, t: Track, more: MenuItem[] = []) => {
    const many = marks.has(t.path) && marked.length > 1 ? marked : [t], one = many.length === 1;
    const within = one ? crateNames.filter((c) => inside(c, t.path)) : [];
    openMenu(e, (): MenuItem[] => [
      ...more, ...(one ? [{ label: player.playing && player.path === t.path ? "Pause" : "Play", keys: "Space", disabled: t.status !== "ok", run: () => player.toggle(t.path) }] : [{ head: `${many.length} songs` }]),
      { label: one && inSet(t) ? `Already in ${setName}` : `Add to ${setName}`, keys: "↩", disabled: many.every(inSet), run: () => addSongs(many) },
      ...sets.filter((s) => s.id !== setId).slice(0, 6).map((s) => ({ label: `Add to ${s.name}`, run: () => addSongs(many, s) })),
      { label: one ? "New set starting with this" : "New set from these", run: () => startSet(many) },
      "-", { head: "Version" },
      ...([["clean", "Mark as clean"], ["dirty", "Mark as explicit"]] as const).map(([label, text]) => ({ label: text, checked: many.every((x) => x.label === label),
        run: () => { mark(many, { label }).catch((x) => setLoadError(`Couldn’t save that: ${x}`)); } })),
      ...(many.some((x) => x.checked) ? [{ label: "Go by the name again", run: () => { mark(many, { label: null }).catch((x) => setLoadError(`Couldn’t save that: ${x}`)); } }] : []),
      ...(one ? ["-" as const,
        { label: compared === t.path ? "Stop comparing" : "Compare with this song", keys: "C", run: () => toggleCompare(t.path) },
        { label: `More by ${t.artist}`, disabled: !t.artist, run: () => { goCrate(null); setFilters({ ...NO_FILTERS, text: t.artist }); } },
        "-" as const, ...(within.length ? [{ head: "In these crates" }, ...within.slice(0, 8).map((c) => ({ label: c, run: () => { goCrate(c); setFilters(NO_FILTERS); setTimeout(() => setReveal((n) => n + 1)); } })), "-" as const] : []),
        { label: "Show in Finder", disabled: t.status === "missing", run: () => { revealItemInDir(t.path).catch((x) => setLoadError(`Couldn’t show the file: ${x}`)); } },
        { label: "Copy artist and title", run: () => { navigator.clipboard.writeText([t.artist, t.title].filter(Boolean).join(" - ")).catch(() => {}); } }] : []),
    ]);
  };

  const sideOn = view === "live" ? liveSide : sideOpen, setSideOn = view === "live" ? setLiveSide : setSideOpen;
  const mayUndo = view === "set" && !!active && !!past[active.id]?.length;
  /** Everything the Mac menus and the ⌘ keys do. Pressing ⌘N can arrive both ways at once, so a quick repeat is skipped. */
  const ran = useRef({ id: "", at: 0 });
  const command = (id: string) => {
    const now = Date.now(), again = ran.current.id === id && now - ran.current.at < 250;
    ran.current = { id, at: now };
    const job = ({ settings: () => setDialog("settings"), keys: () => setDialog("keys"), find: focusSearch, palette: () => setPalette((p) => !p), sidebar: () => setNavOpen((o) => !o),
      inspector: () => { if (!reviewing) setSideOn((o) => !o); }, "new-set": () => startSet([]), "duplicate-set": () => active && duplicateSet(active), "undo-set": () => mayUndo && undoSet(active!.id),
      reload: load, songs: () => { goCrate(null); setFilters(NO_FILTERS); }, live: () => setView("live") } as Record<string, () => void>)[id];
    if (again || !job || (!lib && id !== "reload")) return;
    setDialog(null);
    if (id !== "palette") setPalette(false);
    job();
  };
  const doCommand = useRef(command);
  doCommand.current = command;
  useEffect(() => {
    const off = listen<string>("menu", (e) => doCommand.current(e.payload));
    off.catch(() => {});
    return () => { off.then((stop) => stop(), () => {}); };
  }, []);
  useEffect(() => { invoke("menu_state", { set: !!lib && !!active, undo: mayUndo }).catch(() => {}); }, [lib, active, mayUndo]);

  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase(), typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
      if (e.metaKey && !e.altKey && !e.ctrlKey) {
        const id = ({ k: "palette", f: "find", b: "sidebar", i: "inspector", n: "new-set", d: "duplicate-set", r: "reload", ",": "settings", 1: "songs", 2: "live" } as Record<string, string>)[k];
        if (id && !e.shiftKey) { e.preventDefault(); if (!e.repeat) command(id); } else if (k === "z" && !e.shiftKey && !typing && mayUndo) { e.preventDefault(); undoSet(active!.id); }
        return;
      }
      if (e.key === "/" && freeKey(e)) { e.preventDefault(); focusSearch(); }
      if (k === "c" && freeKey(e) && selected && !e.repeat) toggleCompare(selected);
    };
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  });

  if (!lib) {
    return (
      <div className="splash" data-tauri-drag-region>
        {loadError
          ? <><h1>Phrase Pilot can’t show your music yet</h1><p>{loadError}</p><button className="action" onClick={load}>Try again</button></>
          : <><p>Reading your Serato library…</p><p><Slow /></p></>}
      </div>
    );
  }

  const desk: Desk = { byPath, inside, crates: crateNames, genres, wish, onWish: setWish, player, setName, inSet, onAdd: addToSet, onOpen: (path) => { open(path); if (view === "live") setLiveSide(true); } };
  const commands: Command[] = palette ? [
    { group: "Actions", label: "Search songs", keys: "⌘F", run: focusSearch },
    { group: "Actions", label: "New set", keys: "⌘N", run: () => startSet([]) },
    ...(active ? [{ group: "Actions" as const, label: `Duplicate “${active.name}”`, keys: "⌘D", run: () => duplicateSet(active) }] : []),
    ...(track ? [{ group: "Actions" as const, label: `Add “${track.title}” to ${setName}`, keys: "↩", run: () => addToSet(track) },
      { group: "Actions" as const, label: compared === track.path ? "Stop comparing" : `Compare with “${track.title}”`, keys: "C", run: () => toggleCompare(track.path) }] : []),
    ...(filtered ? [{ group: "Actions" as const, label: "Clear filters", run: () => setFilters(NO_FILTERS) }] : []),
    { group: "Actions", label: navOpen ? "Hide sidebar" : "Show sidebar", keys: "⌘B", run: () => setNavOpen(!navOpen) },
    { group: "Actions", label: sideOn ? "Hide inspector" : "Show inspector", keys: "⌘I", run: () => setSideOn(!sideOn) },
    ...(["dark", "light", "system"] as const).filter((t) => t !== theme).map((t) => ({ group: "Actions" as const, label: t === "system" ? "Theme: follow macOS" : `Theme: ${t}`, run: () => setTheme(t) })),
    { group: "Actions", label: allCopies ? "Show one copy of each song" : "Show every copy", run: () => setAllCopies(!allCopies) },
    { group: "Actions", label: "Read the library again", keys: "⌘R", run: load },
    { group: "Actions", label: "Settings…", keys: "⌘,", run: () => setDialog("settings") },
    { group: "Actions", label: "Rate energy by ear…", run: () => setDialog("rate") },
    { group: "Actions", label: "Song backups…", run: () => setDialog("settings") },
    { group: "Actions", label: "Keyboard shortcuts", run: () => setDialog("keys") },
    { group: "Go to", label: "All songs", run: () => { goCrate(null); setFilters(NO_FILTERS); } },
    { group: "Go to", label: "Live in Serato", run: () => setView("live") },
    ...sets.map((s) => ({ group: "Go to" as const, label: `Set: ${s.name}`, run: () => { setSetId(s.id); setView("set"); } })),
    ...crateNames.map((c) => ({ group: "Go to" as const, label: `Crate: ${c}`, run: () => goCrate(c) })),
  ] : [];

  const room = Math.max(INSPECTOR.min, Math.min(sideWidth, size - (navOpen ? navWidth : 0) - 420));
  const heard = player.path && player.path !== selected ? byPath.get(player.path) : undefined;
  const title = view === "live" ? "Live in Serato" : view === "set" ? "" : smartOn ?? (crate ? crate.split(" / ").slice(-1)[0] : "All songs");
  const parent = view === "library" && crate?.includes(" / ") ? crate.split(" / ").slice(0, -1).join(" / ") : "";
  return (
    <div className={`app ${navOpen ? "" : "no-nav"}`} style={{ "--nav": `${navWidth}px`, "--inspector": `${room}px` } as CSSProperties}>
      {navOpen && <>
        <Sidebar place={{ view, crate }} crates={crateNames} counts={counts} total={total} sets={sets} setId={setId} smart={smart} smartOn={smartOn}
          live={live} readAt={readAt} reading={scanning ? "Checking for new songs…" : ""} problem={loadError || setsError || (lib.damaged?.length ? `Couldn’t read ${lib.damaged.length === 1 ? "the crate" : "these crates:"} ${lib.damaged.join(", ")}. The rest are fine.` : "")}
          onAll={() => { goCrate(null); setFilters(NO_FILTERS); }} onLive={() => setView("live")} onCrate={goCrate}
          onSet={(id) => { setSetId(id); setView("set"); }} onNewSet={() => startSet([])}
          onSmart={({ name: _, ...f }) => { goCrate(null); setFilters({ ...NO_FILTERS, ...f }); }} onSmartRemove={(name) => setSmart((l) => l.filter((x) => x.name !== name))}
          onDropSet={(id, paths) => {
            const songs = paths.map((p) => byPath.get(p)).filter((t) => !!t), to = sets.find((s) => s.id === id);
            if (!songs.length) return;
            if (to) addSongs(songs, to); else startSet(songs);
          }}
          onDuplicate={duplicateSet} onBelongs={findBelongs} onCrateToSet={(name) => startSet(oneCopyEach(lib.crates[name].map((p) => byPath.get(p)).filter((t) => !!t)), name.split(" / ").slice(-1)[0])} onReload={load} />
        <Divider side="left" label="Sidebar width" width={navWidth} onWidth={setNavWidth} {...NAV} />
      </>}

      <main>
        <div className="toolbar" data-tauri-drag-region>
          <button className="icon-button" aria-label={navOpen ? "Hide sidebar" : "Show sidebar"} title="Sidebar (⌘B)" onClick={() => setNavOpen(!navOpen)}><Icon name="left" /></button>
          <h1 data-tauri-drag-region>{parent && <small>{parent} /</small>}{title}</h1>
          <button className="command" title="Find anything (⌘K)" onClick={() => setPalette(true)}><Icon name="search" />Go to<kbd>⌘K</kbd></button>
          <button className="icon-button" aria-label={sideOn ? "Hide inspector" : "Show inspector"} title={reviewing ? "Hidden while you review a set’s cues" : "Inspector (⌘I)"} disabled={reviewing} onClick={() => setSideOn(!sideOn)}><Icon name="right" /></button>
        </div>

        {view === "live" ? <Live state={live} error={liveError} desk={desk} />
        : view === "set" && active ? (
          <SetView key={active.id} theme={look} onAnalyses={saveAnalyses} onReload={load} onReviewing={setReviewing} set={active} byPath={byPath} selected={selected} onSelect={setSelected} onMenu={songMenu} player={player}
            onChange={(patch) => changeSet(active, patch)} versions={versions} onDuplicate={() => duplicateSet(active)} onDelete={() => deleteSet(active.id)} crates={crateNames.filter((c) => counts.get(c))}
            onFill={(name, section) => addSongs(oneCopyEach(lib.crates[name].map((p) => byPath.get(p)).filter((t) => !!t)), active, section)}
            target={landing(active, part)} onTarget={setPart}
            onUndo={past[active.id]?.length ? () => undoSet(active.id) : null} flush={() => saving.current}
            draft={drafts[active.id]} onAsk={(prompt) => askAi(active, prompt)} ai={ai} onAi={(connected) => setAi((a) => ({ ...a, connected }))} />
        ) : <>
          <div className="filters">
            <label className="find"><Icon name="search" /><input type="search" className="main-search" ref={search} placeholder={crate ? "Search this crate" : "Search songs, artists, crates"} aria-label="Search songs"
              value={filters.text} onChange={(e) => set({ text: e.target.value })} onKeyDown={(e) => { if (e.key === "Escape") { set({ text: "" }); e.currentTarget.blur(); } }} />{!filters.text && <kbd>/</kbd>}</label>
            <span className={`bpm ${filters.min || filters.max ? "set" : ""}`}><input inputMode="decimal" placeholder="BPM" aria-label="Lowest BPM" value={filters.min} onChange={(e) => set({ min: e.target.value })} />
              <i>–</i><input inputMode="decimal" placeholder="to" aria-label="Highest BPM" value={filters.max} onChange={(e) => set({ max: e.target.value })} /></span>
            <select className={filters.key ? "set" : ""} aria-label="Mixes with key" value={filters.key} onChange={(e) => set({ key: e.target.value })}>
              <option value="">Any key</option>{KEYS.map((k) => <option key={k} value={k}>Mixes with {k}</option>)}</select>
            <select className={filters.energy[0] ? "set" : ""} aria-label="Energy" value={filters.energy.join()} onChange={(e) => set({ energy: e.target.value.split(",").map(Number) as [number, number] })}>
              {LEVELS.map(([label, v]) => <option key={label} value={v.join()}>{label}</option>)}</select>
            <select className={filters.cues ? "set" : ""} aria-label="Hot cues" value={filters.cues} onChange={(e) => set({ cues: e.target.value as Filters["cues"] })}>
              <option value="">Any cues</option><option value="yes">Has hot cues</option><option value="no">No hot cues</option></select>
            <select className={filters.year ? "set" : ""} aria-label="Year" value={filters.year} onChange={(e) => set({ year: e.target.value })}>
              <option value="">Any year</option>
              <optgroup label="Decade">{[...new Set(years.map(decade))].map((d) => <option key={d} value={d}>{d}</option>)}</optgroup>
              <optgroup label="Year">{years.map((y) => <option key={y} value={y}>{y}</option>)}</optgroup><option value="none">No year in the file</option></select>
            <select className={filters.version ? "set" : ""} aria-label="Clean or explicit" value={filters.version} onChange={(e) => set({ version: e.target.value as Filters["version"] })}>
              <option value="">Any version</option><option value="clean">Clean</option><option value="dirty">Explicit</option><option value="unknown">Not known</option></select>
            <select className={filters.plays ? "set" : ""} aria-label="How often you played it" value={filters.plays} onChange={(e) => set({ plays: e.target.value as Filters["plays"] })}>
              <option value="">Any plays</option><option value="proven">Proven ({PROVEN}+ sessions)</option><option value="some">Played before</option><option value="none">Never played</option></select>
            {filtered && naming === null && <><button className="link" onClick={() => setFilters(NO_FILTERS)}>Clear</button>
              {!smartOn && <button className="link" title="Keep these filters in the sidebar" onClick={() => setNaming("")}>Save</button>}</>}
            {naming !== null && <form onSubmit={(e) => {
              e.preventDefault();
              const name = naming.trim();
              if (name) { setSmart((l) => [...l.filter((s) => s.name !== name), { ...filters, name }]); setCrate(null); }
              setNaming(null);
            }}><input autoFocus placeholder="Name, then Enter" aria-label="Name for these filters" value={naming} onChange={(e) => setNaming(e.target.value)}
              onBlur={() => setNaming(null)} onKeyDown={(e) => e.key === "Escape" && setNaming(null)} /></form>}
          </div>
          {compareTo && <div className="comparing"><Icon name="compare" /><span>Comparing with <b>{compareTo.title}</b></span>
            <button className="link" onClick={() => setSort({ by: "mix", dir: 1 })}>Closest first</button><button className="link" onClick={() => toggleCompare(compareTo.path)}>Stop</button></div>}
          {belongs && <div className="comparing" role="status"><Icon name="crate" /><span>{!belongs.paths ? <>Looking for songs like the ones in <b>{belongs.crate}</b>…</>
            : belongs.paths.length ? <>These may belong in <b>{belongs.crate}</b>, likeliest first. Your crate isn’t changed.</> : <>Nothing in your library stands out as belonging in <b>{belongs.crate}</b>.</>}</span>
            {marked.length > 0 && <button className="link" title="Then export it, and Serato gets it as a new crate" onClick={() => { startSet([...lib.crates[belongs.crate].map((p) => byPath.get(p)).filter((t) => !!t), ...marked], `${belongs.crate.split(" / ").slice(-1)[0]} plus`); setBelongs(null); setMarks(new Set()); }}>New set: the crate and these {marked.length}</button>}
            <button className="link" onClick={() => setBelongs(null)}>Close</button></div>}
          {!!near?.size && rows.length > 0 && <div className="comparing" role="status"><Icon name="search" /><span>Nothing matches <b>{filters.text.trim()}</b> exactly. These are close.</span></div>}
          <TrackTable rows={rows} selected={selected} marks={marks} onSelect={setSelected} onMarks={setMarks} filters={filters} copies={allCopies ? null : copies}
            onAdd={() => (marked.length ? addSongs(marked) : track && addToSet(track))} onMenu={songMenu} onPlay={(t) => t.status === "ok" && player.play(t.path)}
            compareTo={compareTo} sort={belongs?.ranked ? null : sort} onSort={(s) => { setSort(s); setBelongs((b) => b && { ...b, ranked: false }); }} columns={columns} onColumns={setColumns} height={height} onHeight={setHeight} reveal={reveal}
            playing={player.playing ? player.path : null} inSet={inSet}
            empty={filtered ? <><p>No songs {crate ? `in ${crate} ` : ""}match your filters.</p><button onClick={() => setFilters(NO_FILTERS)}>Clear filters</button></> : <p>{lib.tracks.length ? belongs ? "" : "This crate is empty." : "Your Serato library has no songs yet. Add some in Serato, then read the library again with ⌘R."}</p>} />
          <footer className="status">
            {marks.size > 1 ? <><b>{marks.size.toLocaleString()} selected</b><button className="link" onClick={() => addSongs(marked)}>Add to {setName}</button>
              <button className="link" onClick={() => startSet(marked)}>New set</button><button className="link" onClick={() => setMarks(new Set())}>Clear selection</button></>
            : <><span>{rows.length.toLocaleString()} {allCopies ? "file" : "song"}{rows.length !== 1 && "s"}</span>
              <label><input type="checkbox" checked={allCopies} onChange={(e) => setAllCopies(e.target.checked)} />Every copy</label></>}
            {heard && player.playing && <button className="heard" title="Pause" onClick={player.pause}><Icon name="pause" /><span>{heard.title}</span></button>}
          </footer>
        </>}
      </main>

      {sideOn && !reviewing && <>
        <Divider side="right" label="Inspector width" width={room} onWidth={setSideWidth} {...INSPECTOR} />
        <aside aria-label="Selected song">
          {track ? <Inspector key={track.path} track={track} desk={desk} copies={copies.get(track.song) ?? []} hideSet={view === "set"} hideNext={view === "live"} theme={look}
              comparing={compared === track.path} onCompare={() => toggleCompare(track.path)} onMenu={songMenu} onSelect={setSelected} onAnalysis={saveAnalysis}
              onRate={(energy) => { mark([track], { energy }).catch((e) => setLoadError(`Couldn’t save that: ${e}`)); }} places={view === "live" ? [] : places} onPlace={placeSong} onWritten={load} />
            : <div className="blank"><p>Select a song to hear it, plan its cues and see what mixes after it.</p>
              <p>To start a set, press ⌘N, or right-click a crate and choose “Make a set from this crate”.</p>
              <Shortcuts /></div>}
        </aside>
      </>}
      <MenuHost />
      {dialog === "settings" && <Settings onClose={closeDialog} theme={theme} onTheme={setTheme} height={height} onHeight={setHeight} allCopies={allCopies} onAllCopies={setAllCopies}
        seconds={seconds} onSeconds={setSeconds} clean={cleanSets} onClean={setCleanSets} rated={ratedCount(lib.tracks)} onRate={() => setDialog("rate")} ai={ai} onAi={(connected) => setAi((a) => ({ ...a, connected }))} />}
      {dialog === "rate" && <Rate tracks={lib.tracks} player={player} onRate={rate} onClose={closeDialog} />}
      {dialog === "keys" && <Dialog title="Keyboard shortcuts" onClose={closeDialog}><Shortcuts all /></Dialog>}
      {palette && <Palette commands={commands} tracks={[...copies.values()].map((l) => l[0])} onSong={goSong} onClose={() => setPalette(false)} />}
    </div>
  );
}
