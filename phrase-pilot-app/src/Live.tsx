import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import Transitions, { type Desk } from "./Transitions";
import { bpmText } from "./mix";
import { Energy } from "./ui";
import type { LiveState, Match, Track } from "./types";

/** What Serato is playing now and what could follow it. */
export default function Live({ state, error, desk }: { state: LiveState | null; error: string; desk: Desk }) {
  const [found, setFound] = useState<{ id: number | null; matches: Match[] } | null>(null);
  const [matchError, setMatchError] = useState("");
  const current = state?.decks.find((d) => d.played);
  const onDecks = state?.decks.map((d) => d.id).join() ?? "", playing = current?.id;
  useEffect(() => {
    let here = true;
    setMatchError("");
    if (playing !== undefined) invoke<{ id: number | null; matches: Match[] }>("live_matches").then((r) => here && setFound(r), (e) => here && setMatchError(String(e)));
    return () => { here = false; };
  }, [playing, onDecks]);
  const known = current && desk.byPath.get(current.path);
  const seed = useMemo<Track | null>(() => known ?? (current ? {
    path: current.path, title: current.title, artist: current.artist, album: "", genre: "", year: "", bpm: current.bpm,
    key: /^\d{1,2}[AB]$/i.test(current.key) ? current.key.toUpperCase() : null,
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- what is on a deck keeps its id, so the id stands for all of it
    seconds: null, status: "ok", analysis: null, added: null, song: "", base: "", energy: null, cues: 0, file: "", rated: false, plays: 0, label: "", checked: false } : null), [known, playing]);

  if (error) return <div className="blank"><h1>Can’t read what Serato is playing</h1><p className="error">{error}</p></div>;
  if (!state) return <div className="blank"><p>Looking for Serato…</p></div>;
  if (!state.running) return <div className="blank"><h1>Serato isn’t open</h1><p>Open Serato DJ and play a song. It shows up here by itself.</p></div>;
  return (
    <div className="live">
      <div className="decks">
        {[...state.decks].sort((a, b) => Number(b === current) - Number(a === current)).map((d) => {
          const t = desk.byPath.get(d.path), on = d === current;
          return (
            <button key={d.id} className={`deck ${on ? "on" : ""}`} disabled={!t} onClick={() => desk.onOpen(d.path)}>
              <span className="deck-no">Deck {d.deck}<small>{on ? "Playing" : d.played ? "Also playing" : "Loaded"}</small></span>
              <span className="who"><b>{d.title}</b><small>{d.artist || "Unknown artist"}</small></span>
              <span className="deck-nums"><b>{bpmText(d.bpm)}</b><b>{t?.key ?? (d.key || "–")}</b><Energy value={t?.energy ?? null} rated={t?.rated} /></span>
            </button>
          );
        })}
        {!state.decks.length && <p className="quiet">Serato is open with nothing loaded.</p>}
      </div>
      {current && seed ? <>
        <h2>After {current.title}</h2>
        {matchError ? <p className="error">{matchError}</p> : found?.id !== current.id ? <p className="quiet">Ranking your library…</p>
          : <Transitions seed={seed} matches={found.matches} desk={desk} big />}
      </> : state.decks.length > 0 && <p className="quiet">Play a song to rank what could follow it.</p>}
    </div>
  );
}
