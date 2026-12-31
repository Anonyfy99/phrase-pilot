import { useMemo, useState, type DragEvent, type MouseEvent, type ReactNode } from "react";
import { crateTree, fold, NO_CRATE, type Crate, type Filters } from "./filter";
import { dragged, Icon, openMenu, usePersist, type MenuItem } from "./ui";
import type { DjSet, LiveState } from "./types";

export type SmartCrate = Filters & { name: string };
export type Place = { view: "library" | "live" | "set"; crate: string | null };

/** Everything you can open: the library, live view, sets, saved filters and Serato's crates. */
export default function Sidebar({ place, crates, counts, total, sets, setId, smart, smartOn, live, readAt, reading, problem,
  onAll, onLive, onCrate, onSet, onNewSet, onSmart, onSmartRemove, onDropSet, onDuplicate, onCrateToSet, onBelongs, onReload }: {
  place: Place; crates: string[]; counts: Map<string, number>; total: number; sets: DjSet[]; setId: string | null;
  smart: SmartCrate[]; smartOn: string | null; live: LiveState | null; readAt: number; reading: string; problem: string;
  onAll: () => void; onLive: () => void; onCrate: (name: string) => void; onSet: (id: string) => void; onNewSet: () => void;
  onSmart: (s: SmartCrate) => void; onSmartRemove: (name: string) => void; onDropSet: (id: string | null, paths: string[]) => void;
  onDuplicate: (s: DjSet) => void; onCrateToSet: (name: string) => void; onBelongs: (name: string) => void; onReload: () => void;
}) {
  const [find, setFind] = useState("");
  const [closed, setClosed] = usePersist<string[]>("closedCrates", []);
  const [pins, setPins] = usePersist<string[]>("pinnedCrates", []);
  const [over, setOver] = useState<string | null>(null);
  const tree = useMemo(() => crateTree(crates), [crates]);
  const flip = (list: string[], name: string) => (list.includes(name) ? list.filter((x) => x !== name) : [...list, name]);
  const folders = useMemo(() => {
    const out: string[] = [];
    const walk = (l: Crate[]) => l.forEach((c) => { if (c.children.length) { out.push(c.name); walk(c.children); } });
    walk(tree);
    return out;
  }, [tree]);

  const crateMenu = (name: string, real: boolean) => (e: MouseEvent) => openMenu(e, (): MenuItem[] => [
    { label: "Open", run: () => onCrate(name), disabled: !real },
    { label: pins.includes(name) ? "Unpin" : "Pin to top", run: () => setPins(flip(pins, name)), disabled: !real },
    { label: "Make a set from this crate", run: () => onCrateToSet(name), disabled: !real || !counts.get(name) },
    { label: "Find songs that belong here", run: () => onBelongs(name), disabled: !real || (counts.get(name) ?? 0) < 5 },
    "-",
    { label: "Expand all crates", run: () => setClosed([]) },
    { label: "Collapse all crates", run: () => setClosed(folders) },
  ]);
  const row = (c: { label: string; name: string; real: boolean }, depth: number, twist?: ReactNode, pinned = false) => (
    <div key={(pinned ? "pin:" : "") + c.name} className={`nav-row ${place.view === "library" && place.crate === c.name ? "on" : ""}`} style={{ paddingLeft: 8 + depth * 14 }}
      onContextMenu={crateMenu(c.name, c.real)}>
      {twist ?? <span className="twist" />}
      <button title={c.name} onClick={() => (c.real ? onCrate(c.name) : setClosed(flip(closed, c.name)))}>
        <Icon name={pinned ? "pin" : c.real ? "crate" : "folder"} /><span>{c.label}</span>{c.real && <em>{counts.get(c.name) ?? 0}</em>}
      </button>
    </div>
  );
  const branch = (list: Crate[], depth: number): ReactNode => list.map((c) => {
    const shut = closed.includes(c.name);
    return [
      row(c, depth, c.children.length ? (
        <button className={`twist ${shut ? "" : "open"}`} aria-label={`${shut ? "Expand" : "Collapse"} ${c.label}`} aria-expanded={!shut}
          onClick={() => setClosed(flip(closed, c.name))}><Icon name="chevron" /></button>) : undefined),
      c.children.length > 0 && !shut && branch(c.children, depth + 1),
    ];
  });
  const words = fold(find.trim());
  const found = words ? crates.filter((n) => fold(n).includes(words)) : null;
  const pinned = pins.filter((p) => crates.includes(p));

  const drop = (id: string | null) => ({
    onDragOver: (e: DragEvent) => { if (dragged.paths.length) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; setOver(id ?? "new"); } },
    onDragLeave: () => setOver(null),
    onDrop: (e: DragEvent) => { e.preventDefault(); setOver(null); onDropSet(id, dragged.paths); dragged.paths = []; },
  });
  const playing = live?.decks.some((d) => d.played);

  return (
    <nav aria-label="Library">
      <div className="titlebar" data-tauri-drag-region />
      <div className="nav-top">
        <div className={`nav-row ${place.view === "library" && place.crate === null && !smartOn ? "on" : ""}`}>
          <button onClick={onAll}><Icon name="library" /><span>All songs</span><em>{total.toLocaleString()}</em></button></div>
        <div className={`nav-row ${place.view === "live" ? "on" : ""}`}>
          <button onClick={onLive}><Icon name="live" /><span>Live in Serato</span>{playing && <em className="playing">Playing</em>}</button></div>
      </div>
      <div className="nav-scroll">
        <h2>Sets<button aria-label="New set" title="New set" onClick={onNewSet} className={over === "new" ? "over" : ""} {...drop(null)}><Icon name="plus" /></button></h2>
        {sets.map((s) => (
          <div key={s.id} className={`nav-row ${place.view === "set" && s.id === setId ? "on" : ""} ${over === s.id ? "over" : ""}`} {...drop(s.id)}
            onContextMenu={(e) => openMenu(e, () => [{ label: "Open", run: () => onSet(s.id) }, { label: "Duplicate", run: () => onDuplicate(s) }])}>
            <button title={s.id === setId ? `${s.name}. Enter adds songs here.` : s.name} onClick={() => onSet(s.id)}>
              <Icon name="set" /><span>{s.name}</span>{s.id === setId && <i className="target" aria-label="Songs are added here" />}<em>{s.items.length}</em></button>
          </div>
        ))}
        {!sets.length && <p className="quiet">Press + or drag songs onto it.</p>}

        {smart.length > 0 && <h2>Saved filters</h2>}
        {smart.map((s) => (
          <div key={s.name} className={`nav-row ${smartOn === s.name ? "on" : ""}`}
            onContextMenu={(e) => openMenu(e, () => [{ label: "Open", run: () => onSmart(s) }, { label: "Remove", danger: true, run: () => onSmartRemove(s.name) }])}>
            <button title={s.name} onClick={() => onSmart(s)}><Icon name="smart" /><span>{s.name}</span></button>
          </div>
        ))}

        {pinned.length > 0 && <h2>Pinned</h2>}
        {pinned.map((name) => row({ label: name.split(" / ").slice(-1)[0], name, real: true }, 0, <span className="twist none" />, true))}

        <h2>Serato crates</h2>
        <label className="find"><Icon name="search" /><input type="search" placeholder="Find a crate" aria-label="Find a crate" value={find}
          onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => {
            if (e.key === "Escape") { setFind(""); e.currentTarget.blur(); }
            if (e.key === "Enter" && found?.[0]) onCrate(found[0]);
          }} /></label>
        {found ? found.map((name) => row({ label: name, name, real: true }, 0)) : branch(tree, 0)}
        {!found && !!counts.get(NO_CRATE) && <div className={`nav-row ${place.view === "library" && place.crate === NO_CRATE ? "on" : ""}`} style={{ paddingLeft: 8 }}><span className="twist" />
          <button title="Songs that aren’t in any crate" onClick={() => onCrate(NO_CRATE)}><Icon name="library" /><span>{NO_CRATE}</span><em>{counts.get(NO_CRATE)}</em></button></div>}
        {found?.length === 0 && <p className="quiet">No crate has that name.</p>}
      </div>
      <footer>
        <span className={`dot ${live?.running ? "on" : ""}`} />
        <span title={live?.running ? "Quit Serato to add cues or export a set." : "Cues and sets can be sent to Serato."}>
          {problem || reading || `Serato ${live?.running ? "open" : "closed"} · read ${new Date(readAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`}</span>
        <button aria-label="Read the library again" title="Read the library again" onClick={onReload}><Icon name="reload" /></button>
      </footer>
    </nav>
  );
}
