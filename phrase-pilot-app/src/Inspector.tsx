import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import Transitions, { type Desk } from "./Transitions";
import Waveform, { loadMedia, type Mark, type Media } from "./Waveform";
import { MixOuts } from "./MixOuts";
import { CUE_COLORS, freePads, PADS, planCues, trust, type Edits } from "./cues";
import { yearOf } from "./filter";
import { bpmText, clock, genreOf } from "./mix";
import { RATES } from "./rating";
import { Energy, freeKey, Icon, openMenu, Section, Version } from "./ui";
import type { Analysis, Info, Track } from "./types";

export default function Inspector({ track, desk, copies, hideSet, hideNext, comparing, theme, onCompare, onMenu, onSelect, onAnalysis, onRate, places, onPlace, onWritten }: {
  track: Track; desk: Desk; copies: Track[]; hideSet: boolean; hideNext: boolean; comparing: boolean; theme: string; onCompare: () => void;
  onMenu: (e: MouseEvent, t: Track) => void; onSelect: (path: string) => void; onAnalysis: (path: string, a: Analysis) => void; onRate: (energy: number | null) => void;
  /** Where this song would fit best in the open set. */
  places: { at: number; label: string; how: string }[]; onPlace: (at: number) => void;
  /** The song file was changed, so the library's cue counts are out of date. */
  onWritten: () => void;
}) {
  const { player, setName, inSet } = desk;
  const [info, setInfo] = useState<Info | null>(null);
  const [infoError, setInfoError] = useState("");
  const [media, setMedia] = useState<Media | null>(null);
  const [mediaError, setMediaError] = useState("");
  const [edits, setEdits] = useState<Edits>({});
  const [busy, setBusy] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [slow, setSlow] = useState(false);
  const ok = track.status === "ok";

  const asked = useRef(0);
  const refresh = useCallback(() => {
    const id = ++asked.current;  // only the newest answer counts
    return invoke<Info>("detail", { path: track.path }).then(
      (r) => { if (id === asked.current) { setInfo(r); setInfoError(""); } },
      (e) => { if (id === asked.current) setInfoError(String(e)); });
  }, [track.path]);
  useEffect(() => {
    let here = true;
    const timer = window.setTimeout(() => {  // so holding an arrow key doesn't look up every song passed
      refresh();
      if (ok) loadMedia(track.path).then((m) => here && setMedia(m), (e) => here && setMediaError(String(e)));
    }, 150);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- a counter, so the newest value is the right one
    return () => { here = false; asked.current++; clearTimeout(timer); };
  }, [refresh, ok, track.path]);

  const waiting = (ok && !media && !mediaError) || (!info && !infoError) || busy === "analyze";
  useEffect(() => {  // macOS holds the file until its permission question is answered
    setSlow(false);
    if (!waiting) return;
    const timer = window.setTimeout(() => setSlow(true), 6000);
    return () => clearTimeout(timer);
  }, [waiting]);

  const run = (label: string, job: () => Promise<unknown>) => {
    setBusy(label); setError(""); setMessage(""); setConfirming(false);
    job().catch((e) => setError(String(e))).finally(() => setBusy(""));
  };
  const a = track.analysis, existing = info?.existing ?? [];
  const end = media?.seconds ?? track.seconds ?? Infinity;
  const cues = planCues(a, existing, edits);
  const canPlan = !!info && !info.can_undo && !info.tag_error;
  const free = freePads(existing);
  const chosen = canPlan ? cues.filter((c) => c.on) : [];
  // the same order the song file gets them in
  const planned = new Map(chosen.slice(0, free.length).map((c, i) => [free[i], c]));
  const padOf = (name: string) => [...planned].find(([, c]) => c.name === name)?.[0];
  const tooMany = chosen.length - free.length;

  const play = (ms: number) => player.play(track.path, ms / 1000);
  const edit = (name: string, patch: { ms?: number; on?: boolean }) => {
    setConfirming(false);
    setEdits((e) => ({ ...e, [name]: { ...e[name], ...patch } }));
  };
  const nudge = (name: string, ms: number, bars: number) => {
    const moved = Math.round(ms + bars * a!.bar_ms);
    if (moved < 0 || moved / 1000 >= end) return;
    edit(name, { ms: moved });
    play(moved);
  };
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (!freeKey(e)) return;
      if (e.key === " " && !e.repeat) {
        e.preventDefault();
        if (player.playing) player.pause(); else if (ok) player.play(track.path);
      }
      const cue = ok && existing.find((c) => String(c.pad) === e.key);
      if (cue) play(cue.ms);
    };
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  });

  const plan = JSON.stringify([existing, cues.filter((c) => !c.taken), [...planned].map(([p, c]) => [p, c.name])]);
  /* oxlint-disable react-hooks/exhaustive-deps -- `plan` spells out everything used here, so equal cues don't draw the waveform again */
  const marks = useMemo<Mark[]>(() => [
    ...existing.map((c) => ({ ms: c.ms, label: `${c.pad}`, color: c.color, planned: false })),
    ...cues.filter((c) => !c.taken).map((c) => ({ ms: c.ms, label: c.name, color: CUE_COLORS[c.name] ?? "#999", planned: true })),
  ], [plan]);
  /* oxlint-enable react-hooks/exhaustive-deps */
  const out = cues.find((c) => c.name === "MIX OUT")?.ms;
  const bar = a?.bar_ms;
  const zone = useMemo<[number, number] | null>(() => (out === undefined || !bar ? null : [out / 1000, (out + 8 * bar) / 1000]), [out, bar]);
  const played = track.plays ? `played in ${track.plays} session${track.plays > 1 ? "s" : ""}` : "";
  const facts = [played, track.album === track.title ? "" : track.album, yearOf(track), genreOf(track)].filter(Boolean).join(" · ");
  const already = inSet(track), isMp3 = /\.mp3$/i.test(track.path);

  return (
    <>
      <div className="overview" onContextMenu={(e) => onMenu(e, track)}>
        <div className="art">{media?.art ? <img src={media.art} alt="" /> : <Icon name="library" />}</div>
        <div className="names"><h1 title={track.title}>{track.title}</h1><p>{track.artist || "Unknown artist"}<Version label={track.label} /></p>{facts && <small title={facts}>{facts}</small>}</div>
        <button className="icon-button" aria-label="Song actions" onClick={(e) => onMenu(e, track)}><Icon name="more" /></button>
      </div>
      <dl className="vitals">
        <div><dt>BPM</dt><dd>{bpmText(track.bpm)}</dd></div>
        <div><dt>Key</dt><dd>{track.key ?? "–"}</dd></div>
        <div><dt title={track.rated ? "Your own rating" : "Estimated from the sound"}>{track.rated ? "Energy, yours" : "Energy est."}</dt><dd>
          <button className="set-energy" title="Set it yourself" aria-label="Set the energy yourself" onClick={(e) => openMenu(e, () => [{ head: "Your rating" },
            ...RATES.map(([label, v]) => ({ label, checked: track.rated && track.energy === v, run: () => onRate(v) })),
            ...(track.rated ? ["-" as const, { label: "Go back to the estimate", run: () => onRate(null) }] : [])])}><Energy value={track.energy} rated={track.rated} /></button></dd></div>
        <div><dt>Time</dt><dd>{media ? clock(media.seconds) : track.seconds ? clock(track.seconds) : "–"}</dd></div>
      </dl>
      <div className="primary">
        <button className="action" disabled={already} title="Enter" onClick={() => desk.onAdd(track)}>{already ? `In ${setName}` : `Add to ${setName}`}</button>
        <button aria-pressed={comparing} title="Show tempo and key against this song in the list (C)" onClick={onCompare}><Icon name="compare" />{comparing ? "Comparing" : "Compare"}</button>
      </div>

      {track.status === "cloud" && <p className="note">This file is only in iCloud. Download it in Finder, then read the library again to play or analyze it.</p>}
      {track.status === "missing" && <p className="note">The file isn’t where Serato expects it.</p>}
      {ok && (media ? <Waveform path={track.path} media={media} marks={marks} window={zone} player={player} onTheme={theme} />
        : mediaError && !isMp3 ? <><p className="quiet">{mediaError}</p><div className="actions"><button onClick={() => player.toggle(track.path)}><Icon name={player.playing && player.path === track.path ? "pause" : "play"} />{player.playing && player.path === track.path ? "Pause" : "Play"}</button></div></>
        : mediaError ? <p className="error">{mediaError} <button className="link" onClick={() => revealItemInDir(track.path).catch((e) => setError(String(e)))}>Show in Finder</button></p> : <div className="wave loading" aria-label="Reading the audio" />)}
      {slow && <p className="note" role="status">Still waiting for this file. If macOS is asking whether Phrase Pilot may open the folder it’s in, choose Allow.</p>}
      {player.error && player.path === track.path && <p className="error">{player.error}</p>}

      <Section id="cues" title="Hot cues" aside={info && isMp3 && <span>{existing.length} saved{planned.size > 0 && `, ${planned.size} planned`}</span>}>
        {info && isMp3 && <div className="pads" aria-label="The eight hot cue pads">
          {PADS.map((n) => {
            const saved = existing.find((c) => c.pad === n), next = planned.get(n);
            const ours = info.added.includes(n);
            if (!saved && !next) return <div key={n} className="pad"><i>{n}</i></div>;
            const ms = (saved ?? next)!.ms, color = saved ? saved.color : CUE_COLORS[next!.name];
            return (
              <button key={n} className={`pad ${saved ? "saved" : "planned"}`} style={{ ["--c" as string]: color }} disabled={!ok} onClick={() => play(ms)}
                title={saved ? `${ours ? "Added by Phrase Pilot" : "Saved in the song"}. Press ${n} to play.` : "Planned. Not in the song yet."}>
                <i>{n}</i><span>{(saved ?? next)!.name || (saved ? "Cue" : "")}</span><time>{clock(ms / 1000)}</time>
              </button>
            );
          })}
        </div>}
        {cues.length > 0 && <div className="suggested">
          {cues.map((c) => (
            <Fragment key={c.name}><div className="cue">
              <input type="checkbox" aria-label={`Plan ${c.name}`} checked={c.on} disabled={c.taken || !canPlan} onChange={(e) => edit(c.name, { on: e.target.checked })} />
              <button className="name" disabled={!ok} onClick={() => play(c.ms)}><i style={{ background: CUE_COLORS[c.name] }} />{c.name}
                <small>{c.taken ? "saved" : padOf(c.name) ? `pad ${padOf(c.name)}` : trust(c.name)}</small></button>
              <button className="nudge" disabled={c.taken} aria-label={`Move ${c.name} back one bar`} title="Back one bar" onClick={() => nudge(c.name, c.ms, -1)}>−</button>
              <time>{clock(c.ms / 1000)}</time>
              <button className="nudge" disabled={c.taken} aria-label={`Move ${c.name} forward one bar`} title="Forward one bar" onClick={() => nudge(c.name, c.ms, 1)}>+</button>
            </div>
            {c.name === "MIX OUT" && !c.taken && <MixOuts outs={a?.outs} ms={c.ms} disabled={!ok} onPick={(ms) => { edit(c.name, { ms, on: true }); play(ms); }} />}</Fragment>
          ))}
        </div>}
        {ok && !confirming && <div className="actions">
          {!a && isMp3 && <button disabled={!!busy} onClick={() => run("analyze", () => invoke<Analysis>("analyze", { path: track.path }).then((r) => onAnalysis(track.path, r)))}>
            {busy === "analyze" ? "Listening to the song…" : "Suggest cue points"}</button>}
          {chosen.length > 0 && <button disabled={!!busy || tooMany > 0} onClick={() => setConfirming(true)}>
            {busy === "write" ? "Adding…" : `Add ${chosen.length} cue${chosen.length > 1 ? "s" : ""} to song…`}</button>}
          {info?.can_undo && <button disabled={!!busy} onClick={() => run("undo", () => invoke("undo_cues", { path: track.path }).then(() => { setMessage("Cues taken out again."); onWritten(); return refresh(); }))}>
            {busy === "undo" ? "Undoing…" : "Undo added cues"}</button>}
        </div>}
        {tooMany > 0 && <p className="quiet">{free.length ? `Only ${free.length} pad${free.length > 1 ? "s are" : " is"} free. Untick ${tooMany}.` : "All eight pads are in use."}</p>}
        {confirming && <div className="note">
          This changes the song file so Serato can see the cues. A backup is kept, and existing cues stay as they are. Serato has to be closed.
          <div className="actions">
            <button className="action" onClick={() => run("write", () => invoke("write_cues", { path: track.path, cues: chosen.map((c) => [c.name, c.ms]) })
              .then(() => { setMessage("Added. The cues will be on the pads next time you load this song in Serato."); onWritten(); return refresh(); }))}>Add to song</button>
            <button onClick={() => setConfirming(false)}>Cancel</button>
          </div>
        </div>}
        {message && <p className="quiet" role="status">{message}</p>}
        {info?.tag_error && <p className={isMp3 ? "error" : "quiet"}>{info.tag_error}</p>}
        {error && <p className="error">{error}</p>}
      </Section>

      {places.length > 0 && <Section id="places" title={`Best places in ${setName}`}>
        {places.map((p) => <div className="place" key={p.at}><span><b>{p.label}</b><small>{p.how}</small></span>
          <button className="add" aria-label={`Add it ${p.label}`} title="Add it here" onClick={() => onPlace(p.at)}><Icon name="plus" /></button></div>)}
      </Section>}

      {!hideNext && <Section id="next" title="Next song">
        {infoError ? <p className="error">{infoError}</p> : !info ? <p className="quiet">Ranking your library…</p>
          : <Transitions seed={track} matches={info.matches} desk={desk} hideSet={hideSet} />}
      </Section>}

      {copies.length > 1 && <Section id="copies" title="Copies" aside={<span>{copies.length}</span>}>
        {copies.map((c) => (
          <button className="copy" key={c.path} title={c.path} disabled={c.path === track.path} onClick={() => onSelect(c.path)}>
            <span>{c.path.split("/").slice(-2).join("/")}</span>
            <small>{c.path === track.path ? "This one" : c.status === "cloud" ? "iCloud" : c.status === "missing" ? "Missing" : c.cues ? `${c.cues} cues` : "No cues"}</small></button>
        ))}
      </Section>}
    </>
  );
}
