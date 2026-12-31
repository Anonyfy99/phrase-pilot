"""Check the suggestions against real sets: how often is the song you played next in the top 10 or 25?

Weights are compared on your earlier sessions; the chosen ones are then scored once on later sessions.
Read-only.  Usage: .venv/bin/python evaluate_suggestions.py
"""
import os
import sqlite3
from pathlib import Path

import bridge
from dj_app import recommend as rec

DB = Path.home() / "Library/Application Support/Serato/Library/master.sqlite"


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


def score(cases, tracks, crates_for):
    ranks = []
    for _, start, seed, nxt, played in cases:
        found = rec.recommend(seed, tracks, crates_for(start), played=played - {nxt["base"]}, top=25)
        ranks.append(next((i for i, m in enumerate(found) if m["track"]["base"] == nxt["base"]), 99))
    return [round(100 * sum(r < n for r in ranks) / len(ranks), 1) for n in (10, 25)]


if __name__ == "__main__":
    tracks, crates = bridge.load_tracks(), bridge.load_crates()
    cases = transitions({t["path"]: t for t in tracks})
    sessions = sorted({c[0] for c in cases})
    cut = next(s for s in sessions if sum(c[0] <= s for c in cases) >= 0.65 * len(cases))
    early, late = [c for c in cases if c[0] <= cut], [c for c in cases if c[0] > cut]
    print(len(early), "earlier transitions,", len(late), "later")
    everything = lambda start: crates
    chosen = rec.CRATE_WEIGHT, rec.KEY_WEIGHT
    for w in ((0, 0.15), (0.5, 0.15), (1, 0.15), (1.5, 0), (1.5, 0.15), (1.5, 0.4), (2.5, 0.15), (4, 0.15)):
        rec.CRATE_WEIGHT, rec.KEY_WEIGHT = w
        print("earlier, crate/key weight", w, score(early[::3], tracks, everything))
    rec.CRATE_WEIGHT, rec.KEY_WEIGHT = chosen
    print("LATER, in the app's setting", chosen, "top 10 / top 25 %:", score(late, tracks, everything))
    born = {f.stem.replace("%%", " / "): os.stat(f).st_birthtime for f in (Path.home() / "Music/_Serato_/Subcrates").glob("*.crate")}
    old = lambda start: {n: p for n, p in crates.items() if born.get(n, 0) < start - 86400}
    print("LATER, only crates made over a day before each set:", score(late, tracks, old))
