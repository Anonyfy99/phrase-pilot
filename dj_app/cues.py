"""Suggest hot cues for a track, on the beatgrid Serato already saved in the file.

START (the song proper begins) and MIX OUT (8 bars before a section ends) come from a small model trained on
tracks that already had labelled hot cues: see train_cues.py. DROP and BREAKDOWN are only the largest rise and fall
in loudness; there were no labels to check them against.
"""
import json
from pathlib import Path

import numpy as np

VERSION = 3  # raise when suggestions change, so saved ones from older versions are ignored
MODEL = Path(__file__).with_name("cue_model.json")
BANDS = [30, 120, 250, 500, 1000, 2000, 4000, 8000, 16000]
FINE = np.geomspace(60, 12000, 29)


def read_grid(path):
    """Serato's beatgrid as [(seconds, beats to next marker), ..., (seconds, bpm)]; None if there is none."""
    from serato_tools.track_beatgrid import TrackBeatgrid
    entries = TrackBeatgrid(str(path)).entries
    grid = [tuple(e) for e in entries[:-1]] if entries else []
    return grid if grid and 40 < grid[-1][1] < 300 else None


def bar_times(grid, duration):
    """Start of every bar, and how many whole bars come before the grid's first marker (a downbeat)."""
    beats = []
    for (p, n), (q, _) in zip(grid[:-1], grid[1:]):
        beats += list(p + (q - p) * np.arange(n) / n)
    p, bpm = grid[-1]
    beats += list(np.arange(p, duration, 60 / bpm))
    if len(beats) < 64:
        raise ValueError("This track is too short to suggest cue points.")
    beat = beats[1] - beats[0]
    lead = int(beats[0] / (4 * beat))
    return np.array([beats[0] - beat * i for i in range(lead * 4, 0, -1)] + beats)[::4], lead


def features(path, grid):
    """Per-bar loudness, vocal hints (stereo centre, movement) and rhythm."""
    import soundfile as sf
    from scipy.signal import stft
    y, sr = sf.read(path, dtype="float32", always_2d=True)
    duration = len(y) / sr
    side, y = (y[:, 0] - y[:, -1]) / 2, y.mean(1)
    kw = dict(nperseg=4096, noverlap=2048, boundary=None, padded=False)
    f, t, z = stft(y, sr, **kw)
    power, side_power = np.abs(z) ** 2, np.abs(stft(side, sr, **kw)[2]) ** 2

    def pool(p, edges):
        return np.stack([p[(f >= a) & (f < b)].sum(0) for a, b in zip(edges[:-1], edges[1:])])

    band, side_band = pool(power, BANDS), pool(side_power, BANDS)
    fine, log_band = np.log10(pool(power, FINE) + 1e-7), np.log10(band + 1e-7)
    bars, lead = bar_times(grid, duration)
    at = np.searchsorted(t, np.append(bars, duration))
    spans = [slice(min(a, band.shape[1] - 1), max(b, a + 1)) for a, b in zip(at[:-1], at[1:])]

    def rhythm(q):  # 8 slots in the bar x 3 bands
        slots = np.array_split(np.arange(max(1, min(q.stop, band.shape[1]) - q.start)), 8)
        return [log_band[a:b, q][:, s].mean() if len(s) else 0 for a, b in ((0, 2), (2, 6), (6, 8)) for s in slots]

    return dict(
        F=np.log10(np.array([band[:, q].mean(1) for q in spans]) + 1e-9),
        V=np.array([log_band[:, q].std(1) for q in spans]),
        C=np.array([np.log10((band[2:7, q].mean(1) + 1e-9) / (side_band[2:7, q].mean(1) + 1e-9)).clip(-1, 4)
                    for q in spans]),
        G=np.array([fine[:, q].mean(1) for q in spans]),
        R=np.array([rhythm(q) for q in spans]),
        bars=bars, lead=lead)


def loudness(fe):
    tot = np.log10((10 ** fe["F"]).sum(1) + 1e-9)
    return (tot - np.median(tot)) / (tot.std() + 1e-6)


def candidates(fe):
    """One row of model inputs per 4-bar line, and the bar number of each."""
    n, lead, tot = len(fe["F"]), fe["lead"], loudness(fe)
    x = fe["F"] - np.median(fe["F"], 0)
    x = x / (x.std() + 1e-6)
    v, c, g, r = ((m - np.median(m, 0)) / (m.std() + 1e-6) for m in (fe["V"], fe["C"], fe["G"], fe["R"]))
    gr = np.hstack([g, r])
    gr = gr - gr.mean(0)
    gr = gr / (np.linalg.norm(gr, axis=1, keepdims=True) + 1e-6)
    same = gr @ gr.T

    def m(a, i, j):
        i, j = max(i, 0), min(max(j, 1), n)
        return a[i:j].mean(0) if j > i else a[:1].mean(0)

    def sim(a, b, length=4):
        s = [same[a + i, b + i] for i in range(length) if 0 <= a + i < n and 0 <= b + i < n]
        return np.mean(s) if s else 0.0

    def block(a, b):
        q = same[max(a, 0):max(a + 8, 0), max(b, 0):max(b + 8, 0)]
        return q.mean() if q.size else 0.0

    ks, rows = list(range(lead % 4, n - 1, 4)), []
    for k in ks:
        d4, d8, b = m(x, k, k + 4) - m(x, k - 4, k), m(x, k, k + 8) - m(x, k - 8, k), k - lead
        later = m(x, k + 8, k + 12) - m(x, k, k + 8)
        rows.append(np.r_[
            d4, d8, np.abs(d4).mean(), np.abs(d8).mean(), m(x, k, k + 4), m(x, k - 4, k),
            m(tot, k, k + 8), m(tot, k - 8, k), m(tot, k, k + 8) - m(tot, k - 8, k),
            m(tot, k + 8, k + 12) - m(tot, k, k + 8), np.abs(later).mean(), later,
            m(v, k, k + 4) - m(v, k - 4, k), m(v, k, k + 4), m(c, k, k + 4) - m(c, k - 4, k), m(c, k, k + 4),
            m(c, k, k + 8) - m(c, k - 8, k),
            sim(k - 4, k), sim(k - 8, k - 4), sim(k, k + 4), sim(k + 4, k + 8), sim(k - 8, k, 8),
            block(k - 8, k), block(k - 8, k - 8), block(k, k), block(k + 8, k), block(k + 8, k + 8), block(0, k),
            block(lead, k + 8), max([block(j, k) for j in range(lead % 4, max(k - 7, 1), 4)] or [0]),
            np.linalg.norm(m(g, k, k + 4) - m(g, k - 4, k)), np.linalg.norm(m(r, k, k + 4) - m(r, k - 4, k)),
            b == 0, b == 4, b == 8, b == 16, b % 8 == 0, b % 16 == 0, k / n, (k / n) ** 2, min(b, 32) / 32, b < 4])
    a = np.array(rows, float)
    w = a[:, :-10]  # also relative to the rest of this track
    return np.hstack([a, (w - w.mean(0)) / (w.std(0) + 1e-6)]), np.array(ks)


def score(trees, rows):
    """Sum of decision trees stored as [feature, threshold, left, right, value] nodes (feature -1 = leaf)."""
    out = np.zeros(len(rows))
    for tree in trees:
        for i, row in enumerate(rows):
            node = tree[0]
            while node[0] >= 0:
                node = tree[node[2] if row[node[0]] <= node[1] else node[3]]
            out[i] += node[4]
    return out


def analyze(path):
    """Suggest cues: {"v", "bpm", "bar_ms", "cues": [(name, milliseconds), ...], "outs": [ms, ...]}, cues in track order.

    `outs` are the three likeliest places to mix out, best first. The best one is right on 44% of songs not used in
    training, and one of the three on 74%."""
    grid = read_grid(path)
    if grid is None:
        raise ValueError("Serato hasn’t saved a beatgrid for this track. Analyze it in Serato first.")
    fe = features(path, grid)
    rows, ks = candidates(fe)
    model, tot, n = json.loads(MODEL.read_text()), loudness(fe), len(fe["bars"])
    heard = [k for k in ks if tot[k:k + 4].mean() > -3]
    intro = heard[0] if heard else ks[0]
    p = score(model["START"], rows)
    start = max((k for k in ks if k > intro), key=lambda k: p[list(ks).index(k)], default=None)
    found, outs = {"INTRO": intro}, []
    if start is not None:
        found["START"] = start
        p = score(model["MIX OUT"], rows)
        outs = sorted((k for k in ks if k >= start + 16), key=lambda k: -p[list(ks).index(k)])[:3]
        out = outs[0] if outs else None
        if outs:
            found["MIX OUT"] = out
        change = {k: tot[k:k + 8].mean() - tot[k - 8:k].mean() for k in ks
                  if k >= start + 8 and k + 8 <= n and k != out}
        for name, sign in (("DROP", 1), ("BREAKDOWN", -1)):
            best = max(change, key=lambda k: sign * change[k], default=None)
            if best is not None and sign * change[best] > 0.5:
                found[name] = best
    at = lambda k: int(round(max(fe["bars"][k], 0) * 1000))
    cues = [(name, at(k)) for name, k in sorted(found.items(), key=lambda c: c[1])]
    return {"v": VERSION, "bpm": round(float(grid[-1][1]), 2), "bar_ms": 240000 / float(grid[-1][1]), "cues": cues,
            "outs": [at(k) for k in outs]}


def write_cues_to_copy(src, dst, cues):
    """Copy `src` to `dst` and add the cues to the copy. Never touches `src`."""
    import shutil
    from .serato_write import add_cues
    dst = Path(dst)
    dst.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src, dst)
    add_cues(dst, cues)
    return dst
