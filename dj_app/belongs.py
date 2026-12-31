"""Which songs look like they belong in one of your crates, judged by what is already in it.

Compares artist, genre tag, tempo, decade, folder and the other crates a song is in with the crate's own songs:
something common in the crate but rare in the library counts for a song, the opposite against it. Changes nothing.
"""
import math
import re
from pathlib import Path


def _traits(t, inside, skip):
    """[(kind, value)] of one song. Kinds listed once are always compared; artists and crates only when shared."""
    bpm = t["bpm"]
    while bpm >= 140:  # half and double time count as the same tempo
        bpm /= 2
    while 0 < bpm < 70:
        bpm *= 2
    year = t["year"][:4]
    out = [("tempo", round(math.log(bpm / 70, 2) * 10) if bpm > 0 else None),
           ("genre", None if re.search(r"[.@]|^other$", t["genre"].strip().lower()) else t["genre"].strip().lower() or None),
           ("decade", year[:3] if year.isdigit() and year != "1970" else None),
           ("folder", str(Path(t["path"]).parent))]
    out += [("artist", a) for a in {re.sub(r"\W", "", a) for a in re.split(r"/|,|;|&| x | feat\.? | ft\.? ", t["artist"].lower())} if a]
    return out + [("crate", c) for c in inside.get(t["path"], ()) if c not in skip]


def suggest(name, tracks, crates, top=30):
    """[(score, track)] best first: one version of each song that isn't in the crate or the crates inside it."""
    family = {c for c in crates if c == name or c.startswith(name + " / ") or name.startswith(c + " / ")}
    inside = {}
    for c, paths in crates.items():
        for p in paths:
            inside.setdefault(p, []).append(c)
    members = {p for c in crates if c == name or c.startswith(name + " / ") for p in crates[c]}
    have = {t["base"] for t in tracks if t["path"] in members}
    traits = {}  # song base: everything known from any of its copies
    first = {}
    for t in tracks:
        first.setdefault(t["base"], t)
        traits.setdefault(t["base"], set()).update(x for x in _traits(t, inside, family) if x[1] is not None)
    if len(have) < 5:
        return []
    count, within = {}, {}
    for b, found in traits.items():
        for x in found:
            count[x] = count.get(x, 0) + 1
            if b in have:
                within[x] = within.get(x, 0) + 1

    def weight(x):
        usual = count[x] / len(traits)
        return math.log((within.get(x, 0) + 3 * usual) / (len(have) + 3) / usual)
    value = {x: max(weight(x), 0) if x[0] in ("artist", "crate", "folder") else weight(x) for x in count}
    ranked = sorted(((sum(value[x] for x in traits[b]), t) for b, t in first.items() if b not in have and t["status"] != "missing"),
                    key=lambda r: -r[0])
    return [r for r in ranked[:top] if r[0] > 1]
