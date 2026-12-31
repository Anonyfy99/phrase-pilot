"""Check the suggestions against real sets: how often is the song you played next in the top 10 or 25?

Weights are compared on your earlier sessions; the chosen ones are then scored once on later sessions.
Read-only.  Usage: .venv/bin/python tools/evaluate_suggestions.py
"""
import os
import sqlite3
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import bridge
from dj_app import recommend as rec
from dj_app.now_playing import history
from dj_app.places import HISTORY as DB, SERATO


def transitions(by_path):
    """[(session, start, seed track, next track, bases already played)]"""
    con = sqlite3.connect(f"file:{DB}?mode=ro", uri=True)
    rows = con.execute("SELECT session_id, portable_id, start_time FROM history_entry WHERE played = 1 "
                       "ORDER BY session_id, start_time, id").fetchall()
    con.close()
    out, session, before, played = [], None, None, set()
    for sid, pid, start in rows:
        if sid != session:
            session, before, played = sid, None, set()
        t = by_path.get("/" + pid.lstrip("/"))
        if t and before and before[0]["base"] != t["base"] and t["base"] not in played and 20 < start - before[1] < 600:
            out.append((sid, start, before[0], t, frozenset(played)))
        before = (t, start) if t else None
        if t:
            played.add(t["base"])
    return out


def score(cases, tracks, crates_for, plays):
    ranks = []
    for session, start, seed, nxt, played in cases:
        before = {b: n for b, s in plays.items() if (n := sum(x < session for x in s))}  # nothing from that set or later
        found = rec.recommend(seed, tracks, crates_for(start), played=played - {nxt["base"]}, top=25, plays=before)
        ranks.append(next((i for i, m in enumerate(found) if m["track"]["base"] == nxt["base"]), 99))
    return [round(100 * sum(r < n for r in ranks) / len(ranks), 1) for n in (10, 25)]


if __name__ == "__main__":
    tracks, crates = bridge.load_tracks(), bridge.load_crates()
    by_path, plays = {t["path"]: t for t in tracks}, {}
    for path, sessions in history()[0].items():
        if path in by_path:
            plays.setdefault(by_path[path]["base"], set()).update(sessions)
    cases = transitions(by_path)
    sessions = sorted({c[0] for c in cases})
    cut = next(s for s in sessions if sum(c[0] <= s for c in cases) >= 0.65 * len(cases))
    early, late = [c for c in cases if c[0] <= cut], [c for c in cases if c[0] > cut]
    print(len(early), "earlier transitions,", len(late), "later")
    everything = lambda start: crates
    chosen = rec.CRATE_WEIGHT, rec.KEY_WEIGHT
    for w in ((0, 0.15), (0.5, 0.15), (1, 0.15), (1.5, 0), (1.5, 0.15), (1.5, 0.4), (2.5, 0.15), (4, 0.15)):
        rec.CRATE_WEIGHT, rec.KEY_WEIGHT = w
        print("earlier, crate/key weight", w, score(early[::3], tracks, everything, plays))
    rec.CRATE_WEIGHT, rec.KEY_WEIGHT = chosen
    for w in (0, 0.2, 0.4, 0.8):
        rec.PLAY_WEIGHT = w
        print("earlier, play weight", w, score(early[::3], tracks, everything, plays), "later", score(late, tracks, everything, plays))
    rec.PLAY_WEIGHT = 0.4
    print("LATER, in the app's setting", chosen, "top 10 / top 25 %:", score(late, tracks, everything, plays))
    born = {f.stem.replace("%%", " / "): os.stat(f).st_birthtime for f in (SERATO / "Subcrates").glob("*.crate")}
    old = lambda start: {n: p for n, p in crates.items() if born.get(n, 0) < start - 86400}
    print("LATER, only crates made over a day before each set:", score(late, tracks, old, plays))
