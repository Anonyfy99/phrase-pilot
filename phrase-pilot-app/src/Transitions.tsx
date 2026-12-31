import { useEffect, useMemo, useState } from "react";
import { bpmText, clock, compare, fits, genreOf, NO_REC, percent, pitchText, type EnergyWish, type RecFilter } from "./mix";
import { PROVEN } from "./filter";
import { EnergyShift, Icon, Version } from "./ui";
import type { Match, Track } from "./types";
import type { Player } from "./player";

/** What every list of possible next songs needs from the app. */
export type Desk = {
  byPath: Map<string, Track>; inside: (crate: string, path: string) => boolean; crates: string[]; genres: string[];
  wish: RecFilter; onWish: (change: (f: RecFilter) => RecFilter) => void; player: Player; setName: string;
  inSet: (t: Track) => boolean; onAdd: (t: Track) => void; onOpen: (path: string) => void;
};
const WISHES: [EnergyWish, string, string][] = [
  ["any", "Any", "Any energy"], ["hold", "Hold", "Within one step of this song"], ["build", "Build", "One to three steps up"],
  ["peak", "Peak", "Estimated energy 9 or 10"], ["cool", "Cool", "Lower energy than this song"], ["proven", "Proven", `Songs you played in ${PROVEN} or more sessions`]];
const PAGE = 30, BIG = 10;
const cueAt = (t: Track, name: string) => t.analysis?.cues.find((c) => c[0] === name)?.[1];

/** Next songs, best first, with the facts a DJ checks before mixing. */
export default function Transitions({ seed, matches, desk, hideSet, big }: { seed: Track; matches: Match[]; desk: Desk; hideSet?: boolean; big?: boolean }) {
  const { byPath, wish, onWish, player, inSet, setName } = desk;
  const [open, setOpen] = useState<string | null>(null);
  const page = big ? BIG : PAGE;
  const [count, setCount] = useState(page);
  const patch = (p: Partial<RecFilter>) => onWish((w) => ({ ...w, ...p }));
  useEffect(() => setCount(page), [wish, seed.path, page]);

  const all = useMemo(() => matches.map((m) => ({ t: byPath.get(m.path)!, crates: m.crates, after: m.after })).filter((m) => m.t && !(hideSet && inSet(m.t))),
    [matches, byPath, hideSet, inSet]);
  const found = useMemo(() => all.filter((m) => fits(seed, m.t, m.crates, wish, desk.inside)), [all, seed, wish, desk.inside]);
  const unknown = useMemo(() => all.filter(({ t }) =>
    (["hold", "build", "cool"].includes(wish.energy) && (!t.energy || !seed.energy)) || (wish.energy === "peak" && !t.energy) || (wish.key && (!t.key || !seed.key)) || (wish.bpm && (!t.bpm || !seed.bpm)) || (wish.clean && !t.label)).length,
    [all, wish, seed]);
  const lacks = [wish.energy !== "any" && wish.energy !== "peak" && wish.energy !== "proven" && !seed.energy && "energy", wish.key && !seed.key && "key", wish.bpm && !seed.bpm && "tempo"].filter(Boolean);
  const narrowed = JSON.stringify(wish) !== JSON.stringify(NO_REC);

  return (
    <div className={`transitions ${big ? "big" : ""}`}>
      <div className="wishes">
        <div className="segments" role="group" aria-label="What the next song should do">
          {WISHES.map(([id, label, tip]) => <button key={id} title={tip} aria-pressed={wish.energy === id} onClick={() => patch({ energy: id })}>{label}</button>)}
        </div>
        <button className="toggle" aria-pressed={wish.key} title="Same, relative or neighbouring key" onClick={() => patch({ key: !wish.key })}>In key</button>
        <button className="toggle" aria-pressed={wish.bpm} title="Within 3%, half and double time included" onClick={() => patch({ bpm: !wish.bpm })}>±3%</button>
        <button className="toggle" aria-pressed={wish.clean} title="Only songs known to be clean, from their name or your mark" onClick={() => patch({ clean: !wish.clean })}>Clean</button>
        <select aria-label="Where next songs come from" value={wish.from} onChange={(e) => patch({ from: e.target.value })}>
          <option value="">Whole library</option>
          <option value="shared">Crates this song is in</option>
          <optgroup label="Crate">{desk.crates.map((c) => <option key={c} value={`crate:${c}`}>{c}</option>)}</optgroup>
          <optgroup label="Genre tag">{desk.genres.map((g) => <option key={g} value={`genre:${g}`}>{g}</option>)}</optgroup>
        </select>
      </div>
      {found.slice(0, count).map(({ t, crates, after }) => {
        const m = compare(seed, t), shown = open === t.path, playing = player.path === t.path && player.playing;
        const out = cueAt(seed, "MIX OUT"), start = cueAt(t, "START"), intro = cueAt(t, "INTRO");
        return (
          <div key={t.path} className={`next ${shown ? "open" : ""} ${playing ? "playing" : ""}`}>
            <button className="play small" disabled={t.status !== "ok"} aria-label={`${playing ? "Pause" : "Preview"} ${t.title}`}
              title={t.status === "ok" ? "Preview" : "This file isn’t on this Mac"} onClick={() => player.toggle(t.path, (intro ?? 0) / 1000)}><Icon name={playing ? "pause" : "play"} /></button>
            <button className="body" aria-expanded={shown} onClick={() => setOpen(shown ? null : t.path)} onDoubleClick={() => desk.onOpen(t.path)}>
              <b className="what-next">{t.title}<Version label={t.label} /></b>
              <span className="nums"><b className={m.tempo.fit} title={`${bpmText(t.bpm)} BPM`}>{percent(m.tempo.delta)}{m.tempo.times === 2 ? " ½" : m.tempo.times === 0.5 ? " 2×" : ""}</b>
                <b className={m.key.fit} title={m.key.name}>{t.key ?? "–"}{m.key.fit === "bad" && " ✕"}</b></span>
              <small><i>{m.technique}</i> · {t.plays >= PROVEN && `played ${t.plays}× · `}{t.artist || "Unknown artist"}{t.status === "cloud" && " · iCloud only"}</small>
              <EnergyShift from={seed.energy} to={t.energy} />
            </button>
            <button className="add" disabled={inSet(t)} aria-label={`Add ${t.title} to ${setName}`} title={inSet(t) ? `Already in ${setName}` : `Add to ${setName}`}
              onClick={() => desk.onAdd(t)}><Icon name={inSet(t) ? "check" : "plus"} /></button>
            {shown && (
              <div className="why">
                <p>{m.how}</p>
                <dl>
                  <dt>Tempo</dt><dd>{pitchText(m, seed, t)}</dd>
                  <dt>Key</dt><dd>{seed.key ?? "?"} to {t.key ?? "?"}: {m.key.name.toLowerCase()}</dd>
                  <dt>Energy est.</dt><dd>{m.energy === null ? "Not measured for both songs" : m.energy === 0 ? `Stays at ${t.energy}` : `${seed.energy} to ${t.energy}, ${Math.abs(m.energy)} ${m.energy > 0 ? "up" : "down"}`}</dd>
                  <dt>Mix out</dt><dd>{out === undefined ? "No cue analysis for the current song" : `${clock(out / 1000)} in the current song (suggested)`}</dd>
                  <dt>Mix in</dt><dd>{start === undefined && intro === undefined ? (t.cues ? `${t.cues} hot cues saved, open it to see them` : "No cues for this song yet")
                    : [intro !== undefined && `from ${clock(intro / 1000)}`, start !== undefined && `main part at ${clock(start / 1000)}`].filter(Boolean).join(", ") + " (suggested)"}</dd>
                  <dt>Your plays</dt><dd>{t.plays ? `${t.plays} session${t.plays > 1 ? "s" : ""}${after ? `, ${after} of them right after this song` : ""}` : "Never, in Serato’s history"}</dd>
                  {crates.length > 0 && <><dt>Both in</dt><dd>{crates.join(", ")}</dd></>}
                </dl>
                <button onClick={() => desk.onOpen(t.path)}>Open song</button>
              </div>
            )}
          </div>
        );
      })}
      {!found.length && <p className="quiet">{lacks.length ? `This song has no ${lacks.join(" or ")} to compare with.` : "No songs fit these choices."}
        {narrowed && <button className="link" onClick={() => onWish(() => NO_REC)}>Show all</button>}</p>}
      {found.length > count && <button className="more" onClick={() => setCount(count + page)}>Show more of {found.length.toLocaleString()}</button>}
      {found.length > 0 && unknown > 0 && <p className="quiet">{unknown.toLocaleString()} songs left out because that information is missing.</p>}
    </div>
  );
}

export const topGenres = (tracks: Track[]) => {
  const n = new Map<string, number>();
  for (const t of tracks) { const g = genreOf(t); if (g) n.set(g, (n.get(g) ?? 0) + 1); }
  return [...n].filter(([, c]) => c >= 3).sort((a, b) => b[1] - a[1]).map(([g]) => g);
};
