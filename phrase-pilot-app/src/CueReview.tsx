import { Fragment, memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import Waveform, { loadMedia, type Mark, type Media } from "./Waveform";
import { CUE_COLORS, planSong, trust, type Edits, type SongPlan } from "./cues";
import { MixOuts } from "./MixOuts";
import { clock } from "./mix";
import { freeKey, Icon, Slow, usePersist } from "./ui";
import type { Player } from "./player";
import type { Analysis, CueState, DjSet, SetItem, Track } from "./types";

const LISTEN = 12, WRITE = 4;  // songs per step, so progress shows and Stop works
type Result = { path: string; error: string | null };
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** Suggests hot cues for every song in a set. Nothing is written until you have seen them and pressed Add. */
export default function CueReview({ set, byPath, player, theme, onAnalyses, onClose, onWritten }: {
  set: DjSet; byPath: Map<string, Track>; player: Player; theme: string; onAnalyses: (found: Record<string, Analysis>) => void;
  onClose: () => void; onWritten: () => void;
}) {
  const [items] = useState(set.items);  // the songs being reviewed stay put
  const [state, setState] = useState<Map<string, CueState> | null>(null);
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [edits, setEdits] = useState<Record<string, Edits>>({});
  const [picks, setPicks] = useState<Record<string, boolean>>({});
  const [picked, setOptions] = useState({ guesses: false, withCues: false });
  const [mixOut, setMixOut] = usePersist("includeMixOut", false);
  const options = useMemo(() => ({ ...picked, mixOut }), [picked, mixOut]);
  const [show, setShow] = useState<"new" | "all" | "cant">("new");
  const [open, setOpen] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ what: "Listening" | "Adding" | "Undoing"; done: number; of: number } | null>(null);
  const [asking, setAsking] = useState<"add" | "undo" | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const stop = useRef(false), here = useRef(true);
  const tracks = useRef(byPath);
  tracks.current = byPath;

  const look = useCallback(async () => {
    const rows = await invoke<CueState[]>("cue_state", { ask: { paths: items.map((i) => i.path) } });
    setState(new Map(rows.map((r) => [r.path, r])));
    return rows;
  }, [items]);
  const listen = useCallback(async () => {
    setError(""); stop.current = false;
    try {
      const todo = (await look()).filter((r) => !r.problem && !r.added && !tracks.current.get(r.path)?.analysis).map((r) => r.path);
      for (let i = 0; i < todo.length && here.current && !stop.current; i += LISTEN) {
        setProgress({ what: "Listening", done: i, of: todo.length });
        const found = await invoke<Record<string, { analysis: Analysis | null; error: string | null }>>("analyze_many", { ask: { paths: todo.slice(i, i + LISTEN) } });
        onAnalyses(Object.fromEntries(Object.entries(found).flatMap(([p, f]) => (f.analysis ? [[p, f.analysis]] : []))));
        setProblems((old) => ({ ...old, ...Object.fromEntries(Object.entries(found).flatMap(([p, f]) => (f.error ? [[p, f.error]] : []))) }));
      }
    } catch (e) { setError(String(e)); }
    setProgress(null);
  }, [look, onAnalyses]);
  useEffect(() => { here.current = true; listen(); return () => { here.current = false; }; }, [listen]);

  const plans = useMemo(() => new Map(items.map((i) => {
    const s = state?.get(i.path);
    return [i.path, s ? planSong(s, byPath.get(i.path)?.analysis ?? null, problems[i.path], edits[i.path], picks[i.path], options) : null];
  })), [items, state, byPath, problems, edits, picks, options]);
  const on = items.filter((i) => plans.get(i.path)?.on);
  const cues = on.reduce((n, i) => n + plans.get(i.path)!.chosen.length, 0);
  const have = items.filter((i) => { const p = plans.get(i.path); return p?.ready && state!.get(i.path)!.existing.length; }).length;
  const waiting = items.filter((i) => plans.get(i.path)?.why === "Waiting").length;
  const isCant = (path: string) => { const p = plans.get(path); return !!p?.why && p.why !== "Waiting" && !p.done; };
  const cant = items.filter((i) => isCant(i.path)).length;
  const isNew = (path: string) => { const p = plans.get(path); return !p || (!state!.get(path)!.existing.length && !p.done && !isCant(path)) || path === open; };
  const shown = items.filter((i) => show === "all" || (show === "cant" ? isCant(i.path) : isNew(i.path)));
  const last = [...(state?.values() ?? [])].reduce((b, s) => (s.batch && s.batch > b ? s.batch : b), "");
  const batch = last ? items.filter((i) => state!.get(i.path)?.batch === last).map((i) => i.path) : [];
  const busy = !!progress;

  /** Runs in small steps. Leaving this screen doesn't interrupt it, so a set isn't left half done by accident. */
  const work = async (what: "Adding" | "Undoing", all: number, step: (from: number) => Promise<Result[]>) => {
    setAsking(null); setMessage(""); setError(""); stop.current = false;
    player.pause();
    const results: Result[] = [];
    let broke = "";
    try {
      for (let i = 0; i < all && !stop.current; i += WRITE) {
        setProgress({ what, done: i, of: all });
        results.push(...await step(i));
      }
    } catch (e) { broke = String(e); }
    const bad = results.filter((r) => r.error), good = results.length - bad.length, left = all - results.length;
    setMessage([good ? (what === "Adding" ? `Added cues to ${count(good, "song")}. They’ll be on the pads next time you load the songs in Serato.` : `Took the cues out of ${count(good, "song")} again.`) : "",
      left ? `${count(left, "song")} not done.` : ""].filter(Boolean).join(" "));
    setError([broke, bad.length ? `Left alone: ${bad.map((r) => `${items.find((i) => i.path === r.path)?.title} (${r.error})`).join("; ")}` : ""].filter(Boolean).join(" "));
    await look().catch((e) => setError(String(e)));
    setProgress(null);
    if (good) onWritten();
  };
  const add = () => {
    const id = String(Date.now()), songs = on.map((i) => ({ path: i.path, cues: plans.get(i.path)!.chosen.map((c) => [c.name, c.ms]) }));
    return work("Adding", songs.length, (i) => invoke<Result[]>("write_many", { ask: { songs: songs.slice(i, i + WRITE), batch: id } }));
  };
  const undo = () => work("Undoing", batch.length, (i) => invoke<Result[]>("undo_many", { ask: { paths: batch.slice(i, i + WRITE) } }));

  const edit = useCallback((path: string, name: string, patch: { ms?: number; on?: boolean }) => {
    setAsking(null);
    setEdits((e) => ({ ...e, [path]: { ...e[path], [name]: { ...e[path]?.[name], ...patch } } }));
  }, []);
  const pick = useCallback((path: string, v: boolean) => { setAsking(null); setPicks((p) => ({ ...p, [path]: v })); }, []);
  const toggle = useCallback((path: string) => { setOpen((o) => (o === path ? null : path)); }, []);
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (e.key !== " " || e.repeat || !freeKey(e)) return;
      e.preventDefault();
      if (player.playing) player.pause(); else if (open ?? player.path) player.play((open ?? player.path)!);
    };
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  });

  return (
    <>
      <div className="set-head review-head">
        <div className="set-title">
          <h2>Hot cues for {set.name}</h2>
          <button onClick={onClose}>Back to set</button>
          {progress ? <button disabled={stop.current} onClick={() => { stop.current = true; setProgress({ ...progress }); }}>Stop</button> : <>
            {batch.length > 0 && <button onClick={() => setAsking("undo")}>Undo last batch…</button>}
            <button className="action" disabled={!cues} onClick={() => setAsking("add")}>{cues ? `Add ${count(cues, "cue")}…` : "Add cues…"}</button></>}
        </div>
        {progress ? <div className="progress" role="status">
          <span>{progress.what === "Listening" ? "Listening to the songs" : progress.what === "Adding" ? "Adding cues" : "Taking cues out"}, {progress.done} of {progress.of}. {progress.what === "Listening" && "Nothing is being changed."}</span>
          <i><u style={{ width: `${progress.done / progress.of * 100}%` }} /></i></div>
          : <p className="facts-line">
            {!state ? <span>{error ? "" : <>Reading the songs… <Slow /></>}</span> : <>
              <span><b>{on.length}</b> of {count(items.length, "song")} ticked, <b>{cues}</b> new cue{cues !== 1 && "s"}</span>
              {cant > 0 && <button className="link warn" onClick={() => setShow("cant")}>{cant} can’t be done</button>}
              {waiting > 0 && <span>{waiting} not listened to yet <button className="link" onClick={listen}>Continue</button></span>}</>}
          </p>}
        <div className="review-options">
          <label title="In tests this was exactly right on 4 songs in 10, and 16 bars or more off on 2 in 10. Check each one by ear."><input type="checkbox" checked={mixOut} disabled={busy} onChange={(e) => { setAsking(null); setMixOut(e.target.checked); }} />Include MIX OUT (often off)</label>
          <label title="These are only the largest rise and fall in loudness"><input type="checkbox" checked={options.guesses} disabled={busy} onChange={(e) => { setAsking(null); setOptions({ ...picked, guesses: e.target.checked }); }} />Include DROP and BREAKDOWN guesses</label>
          <label title="Your own cues are never moved or removed. New ones go on free pads."><input type="checkbox" checked={options.withCues} disabled={busy || !have} onChange={(e) => { setAsking(null); setOptions({ ...picked, withCues: e.target.checked }); if (e.target.checked) setShow("all"); }} />Include songs that already have cues{have > 0 && ` (${have})`}</label>
          <label className="show">Show <select value={show} onChange={(e) => setShow(e.target.value as typeof show)}>
            <option value="new">Songs without cues</option><option value="all">Every song</option><option value="cant">Songs that can’t be done</option></select></label>
        </div>
        {asking === "add" && <div className="note">
          This changes {count(on.length, "song file")} so Serato can see {cues === 1 ? "the cue" : `the ${cues} cues`}. Each song is backed up first, and cues already in a song stay as they are. Serato has to be closed.
          <div className="actions"><button className="action" onClick={add}>Add to {count(on.length, "song")}</button><button onClick={() => setAsking(null)}>Keep reviewing</button></div>
        </div>}
        {asking === "undo" && <div className="note">
          Take out the cues added to {count(batch.length, "song")} on {new Date(Number(last)).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}? Everything else in those songs stays.
          <div className="actions"><button className="danger" onClick={undo}>Take them out</button><button onClick={() => setAsking(null)}>Cancel</button></div>
        </div>}
        {message && <p className="quiet" role="status">{message}</p>}
        {(error || player.error) && <p className="error">{error || player.error}</p>}
      </div>
      <div className="list review" tabIndex={0} aria-label="Songs to review">
        {state && !shown.length && <div className="empty"><p>{show === "new" ? "Every song that can have cues has some already. Choose “Every song” to see them." : "Nothing here."}</p></div>}
        {shown.map((item) => <Row key={item.path} item={item} track={byPath.get(item.path)} state={state?.get(item.path)} plan={plans.get(item.path) ?? null}
          open={open === item.path} busy={busy} player={player} at={player.path === item.path && player.playing} theme={theme}
          onOpen={toggle} onPick={pick} onEdit={edit} />)}
      </div>
    </>
  );
}

type RowProps = {
  item: SetItem; track?: Track; state?: CueState; plan: SongPlan | null; open: boolean; busy: boolean; player: Player; at: boolean; theme: string;
  onOpen: (path: string) => void; onPick: (path: string, on: boolean) => void; onEdit: (path: string, name: string, patch: { ms?: number; on?: boolean }) => void;
};
/** One song: its cues at a glance, and its waveform when opened. */
const Row = memo(function Row({ item, track, state, plan, open, busy, player, at, theme, onOpen, onPick, onEdit }: RowProps) {
  const [media, setMedia] = useState<Media | null>(null);
  const [failed, setFailed] = useState("");
  const path = item.path, existing = state?.existing ?? [], playable = track?.status === "ok";
  useEffect(() => {
    if (!open || !playable) return;
    let here = true;
    loadMedia(path).then((m) => here && setMedia(m), (e) => here && setFailed(String(e)));
    return () => { here = false; };
  }, [open, playable, path]);
  const marks = useMemo<Mark[]>(() => [
    ...(state?.existing ?? []).map((c) => ({ ms: c.ms, label: `${c.pad}`, color: c.color, planned: false })),
    ...(plan?.chosen ?? []).map((c) => ({ ms: c.ms, label: c.name, color: CUE_COLORS[c.name] ?? "#999", planned: true })),
  ], [state, plan]);
  const play = (ms: number) => player.play(path, ms / 1000);
  const bar = track?.analysis?.bar_ms ?? 0, end = media?.seconds ?? track?.seconds ?? Infinity;
  const nudge = (name: string, ms: number, bars: number) => {
    const moved = Math.round(ms + bars * bar);
    if (moved < 0 || moved / 1000 >= end) return;
    onEdit(path, name, { ms: moved }); play(moved);
  };
  const note = !plan ? "" : plan.why ? (plan.why === "Waiting" ? "" : plan.why) : existing.length ? `Already has ${count(existing.length, "cue")}` : "";
  return (
    <div className={`review-row ${open ? "open" : ""} ${plan?.on ? "on" : ""}`}>
      <div className="review-line">
        <input type="checkbox" aria-label={`Add cues to ${item.title}`} checked={!!plan?.on} disabled={busy || !plan?.ready} onChange={(e) => onPick(path, e.target.checked)} />
        <button className="review-song" aria-expanded={open} title={open ? "Close" : "Show the waveform"} onClick={() => onOpen(path)}>
          <Icon name="chevron" /><span>{at && <Icon name="play" />}{item.title}<small>{item.artist}</small></span></button>
        <div className="chips">
          {(plan?.why && !plan.cues.length ? [] : plan?.chosen ?? []).map((c) => (
            <button key={c.name} style={{ ["--c" as string]: CUE_COLORS[c.name] }} title="Play from here" disabled={!playable || busy} onClick={() => play(c.ms)}><i />{c.name}<time>{clock(c.ms / 1000)}</time></button>))}
          {note && <small className={plan?.why && !plan.done ? "warn" : ""}>{note}</small>}
        </div>
      </div>
      {open && <div className="review-more">
        {!playable ? null : media ? <Waveform path={path} media={media} marks={marks} window={null} player={player} onTheme={theme} />
          : failed ? <p className="error">{failed}</p> : <div className="wave loading" aria-label="Reading the audio" />}
        {!!plan?.cues.length && !state?.added && <div className="suggested">
          {plan.cues.map((c) => (
            <Fragment key={c.name}><div className="cue">
              <input type="checkbox" aria-label={`Use ${c.name}`} checked={c.on} disabled={c.taken || busy} onChange={(e) => onEdit(path, c.name, { on: e.target.checked })} />
              <button className="name" disabled={!playable} onClick={() => play(c.ms)}><i style={{ background: CUE_COLORS[c.name] }} />{c.name}
                <small>{c.taken ? "saved" : trust(c.name)}</small></button>
              <button className="nudge" disabled={c.taken || busy} aria-label={`Move ${c.name} back one bar`} title="Back one bar" onClick={() => nudge(c.name, c.ms, -1)}>−</button>
              <time>{clock(c.ms / 1000)}</time>
              <button className="nudge" disabled={c.taken || busy} aria-label={`Move ${c.name} forward one bar`} title="Forward one bar" onClick={() => nudge(c.name, c.ms, 1)}>+</button>
            </div>
            {c.name === "MIX OUT" && !c.taken && <MixOuts outs={track?.analysis?.outs} ms={c.ms} disabled={busy} onPick={(ms) => { onEdit(path, c.name, { ms, on: true }); play(ms); }} />}</Fragment>))}
        </div>}
      </div>}
    </div>
  );
});
