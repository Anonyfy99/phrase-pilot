import { useEffect, useRef, useState } from "react";
import { ENOUGH, ratedCount, RATES, toRate } from "./rating";
import { Dialog, Icon } from "./ui";
import type { Player } from "./player";
import type { Track } from "./types";

/** Rating songs by ear, one at a time. The estimate isn't shown, so it can't sway you. */
export default function Rate({ tracks, player, onRate, onClose }: { tracks: Track[]; player: Player; onRate: (t: Track, energy: number) => Promise<void>; onClose: () => void }) {
  const [queue] = useState(() => toRate(tracks));
  const [at, setAt] = useState(0);
  const [given, setGiven] = useState<Record<string, number>>({});
  const [error, setError] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const t = queue[at], done = ratedCount(tracks);
  const { play, pause } = player;
  useEffect(() => { box.current?.focus(); return pause; }, [pause]);
  useEffect(() => {
    if (!t) { pause(); return; }
    play(t.path, (t.analysis?.cues.find((c) => c[0] === "START")?.[1] ?? (t.seconds ?? 0) * 350) / 1000);
  }, [t, play, pause]);
  const rate = (energy: number) => {
    setError(""); setGiven((g) => ({ ...g, [t.path]: energy })); setAt(at + 1);
    onRate(t, energy).catch((e) => setError(`“${t.title}” wasn’t saved: ${e}`));
  };
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.key === "Escape" || e.key === "Tab" || e.key === "Enter") return;
      e.stopPropagation(); e.preventDefault();
      if (e.repeat) return;
      if (e.key === "ArrowLeft") setAt(Math.max(0, at - 1));
      if (!t) return;
      const n = Number(e.key);
      if (n >= 1 && n <= RATES.length) rate(RATES[n - 1][1]);
      if (e.key === "ArrowRight") setAt(at + 1);
      if (e.key === " ") player.toggle(t.path);
    };
    window.addEventListener("keydown", press, true);
    return () => window.removeEventListener("keydown", press, true);
  });
  return (
    <Dialog title="Rate energy by ear" onClose={onClose}>
      <div className="rate" ref={box} tabIndex={-1}>
        {t ? <>
          <p>How much energy does this bring to a dance floor? Go with your gut. Your ratings replace the estimate for these songs.</p>
          <div className="rate-song">
            <button className="play small" aria-label={player.playing ? "Pause" : "Play"} onClick={() => player.toggle(t.path)}><Icon name={player.playing ? "pause" : "play"} /></button>
            <span><b>{t.title}</b><small>{t.artist || "Unknown artist"}</small></span></div>
          <div className="segments" role="group" aria-label="Energy">
            {RATES.map(([label, v], i) => <button key={v} aria-pressed={given[t.path] === v} onClick={() => rate(v)}><kbd>{i + 1}</kbd>{label}</button>)}</div>
          <div className="actions"><button disabled={!at} onClick={() => setAt(at - 1)}>← Back</button><button onClick={() => setAt(at + 1)}>Skip →</button></div>
        </> : <p>{done >= ENOUGH ? "That’s enough to test the energy estimate against. Thank you." : queue.length ? "That’s the end of this list. Open it again to go through the ones you skipped." : "There are no more songs on this Mac to rate."}</p>}
        <p className="quiet">{done} of {ENOUGH} rated. Each one is saved as you go, so you can stop any time.</p>
        {(error || player.error) && <p className="error">{error || player.error}</p>}
      </div>
    </Dialog>
  );
}
