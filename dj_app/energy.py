"""An estimate of how energetic each song sounds, from 1 (calmest tenth of the library) to 10.

It hears how dense a recording is, not how a crowd reacts, so sparse floor-fillers come out too low. A simple mix of
loudness, rhythmic activity and bass activity from four 12-second samples. Results are cached in results/scan.json, so
only new or changed files are read again.
"""
import json
import os
from concurrent.futures import ProcessPoolExecutor
from itertools import pairwise

from .places import DATA

CACHE = DATA / "results/scan.json"


def _measure(path):
    """[loudness dB, rhythm, bass rhythm]"""
    import numpy as np
    import soundfile as sf
    from scipy.signal import stft
    edges, rows = np.geomspace(40, 14000, 21), []
    with sf.SoundFile(path) as f:
        for at in (0.2, 0.35, 0.5, 0.65):
            f.seek(int(len(f) * at))
            y = f.read(12 * f.samplerate, dtype="float32", always_2d=True).mean(1)
            freq, _, z = stft(y, f.samplerate, nperseg=2048, noverlap=1024, boundary=None, padded=False)
            power = np.abs(z) ** 2
            bands = np.log10(np.array([power[(freq >= a) & (freq < b)].sum(0)
                                       for a, b in pairwise(edges)]) + 1e-8)
            rise = np.maximum(np.diff(bands, axis=1), 0)
            rows.append([20 * np.log10(np.sqrt((y ** 2).mean()) + 1e-6), rise.mean(), rise[:5].mean()])
    out = np.mean(rows, 0)
    return [round(float(v), 4) for v in out] if np.isfinite(out).all() else None


def length(path):
    """Seconds, for songs Serato has no length for; 0 if unreadable."""
    from mutagen import File
    try:
        return round(File(path).info.length, 1)
    except Exception:
        return 0


def _scan_one(path):
    from .serato_write import read_cues
    stat = os.stat(path)
    entry = {"at": [stat.st_mtime_ns, stat.st_size], "sound": None, "cues": 0, "seconds": length(path)}
    try:
        entry["cues"] = len(read_cues(path))
    except Exception:
        pass  # unreadable tags: treat as no cues
    try:
        entry["sound"] = _measure(path)
    except Exception:
        pass  # damaged audio: no energy
    return path, entry


def load():
    try:
        found = json.loads(CACHE.read_text())
    except (FileNotFoundError, ValueError):
        return {}
    return {p: e for p, e in found.items() if isinstance(e, dict) and "at" in e} if isinstance(found, dict) else {}


def scan(paths):
    """Measure songs that are new or changed. `paths` must be on this disk. Returns how many were read."""
    done = load()

    def fresh(p):
        s = os.stat(p)
        return p in done and done[p]["at"] == [s.st_mtime_ns, s.st_size]

    todo = [p for p in paths if not fresh(p)]
    changed = set(todo)
    lengths = [p for p in paths if p not in changed and "seconds" not in done[p]]
    for p in lengths:  # measured before lengths were kept; reading one takes under a millisecond
        done[p]["seconds"] = length(p)
    if todo:
        os.environ["OMP_NUM_THREADS"] = "1"
        with ProcessPoolExecutor(min(6, max(1, (os.cpu_count() or 2) - 2))) as pool:
            done.update(pool.map(_scan_one, todo, chunksize=4))
    if todo or lengths:
        tmp = CACHE.with_name(f"scan-{os.getpid()}.tmp")
        CACHE.parent.mkdir(parents=True, exist_ok=True)
        tmp.write_text(json.dumps(done))
        tmp.replace(CACHE)
    return len(todo) + len(lengths)


def levels(done):
    """{path: 1..10} for every measured song. Serato's own samples and demos have none, and don't shift the rest."""
    have = [(p, e["sound"]) for p, e in done.items() if e.get("sound") and "/_Serato_/Imported/" not in p]
    if len(have) < 10:
        return {}
    import statistics
    cols = list(zip(*(s for _, s in have), strict=False))
    mean, dev = [statistics.fmean(c) for c in cols], [statistics.pstdev(c) or 1 for c in cols]
    order = sorted(have, key=lambda h: sum((v - m) / d for v, m, d in zip(h[1], mean, dev, strict=False)))
    return {p: 1 + i * 10 // len(order) for i, (p, _) in enumerate(order)}
