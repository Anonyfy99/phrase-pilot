import { compare } from "./mix.ts";
import type { Track } from "./types";

type Song = Pick<Track, "bpm" | "key" | "energy" | "artist"> | undefined;
/** shape: keep the energy curve the set has now. build: rise to a peak near the end. smooth: only the transitions. */
export type Shape = "shape" | "build" | "smooth";
const BLANK = { bpm: 0, key: null, energy: null, artist: "" };

/** How rough it is to go from one song to the next. 0 is seamless; a cut costs more than anything else can.
 *  Energy only counts when it is asked for: until it is your own rating it is a guess. */
function rough(x: Song, y: Song, energy = true): number {
  const a = x ?? BLANK, b = y ?? BLANK, m = compare(a, b);
  const gap = Math.abs(m.tempo.delta ?? 0) * 100;
  const tempo = m.tempo.delta === null ? 3 : gap <= 3 ? gap * 0.1 : gap <= 6 ? 0.6 + (gap - 3) * 0.3 : 6 + Math.min(gap, 40) * 0.05;
  const key = { good: 0, ok: 0.6, unknown: 0.6, bad: 1.2 }[m.key.fit];
  const artist = a.artist && a.artist.toLowerCase() === b.artist.toLowerCase() ? 1.5 : 0;
  return tempo + key + artist + (energy ? Math.abs(m.energy ?? 1) * 0.15 : 0);
}

export const tally = (songs: Song[]) => {
  const steps = songs.slice(1).map((b, i) => compare(songs[i] ?? BLANK, b ?? BLANK));
  return { cuts: steps.filter((s) => s.cut).length, clashes: steps.filter((s) => s.key.fit === "bad").length };
};

/** The energy wanted at every place in the set, or null when only transitions matter. */
function wanted(songs: Song[], shape: Shape, last: boolean): number[] | null {
  const known = songs.map((s) => s?.energy).filter((e) => !!e) as number[];
  if (shape === "smooth" || !known.length) return null;
  const n = songs.length;
  if (shape === "build") {  // the same songs' energies, lowest first, with a short come-down where the set ends
    const up = [...known].sort((a, b) => a - b), down = last ? Math.floor(n * 0.08) : 0, peak = n - down;
    return songs.map((_, i) => (i < peak ? up[Math.min(up.length - 1, Math.floor(i / peak * up.length))] : up[Math.floor(up.length * (0.9 - 0.4 * (i - peak + 1) / down))]));
  }
  const reach = Math.max(1, Math.round(n / 24));  // the curve without its song-to-song jitter
  return songs.map((_, i) => {
    const near = songs.slice(Math.max(0, i - reach), i + reach + 1).map((s) => s?.energy).filter((e) => !!e) as number[];
    return near.length ? near.reduce((a, b) => a + b, 0) / near.length : known.reduce((a, b) => a + b, 0) / known.length;
  });
}

/** Where a song adds the least roughness: `at` other songs come before it. Best first; places needing a tempo cut only if there is nothing else. */
export function bestPlaces(songs: Song[], t: NonNullable<Song>, top = 3): number[] {
  if (!(t.bpm > 0)) return [];
  const all = Array.from({ length: songs.length + 1 }, (_, at) => {
    const near = [at > 0 && compare(songs[at - 1] ?? BLANK, t), at < songs.length && compare(t, songs[at] ?? BLANK)];
    return { at, cut: near.some((m) => m && m.cut), cost: (at ? rough(songs[at - 1], t, false) : 0) + (at < songs.length ? rough(t, songs[at], false) : 0)
      - (at && at < songs.length ? rough(songs[at - 1], songs[at], false) : 0) };
  }).sort((a, b) => a.cost - b.cost || a.at - b.at);
  const easy = all.filter((p) => !p.cut);
  return (easy.length ? easy : all).slice(0, top).map((p) => p.at);
}

/** What Reorder has to respect: the section each place belongs to, and the places whose song must stay. */
export type Limits = { group?: string[]; fixed?: boolean[] };

/** A smoother running order, as positions in the old one. No song leaves its section and fixed songs keep their place.
 *  The first song stays first unless the set should build. The same set always gives the same answer, and never a
 *  rougher one than it had. */
export function reorder(songs: Song[], shape: Shape, limits: Limits = {}): number[] {
  const n = songs.length, start = songs.map((_, i) => i);
  if (n < 3) return start;
  const group = limits.group ?? songs.map(() => ""), names = [...new Set(group)];
  const stays = start.map((i) => !!limits.fixed?.[i] || (i === 0 && shape !== "build"));
  const slots = names.map((g) => start.filter((i) => group[i] === g && !stays[i]));  // the places each section can shuffle
  const open = slots.flatMap((s, g) => s.map((_, i) => [g, i] as const));
  if (slots.every((s) => s.length < 2)) return start;
  const goal: (number | null)[] = start.map(() => null);
  names.forEach((g, k) => {
    const at = start.filter((i) => group[i] === g);
    wanted(at.map((i) => songs[i]), shape, k === names.length - 1)?.forEach((v, i) => { goal[at[i]] = v; });
  });
  const cost = new Float32Array(n * n), place = new Float32Array(n * n);
  for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) {
    cost[a * n + b] = a === b ? 0 : rough(songs[a], songs[b], shape !== "smooth");
    if (goal[b] !== null) place[a * n + b] = songs[a]?.energy ? Math.abs(songs[a]!.energy! - goal[b]!) * 0.7 : 0;
  }
  const total = (o: ArrayLike<number>) => {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += place[o[i] * n + i] + (i ? cost[o[i - 1] * n + o[i]] : 0);
    return sum;
  };
  /** Always the best next song from here, out of the ones allowed in that place. */
  const greedy = () => {
    const left = new Map(names.map((g, k) => [g, new Set(slots[k])])), out: number[] = [];
    for (let at = 0; at < n; at++) {
      if (stays[at]) { out.push(at); continue; }
      const mine = left.get(group[at])!;
      let best = -1, low = Infinity;
      for (const s of mine) { const c = (at ? cost[out[at - 1] * n + s] : 0) + place[s * n + at]; if (c < low) { low = c; best = s; } }
      out.push(best); mine.delete(best);
    }
    return out;
  };
  let seed = 7;
  const random = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x80000000; };
  let best = [...start], bestCost = total(start);
  const opening = greedy();
  let now = Int32Array.from(total(opening) < bestCost ? opening : start), nowCost = total(now);
  if (nowCost < bestCost) { best = [...now]; bestCost = nowCost; }
  const next = new Int32Array(n), rounds = Math.min(1_200_000, Math.floor(200_000_000 / n));
  for (let r = 0; r < rounds; r++) {  // try small changes, accepting some worse ones early on so it doesn't get stuck
    const heat = 0.6 * (1 - r / rounds) ** 2 + 0.001;
    const [g, one] = open[Math.floor(random() * open.length)], s = slots[g], two = Math.floor(random() * s.length);
    const i = Math.min(one, two), j = Math.max(one, two);
    if (i === j) continue;
    next.set(now);
    const kind = random();
    if (kind < 0.4) for (let k = 0; k <= j - i; k++) next[s[i + k]] = now[s[j - k]];  // turn a stretch around
    else if (kind < 0.7) { for (let k = i; k < j; k++) next[s[k]] = now[s[k + 1]]; next[s[j]] = now[s[i]]; }  // move a song later
    else if (kind < 0.9) { for (let k = i; k < j; k++) next[s[k + 1]] = now[s[k]]; next[s[i]] = now[s[j]]; }  // or earlier
    else { next[s[i]] = now[s[j]]; next[s[j]] = now[s[i]]; }
    let change = 0;
    for (let k = s[i]; k <= Math.min(s[j] + 1, n - 1); k++) {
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
