import { compare } from "./mix.ts";
import type { Track } from "./types";

type Song = Pick<Track, "bpm" | "key" | "energy" | "artist"> | undefined;
/** shape: keep the energy curve the set has now. build: rise to a peak near the end. smooth: only the transitions. */
export type Shape = "shape" | "build" | "smooth";
const BLANK = { bpm: 0, key: null, energy: null, artist: "" };

/** How rough it is to go from one song to the next. 0 is seamless; a cut costs more than anything else can. */
function rough(x: Song, y: Song): number {
  const a = x ?? BLANK, b = y ?? BLANK, m = compare(a, b);
  const gap = Math.abs(m.tempo.delta ?? 0) * 100;
  const tempo = m.tempo.delta === null ? 3 : gap <= 3 ? gap * 0.1 : gap <= 6 ? 0.6 + (gap - 3) * 0.3 : 6 + Math.min(gap, 40) * 0.05;
  const key = { good: 0, ok: 0.6, unknown: 0.6, bad: 1.2 }[m.key.fit];
  const artist = a.artist && a.artist.toLowerCase() === b.artist.toLowerCase() ? 1.5 : 0;
  return tempo + key + artist + Math.abs(m.energy ?? 1) * 0.15;
}

export const tally = (songs: Song[]) => {
  const steps = songs.slice(1).map((b, i) => compare(songs[i] ?? BLANK, b ?? BLANK));
  return { cuts: steps.filter((s) => s.cut).length, clashes: steps.filter((s) => s.key.fit === "bad").length };
};

/** The energy wanted at every place in the set, or null when only transitions matter. */
function wanted(songs: Song[], shape: Shape): number[] | null {
  const known = songs.map((s) => s?.energy).filter((e) => !!e) as number[];
  if (shape === "smooth" || !known.length) return null;
  const n = songs.length;
  if (shape === "build") {  // the same songs' energies, lowest first, with a short come-down at the end
    const up = [...known].sort((a, b) => a - b), down = Math.floor(n * 0.08), peak = n - down;
    return songs.map((_, i) => (i < peak ? up[Math.min(up.length - 1, Math.floor(i / peak * up.length))] : up[Math.floor(up.length * (0.9 - 0.4 * (i - peak + 1) / down))]));
  }
  const reach = Math.max(1, Math.round(n / 24));  // the curve without its song-to-song jitter
  return songs.map((_, i) => {
    const near = songs.slice(Math.max(0, i - reach), i + reach + 1).map((s) => s?.energy).filter((e) => !!e) as number[];
    return near.length ? near.reduce((a, b) => a + b, 0) / near.length : known.reduce((a, b) => a + b, 0) / known.length;
  });
}

/** A smoother running order, as positions in the old one. The first song stays first unless the set should build.
 *  The same set always gives the same answer, and never a rougher one than it had. */
export function reorder(songs: Song[], shape: Shape): number[] {
  const n = songs.length, start = songs.map((_, i) => i);
  if (n < 3) return start;
  const cost = new Float32Array(n * n), place = new Float32Array(n * n), goal = wanted(songs, shape);
  for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) {
    cost[a * n + b] = a === b ? 0 : rough(songs[a], songs[b]);
    if (goal) place[a * n + b] = songs[a]?.energy ? Math.abs(songs[a]!.energy! - goal[b]) * 0.7 : 0;
  }
  const fixed = shape === "build" ? 0 : 1;
  const total = (o: ArrayLike<number>) => {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += place[o[i] * n + i] + (i ? cost[o[i - 1] * n + o[i]] : 0);
    return sum;
  };
  /** Always the best next song from here. */
  const greedy = (first: number) => {
    const left = new Set(start), out = [first];
    left.delete(first);
    while (left.size) {
      const at = out.length, from = out[at - 1];
      let best = -1, low = Infinity;
      for (const s of left) { const c = cost[from * n + s] + place[s * n + at]; if (c < low) { low = c; best = s; } }
      out.push(best); left.delete(best);
    }
    return out;
  };
  let seed = 7;
  const random = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x80000000; };
  const calm = start.reduce((a, b) => (place[b * n] < place[a * n] ? b : a), 0);
  const first = fixed ? 0 : calm;
  let best = [...start], bestCost = total(start);
  const opening = greedy(first);
  let now = Int32Array.from(total(opening) < bestCost ? opening : start), nowCost = total(now);
  if (nowCost < bestCost) { best = [...now]; bestCost = nowCost; }
  const next = new Int32Array(n), rounds = Math.min(1_200_000, Math.floor(200_000_000 / n));
  for (let r = 0; r < rounds; r++) {  // try small changes, accepting some worse ones early on so it doesn't get stuck
    const heat = 0.6 * (1 - r / rounds) ** 2 + 0.001;
    let i = fixed + Math.floor(random() * (n - fixed)), j = fixed + Math.floor(random() * (n - fixed));
    if (i > j) [i, j] = [j, i];
    if (i === j) continue;
    next.set(now);
    const kind = random();
    if (kind < 0.4) for (let k = 0; k <= j - i; k++) next[i + k] = now[j - k];  // turn a stretch around
    else if (kind < 0.7) { const s = now[i]; next.copyWithin(i, i + 1, j + 1); next[j] = s; }  // move a song later
    else if (kind < 0.9) { const s = now[j]; next.copyWithin(i + 1, i, j); next[i] = s; }  // or earlier
    else { next[i] = now[j]; next[j] = now[i]; }
    let change = 0;
    for (let k = i; k <= Math.min(j + 1, n - 1); k++) {
      if (k) change += cost[next[k - 1] * n + next[k]] - cost[now[k - 1] * n + now[k]];
      change += place[next[k] * n + k] - place[now[k] * n + k];
    }
    if (change < 0 || random() < Math.exp(-change / heat)) {
      now.set(next); nowCost += change;
      if (nowCost < bestCost - 1e-3) { best = [...now]; bestCost = nowCost; }
    }
  }
  return total(best) <= total(start) ? best : start;
}
