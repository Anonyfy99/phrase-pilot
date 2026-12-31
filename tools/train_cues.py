"""Train dj_app/cue_model.json from tracks in the library whose hot cues are labelled, and report accuracy.

Labels used: "S"/"start" = where the song proper begins, "END 8"/"E 8" = 8 bars before a section ends.
Accuracy is measured on songs the model did not see (5 folds, versions of a song kept together). Read-only.
Needs scikit-learn. Features are cached in results/cue_features.pkl.
"""
import json
import pickle
import re
import sys
import zlib
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from dj_app.cues import MODEL, candidates, features, read_grid, score
from dj_app.places import DATA

LABELS = {"START": {"S", "START"}, "MIX OUT": {"END 8", "E 8"}}
CACHE = DATA / "results/cue_features.pkl"


def example(track):
    """(title, rows, {label: hit per row}) for a labelled track, else None."""
    from serato_tools.track_cues_v2 import TrackCuesV2
    path = track["local"]
    try:
        cues = [(e.name.strip().upper(), e.position / 1000) for e in TrackCuesV2(path).entries or []
                if isinstance(e, TrackCuesV2.CueEntry)]
        wanted = {k: [s for n, s in cues if n in names] for k, names in LABELS.items()}
        grid = read_grid(path) if any(wanted.values()) else None
        if grid is None:
            return None
        fe = features(path, grid)
    except Exception:
        return None
    rows, ks = candidates(fe)
    bar = np.median(np.diff(fe["bars"]))
    return track["title"], rows, {k: np.array([any(abs(fe["bars"][i] - s) < bar * 0.3 for s in at) for i in ks])
                                  for k, at in wanted.items()}


def fit(job):
    from sklearn.ensemble import HistGradientBoostingClassifier
    rows, hits = job
    trees = []
    for seed in range(3):
        m = HistGradientBoostingClassifier(max_iter=150, learning_rate=0.05, max_leaf_nodes=8, min_samples_leaf=30,
                                           l2_regularization=5, max_features=0.3, random_state=seed,
                                           early_stopping=False).fit(rows, hits)
        for (p,) in m._predictors:
            trees.append([[-1 if n["is_leaf"] else int(n["feature_idx"]), float(n["num_threshold"]), int(n["left"]),
                           int(n["right"]), float(n["value"])] for n in p.nodes])
    return trees


def fold(title):
    base = re.sub(r"[^a-z]", "", re.split(r"[(\[]|ft|feat", title.lower())[0])[:10]
    return zlib.crc32(base.encode()) % 5


def main():
    from bridge import load_tracks
    with ProcessPoolExecutor(6) as ex:
        if CACHE.exists():
            data = pickle.loads(CACHE.read_bytes())  # noqa: S301  (written by this script, below)
        else:
            tracks = [t for t in load_tracks() if t["status"] == "ok"]
            data = [d for d in ex.map(example, tracks, chunksize=8) if d]
            CACHE.write_bytes(pickle.dumps(data))
        model = {}
        for name in LABELS:
            use = [(fold(t), r, h[name]) for t, r, h in data if h[name].any()]

            def job(skip, use=use):
                part = [u for u in use if u[0] != skip]
                return np.vstack([u[1] for u in part]), np.concatenate([u[2] for u in part])

            *tested, model[name] = ex.map(fit, [job(f) for f in (*range(5), None)])
            right = [h[np.argmax(score(tested[f], r))] for f, r, h in use]
            print(f"{name}: {np.mean(right):.0%} exactly right on {len(use)} unseen tracks")
    MODEL.write_text(json.dumps(model, separators=(",", ":")))
    print("saved", MODEL, f"{MODEL.stat().st_size / 1024:.0f} KB")


if __name__ == "__main__":
    main()
