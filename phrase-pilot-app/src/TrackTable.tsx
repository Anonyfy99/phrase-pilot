import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { bpmText, clock, compare, genreOf, percent } from "./mix";
import { tempoFit, yearOf, type Filters } from "./filter";
import { dragged, Energy, freeKey, Icon, openMenu, usePersist, Version } from "./ui";
import type { Track } from "./types";

export type ColumnId = "title" | "artist" | "bpm" | "key" | "energy" | "time" | "cues" | "plays" | "genre" | "year" | "added" | "album" | "mix";
type Column = { id: ColumnId; label: string; width: number; min: number; right?: boolean; tip?: string };
export const COLUMNS: Column[] = [
  { id: "title", label: "Title", width: 260, min: 150 },
  { id: "artist", label: "Artist", width: 150, min: 70 },
  { id: "mix", label: "Mix", width: 142, min: 110, tip: "Tempo difference and key against the song you’re comparing to" },
  { id: "bpm", label: "BPM", width: 58, min: 48, right: true },
  { id: "key", label: "Key", width: 46, min: 40, right: true, tip: "Camelot key" },
  { id: "energy", label: "Energy est.", width: 88, min: 60, tip: "1 to 10. An estimate of how dense it sounds, often too low for sparse songs that fill floors" },
  { id: "time", label: "Time", width: 54, min: 46, right: true },
  { id: "cues", label: "Cues", width: 50, min: 44, right: true, tip: "Hot cues in the file" },
  { id: "plays", label: "Plays", width: 52, min: 46, right: true, tip: "Sessions in Serato’s history you played it in, any version" },
  { id: "genre", label: "Genre", width: 100, min: 60 },
  { id: "album", label: "Album", width: 140, min: 70 },
  { id: "year", label: "Year", width: 50, min: 44, right: true },
  { id: "added", label: "Added", width: 88, min: 70, right: true },
];
export const DENSITIES = [["Compact", 26], ["Standard", 32], ["Roomy", 38]] as const;
export type Sort = { by: ColumnId; dir: 1 | -1 };

const keyRank = (k: string | null) => (k ? parseInt(k) * 2 + (k.endsWith("B") ? 1 : 0) : 99);
const byText = new Intl.Collator(undefined, { sensitivity: "base", numeric: true }).compare;
/** How far apart two songs are to mix: tempo in percent, plus a penalty when the keys don't fit. Smaller is closer. */
const closeness = (a: Track | null, b: Track) => {
  if (!a) return null;
  if (a.base === b.base) return -1;
  const m = compare(a, b);
  return m.tempo.delta === null ? null : Math.abs(m.tempo.delta) * 100 + { good: 0, ok: 2, unknown: 3, bad: 4 }[m.key.fit];
};
/** Songs missing the value always go last, whichever way the list is sorted. */
export function sortTracks(rows: Track[], { by, dir }: Sort, compareTo: Track | null): Track[] {
  const value = (t: Track): string | number | null => by === "title" ? t.title.trim() : by === "artist" ? t.artist.trim() || null : by === "album" ? t.album || null
    : by === "genre" ? genreOf(t) || null : by === "bpm" ? t.bpm || null : by === "key" ? (t.key ? keyRank(t.key) : null)
    : by === "time" ? t.seconds : by === "year" ? yearOf(t) : by === "mix" ? closeness(compareTo, t) : t[by];
  return rows.map((t) => [value(t), t] as const).sort(([a, x], [b, y]) =>
    (a === null ? 1 : 0) - (b === null ? 1 : 0) ||
    (a === null || b === null ? 0 : dir * (typeof a === "string" ? byText(a, b as string) : a - (b as number))) || byText(x.title, y.title)).map(([, t]) => t);
}

/** Draws only the visible rows, so thousands of songs scroll smoothly. */
export default function TrackTable({ rows, selected, marks, onSelect, onMarks, onAdd, onMenu, onPlay, filters, copies, compareTo, sort, onSort, columns, onColumns, height, onHeight, reveal, playing, inSet, empty }: {
  rows: Track[]; selected: string | null; marks: Set<string>; onSelect: (path: string) => void; onMarks: (m: Set<string>) => void;
  onAdd: () => void; onMenu: (e: MouseEvent, t: Track) => void; onPlay: (t: Track) => void; filters: Filters; copies: Map<string, Track[]> | null;
  compareTo: Track | null; sort: Sort | null; onSort: (s: Sort) => void; columns: ColumnId[]; onColumns: (c: ColumnId[]) => void;
  height: number; onHeight: (h: number) => void; reveal: number; playing: string | null; inSet: (t: Track) => boolean; empty: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null), anchor = useRef<string | null>(null);
  const [view, setView] = useState({ top: 0, height: 800 });
  const [widths, setWidths] = usePersist<Partial<Record<ColumnId, number>>>("columnWidths", {});
  const shown = useMemo(() => COLUMNS.filter((c) => c.id === "mix" ? compareTo : columns.includes(c.id)), [columns, compareTo]);
  const wide = (c: Column) => widths[c.id] ?? c.width;
  // text columns share the space left over until you size them; the title always takes what remains
  const share = (c: Column) => (widths[c.id] ? 0 : { title: 5, artist: 3, album: 2 }[c.id as string] ?? 0);
  const grid = shown.map((c) => share(c) ? `minmax(${c.min}px, ${share(c)}fr)` : c.id === "title" ? `minmax(${wide(c)}px, 1fr)` : `${wide(c)}px`).join(" ");
  const least = shown.reduce((a, c) => a + (share(c) ? c.min : wide(c)), 0) + 20;
  const HEAD = 28;

  useEffect(() => {
    const el = box.current!;
    const watch = new ResizeObserver(() => setView((v) => ({ ...v, height: el.clientHeight })));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const none = rows.length === 0;
  useEffect(() => { box.current!.scrollTop = 0; setView((v) => ({ ...v, top: 0 })); }, [filters, sort, none]);
  const show = (i: number, middle = false) => {
    const el = box.current!, room = el.clientHeight - HEAD;
    if (middle && (i * height < el.scrollTop || (i + 1) * height > el.scrollTop + room)) el.scrollTop = i * height - room / 2;
    else el.scrollTop = Math.min(i * height, Math.max(el.scrollTop, (i + 1) * height - room));
  };
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- only when asked to, not each time the list changes
  useEffect(() => { const i = rows.findIndex((t) => t.path === selected); if (reveal && i >= 0) show(i, true); }, [reveal]);

  const range = (from: string | null, to: number) => {
    const a = rows.findIndex((t) => t.path === from);
    return new Set(rows.slice(Math.min(a < 0 ? to : a, to), Math.max(a, to) + 1).map((t) => t.path));
  };
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      const inSearch = e.target instanceof HTMLInputElement && e.target.classList.contains("main-search");
      const free = e.target === document.body || (e.target instanceof Element && e.target.matches(".list, [role=option]"));
      if ((e.metaKey || e.ctrlKey) && e.key === "a" && free) { e.preventDefault(); onMarks(new Set(rows.map((t) => t.path))); return; }
      if (e.key === "Enter" && freeKey(e) && !e.repeat && rows.some((t) => t.path === selected)) { e.preventDefault(); onAdd(); return; }
      if (e.key === "Escape" && free && marks.size) { onMarks(new Set()); return; }
      const page = Math.max(1, Math.floor((box.current!.clientHeight - HEAD) / height) - 1);
      const by = ({ ArrowDown: 1, ArrowUp: -1, PageDown: page, PageUp: -page, Home: -Infinity, End: Infinity } as Record<string, number>)[e.key];
      if (!by || e.metaKey || e.ctrlKey || e.altKey || !(free || (inSearch && e.key.startsWith("Arrow")))) return;
      e.preventDefault();
      if (!rows.length) return;
      const at = rows.findIndex((t) => t.path === selected);
      const next = at < 0 ? 0 : Math.min(rows.length - 1, Math.max(0, at + by));
      box.current!.focus({ preventScroll: true });
      show(next);
      if (e.shiftKey) { anchor.current ??= selected; onMarks(range(anchor.current, next)); }
      else { anchor.current = null; onMarks(new Set()); }
      onSelect(rows[next].path);
    };
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  });

  const click = (e: MouseEvent, t: Track, i: number) => {
    if (e.shiftKey) { anchor.current ??= selected; onMarks(range(anchor.current, i)); }
    else if (e.metaKey) {
      const next = new Set(marks.size ? marks : selected ? [selected] : []);
      if (!next.delete(t.path)) next.add(t.path);
      onMarks(next); anchor.current = t.path;
    } else { onMarks(new Set()); anchor.current = null; }
    onSelect(t.path);
  };
  const columnMenu = (e: MouseEvent) => openMenu(e, () => [
    { head: "Columns" },
    ...COLUMNS.filter((c) => c.id !== "title" && c.id !== "mix").map((c) => ({
      label: c.label, checked: columns.includes(c.id), stay: false,
      run: () => onColumns(columns.includes(c.id) ? columns.filter((x) => x !== c.id) : [...columns, c.id]) })),
    "-", { head: "Row height" },
    ...DENSITIES.map(([label, h]) => ({ label, checked: h === height, run: () => onHeight(h) })),
    "-", { label: "Reset column widths", run: () => setWidths({}) },
  ]);
  const resize = (c: Column) => (e: React.PointerEvent<HTMLElement>) => {
    e.preventDefault(); e.stopPropagation();
    const el = e.currentTarget, x = e.clientX, w = el.parentElement!.offsetWidth;
    el.setPointerCapture(e.pointerId);
    const drag = (m: PointerEvent) => setWidths((all) => ({ ...all, [c.id]: Math.max(c.min, Math.round(w + m.clientX - x)) }));
    el.addEventListener("pointermove", drag);
    el.addEventListener("pointerup", () => el.removeEventListener("pointermove", drag), { once: true });
  };

  const cell = (c: Column, t: Track): ReactNode => {
    switch (c.id) {
      case "title": {
        const more = copies?.get(t.song)?.length ?? 0;
        return <>{t.path === playing && <Icon name="play" />}<span>{t.title}</span>
          {t.status !== "ok" && <small>{t.status === "cloud" ? "iCloud" : "Missing"}</small>}
          {!/\.mp3$/i.test(t.path) && <small title="Plays, but cues can only be added to MP3 files">{t.path.split(".").pop()!.toUpperCase()}</small>}
          <Version label={t.label} />
          {inSet(t) && <span className="inset" title="In the current set"><Icon name="check" /></span>}
          {more > 1 && <small title={`${more} copies in your library`}>×{more}</small>}</>;
      }
      case "artist": return t.artist;
      case "bpm": {
        const fit = tempoFit(t.bpm, filters.min, filters.max);
        return <>{fit === 2 ? <small title="Tagged at half speed">½</small> : fit === 0.5 ? <small title="Tagged at double speed">2×</small> : null}{bpmText(t.bpm)}</>;
      }
      case "key": return t.key ?? "–";
      case "energy": return <Energy value={t.energy} rated={t.rated} />;
      case "time": return t.seconds ? clock(t.seconds) : "–";
      case "cues": return t.cues || <span className="none">–</span>;
      case "plays": return t.plays || <span className="none">–</span>;
      case "genre": return genreOf(t);
      case "album": return t.album;
      case "year": return yearOf(t) ?? "";
      case "added": return t.added ? new Date(t.added * 1000).toLocaleDateString([], { year: "2-digit", month: "short", day: "numeric" }) : "";
      case "mix": {
        if (!compareTo) return null;
        if (t.base === compareTo.base) return <span className="none">Comparing</span>;
        const m = compare(compareTo, t);
        return <span className="mix" title={`${m.technique}. ${m.key.name}.`}><b className={m.tempo.fit}>{percent(m.tempo.delta)}{m.tempo.times !== 1 && <small>{m.tempo.times === 2 ? "½" : "2×"}</small>}</b>
          <i className={`fit ${m.key.fit}`} />{m.key.fit === "unknown" ? "?" : m.key.name.replace(" key", "").replace("Keys clash", "Clash")}</span>;
      }
    }
  };
  const first = Math.max(0, Math.floor(view.top / height) - 8);
  const visible = rows.slice(first, first + Math.ceil(view.height / height) + 16);
  return (
    <div className="list table" ref={box} tabIndex={0} role="listbox" aria-label="Songs" aria-multiselectable="true"
      aria-activedescendant={visible.some((t) => t.path === selected) ? "selected-song" : undefined}
      onScroll={(e) => { const top = e.currentTarget.scrollTop; setView((v) => ({ ...v, top })); }}>
      <div className="thead" style={{ gridTemplateColumns: grid, minWidth: least }} onContextMenu={columnMenu}>
        {shown.map((c) => (
          <div key={c.id} className={c.right ? "right" : ""}>
            <button title={c.tip} aria-label={`Sort by ${c.label}`} className={sort?.by === c.id ? "on" : ""}
              onClick={() => onSort({ by: c.id, dir: sort?.by === c.id && sort.dir === 1 ? -1 : 1 })}>
              {c.label}{sort?.by === c.id && <i>{sort.dir === 1 ? "▲" : "▼"}</i>}</button>
            <span className="grab" onPointerDown={resize(c)} onDoubleClick={() => setWidths(({ [c.id]: _, ...rest }) => rest)} />
          </div>
        ))}
      </div>
      {!rows.length && <div className="empty">{empty}</div>}
      <div className="tbody" style={{ height: rows.length * height, minWidth: least }}>
        {visible.map((t, k) => {
          const i = first + k, on = t.path === selected;
          return (
            <div key={t.path} role="option" aria-selected={on || marks.has(t.path)} id={on ? "selected-song" : undefined} draggable
              className={`tr ${t.status} ${on ? "on" : ""} ${marks.has(t.path) ? "marked" : ""}`}
              style={{ top: i * height, height, gridTemplateColumns: grid }}
              onClick={(e) => click(e, t, i)} onDoubleClick={() => onPlay(t)}
              onContextMenu={(e) => { if (!marks.has(t.path)) onMarks(new Set()); onSelect(t.path); onMenu(e, t); }}
              onDragStart={(e) => {
                dragged.paths = marks.has(t.path) ? rows.filter((r) => marks.has(r.path)).map((r) => r.path) : [t.path];
                e.dataTransfer.effectAllowed = "copy";
                e.dataTransfer.setData("text/plain", dragged.paths.length > 1 ? `${dragged.paths.length} songs` : `${t.artist} - ${t.title}`);
              }} onDragEnd={() => { dragged.paths = []; }}>
              {shown.map((c) => <div key={c.id} className={`c-${c.id} ${c.right ? "right" : ""}`}>{cell(c, t)}</div>)}
            </div>
          );
        })}
      </div>
    </div>
  );
}
