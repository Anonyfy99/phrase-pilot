import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { clock } from "./mix";
import { Icon, useWidth, type Press } from "./ui";
import type { Player } from "./player";

export type Media = { seconds: number; rate: number; bands: Uint8Array[]; bars: number[]; lead: number; art: string | null };
export type Mark = { ms: number; label: string; color: string; planned: boolean };
type Raw = Omit<Media, "bands"> & { bands: string[] };

const kept = new Map<string, Promise<Media>>();  // the last few songs, so going back is instant
export function loadMedia(path: string): Promise<Media> {
  let job = kept.get(path);
  if (!job) {
    job = invoke<Raw>("media", { path }).then((m) => ({ ...m, bands: m.bands.map((b) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0))) }));
    job.catch(() => kept.delete(path));
  }
  kept.delete(path); kept.set(path, job);
  if (kept.size > 12) kept.delete(kept.keys().next().value!);
  return job;
}

const WINDOW = 12;  // seconds shown in the close-up
/** The bar playing at this moment: its index, or -1 before the first. */
export const barAt = (bars: number[], ms: number) => {
  let [low, high] = [0, bars.length];
  while (low < high) { const mid = (low + high) >> 1; if (bars[mid] <= ms + 5) low = mid + 1; else high = mid; }
  return low - 1;
};

/** Each band drawn over the last: bass at the back, then mids, then highs. */
function drawBands(g: CanvasRenderingContext2D, m: Media, w: number, h: number, from: number, to: number, colors: string[], middle: boolean) {
  const per = (to - from) * m.rate / w;
  m.bands.forEach((band, i) => {
    g.fillStyle = colors[i];
    const scale = [1, 0.72, 0.42][i];
    for (let x = 0; x < w; x++) {
      const a = Math.floor(from * m.rate + x * per), b = Math.max(a + 1, Math.floor(from * m.rate + (x + 1) * per));
      let top = 0;
      for (let k = Math.max(0, a); k < b && k < band.length; k++) if (band[k] > top) top = band[k];
      const y = Math.round(top / 255 * scale * h);
      if (y) g.fillRect(x, middle ? (h - y) / 2 : h - y, 1, y);
    }
  });
}

/** The song's real waveform: a close-up that scrolls with playback, and the whole song below it. */
export default function Waveform({ path, media, marks, window: zone, player, onTheme }: {
  path: string; media: Media; marks: Mark[]; window: [number, number] | null; player: Player; onTheme: string;
}) {
  const [box, width] = useWidth<HTMLDivElement>();
  const near = useRef<HTMLCanvasElement>(null), whole = useRef<HTMLCanvasElement>(null);
  const picture = useRef<HTMLCanvasElement | null>(null);  // the whole song, drawn once
  const [now, setNow] = useState(0);
  const mine = player.path === path;
  const drag = useRef<{ x: number; at: number } | null>(null);
  const { seconds, bars, lead } = media;

  useEffect(() => {
    if (!width) return;
    const dpr = devicePixelRatio || 1, css = getComputedStyle(document.documentElement);
    const v = (n: string) => css.getPropertyValue(n).trim();
    const colors = [v("--wave-low"), v("--wave-mid"), v("--wave-high")];
    const [W, H1, H2] = [Math.round(width * dpr), Math.round(76 * dpr), Math.round(34 * dpr)];
    const pic = document.createElement("canvas");
    pic.width = W; pic.height = H2;
    drawBands(pic.getContext("2d")!, media, W, H2, 0, seconds, colors, false);
    picture.current = pic;
    for (const [c, h] of [[near.current!, H1], [whole.current!, H2]] as const) { c.width = W; c.height = h; }

    const draw = () => {
      const t = mine ? player.audio.currentTime : 0;
      setNow(t);
      let g = near.current!.getContext("2d")!;
      const from = t - WINDOW / 2, x = (s: number) => (s - from) / WINDOW * W;
      g.clearRect(0, 0, W, H1);
      if (zone) { g.fillStyle = v("--zone"); g.fillRect(x(zone[0]), 0, x(zone[1]) - x(zone[0]), H1); }
      drawBands(g, media, W, H1, from, from + WINDOW, colors, true);
      for (let i = Math.max(0, barAt(bars, from * 1000)); i < bars.length && bars[i] / 1000 < from + WINDOW; i++) {
        const phrase = (i - lead) % 8 === 0;
        g.fillStyle = v(phrase ? "--phrase" : "--bar");
        g.fillRect(Math.round(x(bars[i] / 1000)), 0, phrase ? 2 * dpr : dpr, phrase ? H1 : 6 * dpr);
      }
      g.font = `600 ${10 * dpr}px -apple-system, sans-serif`; g.textBaseline = "middle";
      for (const m of marks) {
        const at = Math.round(x(m.ms / 1000)), wide = g.measureText(m.label).width + 8 * dpr;
        if (at < -wide || at > W) continue;
        g.fillStyle = g.strokeStyle = m.color; g.lineWidth = dpr;
        g.fillRect(at, 0, 2 * dpr, H1);
        if (m.planned) { g.fillStyle = v("--well"); g.fillRect(at, H1 - 15 * dpr, wide, 15 * dpr); g.strokeRect(at + dpr / 2, H1 - 14.5 * dpr, wide, 14 * dpr); }
        else g.fillRect(at, H1 - 15 * dpr, wide, 15 * dpr);
        g.fillStyle = m.planned ? m.color : "#0c0e10"; g.fillText(m.label, at + 4 * dpr, H1 - 7 * dpr);
      }
      g.fillStyle = v("--text"); g.fillRect(W / 2 - dpr / 2, 0, dpr * 1.5, H1);

      g = whole.current!.getContext("2d")!;
      const X = (s: number) => Math.round(s / seconds * W);
      g.clearRect(0, 0, W, H2);
      if (zone) { g.fillStyle = v("--zone"); g.fillRect(X(zone[0]), 0, X(zone[1]) - X(zone[0]), H2); }
      g.globalAlpha = 0.35; g.drawImage(pic, 0, 0); g.globalAlpha = 1;
      if (X(t) < W) g.drawImage(pic, X(t), 0, W - X(t), H2, X(t), 0, W - X(t), H2);
      for (const m of marks) { g.fillStyle = m.color; g.fillRect(X(m.ms / 1000), m.planned ? H2 / 2 : 0, 2 * dpr, H2); }
      g.fillStyle = v("--text"); g.fillRect(X(t), 0, 1.5 * dpr, H2);
    };
    draw();
    if (!mine) return;
    let frame = 0;
    const loop = () => { draw(); frame = requestAnimationFrame(loop); };
    if (player.playing) loop();
    player.audio.addEventListener("seeked", draw); player.audio.addEventListener("seeking", draw);
    return () => { cancelAnimationFrame(frame); player.audio.removeEventListener("seeked", draw); player.audio.removeEventListener("seeking", draw); };
  }, [width, media, marks, zone, mine, player.playing, player.audio, seconds, bars, lead, onTheme]);

  const jump = (e: Press) => {
    const r = e.currentTarget.getBoundingClientRect();
    player.seek(path, Math.min(seconds - 0.1, Math.max(0, (e.clientX - r.left) / r.width * seconds)));
  };
  const playing = mine && player.playing, bar = barAt(bars, now * 1000), count = bar - lead;
  return (
    <div className="wave" ref={box}>
      <canvas ref={near} className="near" title="Drag to move through the song. Tall lines mark every 8 bars, counted from the first downbeat Serato marked."
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, at: mine ? player.audio.currentTime : 0 }; }}
        onPointerMove={(e) => drag.current && player.seek(path, Math.min(seconds - 0.1, drag.current.at - (e.clientX - drag.current.x) / width * WINDOW))}
        onPointerUp={() => { drag.current = null; }} />
      <canvas ref={whole} className="whole" aria-label="Whole song. Click to jump." onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); jump(e); }}
        onPointerMove={(e) => e.buttons === 1 && jump(e)} />
      <div className="transport">
        <button className="play" aria-label={playing ? "Pause" : "Play"} title="Space" onClick={() => player.toggle(path)}><Icon name={playing ? "pause" : "play"} /></button>
        <b>{clock(now)}</b><span>−{clock(Math.max(0, seconds - now))}</span>
        <em title="Bars and 8-bar phrases, counted from the first downbeat Serato marked">{!bars.length ? "No beatgrid"
          : count < 0 ? "Before the first downbeat" : `Bar ${count + 1}  ·  phrase ${Math.floor(count / 8) + 1}, bar ${count % 8 + 1} of 8`}</em>
      </div>
    </div>
  );
}
