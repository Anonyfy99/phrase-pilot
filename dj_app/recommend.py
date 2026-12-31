"""Suggest the next track from your own Serato library, by tempo and the crates songs share.

Reads a COPY of Serato's database, so the live library is never touched.
"""
import math
import os
import shutil
import tempfile
from pathlib import Path

from serato_tools.database_v2 import DatabaseV2

from .camelot import key_score, parse_key

MAC_HOME = "/Users/me/"
MOUNT_ROOT = Path.home() / "mnt"  # only exists in the Linux sandbox, not on the Mac
IN_SANDBOX = MOUNT_ROOT.is_dir()
DEFAULT_DB = Path(os.environ.get("PHRASE_PILOT_TEST_DB")  # for testing on copies
                  or (MOUNT_ROOT if IN_SANDBOX else Path.home()) / "Music/_Serato_/database V2")


def local_path(mac_path):
    """Map a path stored in Serato's database (a Mac path) to where it can be read (unchanged on the Mac)."""
    if not IN_SANDBOX:
        return mac_path
    if mac_path.startswith(MAC_HOME):
        rest = mac_path[len(MAC_HOME):]
        for folder in ("Music", "Desktop"):
            if rest.startswith(folder + "/"):
                return str(MOUNT_ROOT / folder / rest[len(folder) + 1:])
    return mac_path


KINDS = (".mp3", ".m4a", ".mp4", ".aac", ".aif", ".aiff", ".wav", ".flac", ".ogg")  # cues work in MP3 only


def load_tracks(db_path=DEFAULT_DB):
    with tempfile.TemporaryDirectory() as d:
        tmp = Path(d) / "database V2"
        try:
            shutil.copy(db_path, tmp)
        except FileNotFoundError:
            raise ValueError("There’s no Serato library in your Music folder yet. Open Serato DJ, add some music, "
                             "quit Serato, then try again.") from None
        except PermissionError:
            raise ValueError("macOS isn’t letting Phrase Pilot open your Music folder. Allow it in System Settings, "
                             "under Privacy & Security, Files and Folders, then try again.") from None
        try:
            db = DatabaseV2(tmp)
        except Exception:
            raise ValueError("Serato’s library file is incomplete or damaged. Open Serato DJ, let it finish loading, "
                             "quit it, then try again. Phrase Pilot hasn’t changed anything.") from None
    F = db.Fields
    rows = []
    for t in db.get_tracks():
        path = str(t.abspath)
        if not path.lower().endswith(KINDS):
            continue
        bpm_s = t.get_value(F.BPM, str) if F.BPM in t.fields else None
        try:
            bpm = float(bpm_s) if bpm_s else 0.0
        except ValueError:
            bpm = 0.0
        key = t.get_value(F.KEY, str) if F.KEY in t.fields else None
        genre, title, artist, length, year, album = (t.get_value(f, str) if f in t.fields else None
                                                     for f in (F.GENRE, F.TITLE, F.ARTIST, F.LENGTH, F.YEAR, F.ALBUM))
        added = t.get_value(F.DATE_ADDED_U) if F.DATE_ADDED_U in t.fields else None
        rows.append({"path": path, "local": local_path(path), "name": Path(path).name, "bpm": bpm, "key": key,
                     "camelot": parse_key(key), "genre": genre or "",
                     "title": title or Path(path).stem, "artist": artist or "", "length": length or "",
                     "year": year or "", "album": album or "", "added": added or None})
    return rows


MODES = {"any": None, "hold": (-1, 1), "lift": (1, 9), "cool": (-9, -1)}  # allowed energy change
CRATE_WEIGHT, KEY_WEIGHT = 1.5, 0.15  # tempo counts 1; see evaluate_suggestions.py
PLAY_WEIGHT = 0.4  # for a song played in 8 or more sessions, less for fewer


def tempo_gap(a, b):
    """(relative difference, multiplier) with half and double time counted as the same tempo."""
    if a <= 0 or b <= 0:
        return None, 1
    return min((round(abs(b * m / a - 1), 6), m) for m in (1, 2, 0.5))


def tempo_score(gap):
    """1 at the same tempo, 0 at 8% apart, then slowly down to -1: a big jump needs a strong crate match."""
    if gap is None:
        return -0.5
    return 1 - gap / 0.08 if gap <= 0.08 else -min(1.0, (gap - 0.08) / 0.2)


def places(tracks, crates):
    """{song base: crates and folders any copy of it is in}, and how many songs each place holds."""
    inside = {}
    for name, paths in crates.items():
        for p in paths:
            inside.setdefault(p, []).append(("crate", name))
    where, size = {}, {}
    for t in tracks:
        folder = Path(t["path"]).parent
        where.setdefault(t["base"], set()).update([("folder", str(folder)), *inside.get(t["path"], ())])
    for spots in where.values():
        for s in spots:
            size[s] = size.get(s, 0) + 1
    return where, size


def recommend(seed, tracks, crates, energy=None, mode="any", played=(), top=25, plays=None):
    """Rank what could follow `seed`: tempo first, then shared crates and folders, with key and how often you play a song as small
    bonuses. `plays` is {song base: sessions}.

    Songs in `played` (bases) are left out. `tracks` need group_copies(); the first copy of each song is used.
    Returns [{"track", "score", "difficulty", "reasons", "crates"}], all of them when `top` is None.
    """
    energy, allowed = energy or {}, MODES[mode]
    where, size = places(tracks, crates)
    home, level = where.get(seed["base"], set()), energy.get(seed["path"])
    plays = plays or {}
    skip, best = {seed["base"], *played}, {}
    for t in tracks:
        if t["base"] in skip:
            continue
        change = energy[t["path"]] - level if level and t["path"] in energy else None
        if allowed and (change is None or not allowed[0] <= change <= allowed[1]):
            continue
        gap, mult = tempo_gap(seed["bpm"], t["bpm"])
        # sharing a small crate says more than sharing a huge one
        shared = sorted(home & where[t["base"]], key=lambda s: (size[s], s))
        together = min(1.0, (10 * sum(1 / (size[s] + 5) for s in shared)) ** 0.5)
        key = key_score(seed["camelot"], t["camelot"])
        score = tempo_score(gap) + CRATE_WEIGHT * together + KEY_WEIGHT * key \
            + PLAY_WEIGHT * min(1.0, math.log1p(plays.get(t["base"], 0)) / math.log1p(8))
        if t["base"] not in best or score > best[t["base"]][0]:
            best[t["base"]] = (score, t, gap, mult, shared, key, change)
    out = []
    for score, t, gap, mult, shared, key, change in sorted(best.values(), key=lambda b: -b[0])[:top]:
        reasons = []
        crate = next((n for kind, n in shared if kind == "crate"), None)
        if crate:
            reasons.append(f"Same crate: {crate}")
        elif shared:
            reasons.append("Same folder")
        if gap is not None and mult != 1:
            reasons.append("Half time" if mult == 2 else "Double time")
        if seed["camelot"] and t["camelot"]:
            reasons.append("Same key" if key == 1 else "Key fits" if key >= 0.85 else "Key is a stretch" if key
                           else "Key clash")
        if change is not None:
            reasons.append("Same energy" if change == 0 else f"Energy {level} to {level + change}")
        out.append({"track": t, "score": round(score, 3), "reasons": reasons,
                    "crates": [n for kind, n in shared if kind == "crate"],
                    "difficulty": "Tempo unknown" if gap is None else "Hard switch" if gap > 0.06
                    else "Easy blend" if gap <= 0.03 and key >= 0.85 else "Quick cut"})
    return out


def find_seed(tracks, text):
    matches = [t for t in tracks if text.lower() in t["name"].lower()]
    return matches
