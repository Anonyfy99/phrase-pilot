"""Suggest the next track from your own Serato library, by key (Camelot) and BPM.

Reads a COPY of Serato's database, so the live library is never touched.
"""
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


def load_tracks(db_path=DEFAULT_DB):
    with tempfile.TemporaryDirectory() as d:
        tmp = Path(d) / "database V2"
        shutil.copy(db_path, tmp)
        db = DatabaseV2(tmp)
    F = db.Fields
    rows = []
    for t in db.get_tracks():
        path = str(t.abspath)
        if not path.lower().endswith(".mp3"):
            continue
        bpm_s = t.get_value(F.BPM, str) if F.BPM in t.fields else None
        try:
            bpm = float(bpm_s) if bpm_s else 0.0
        except ValueError:
            bpm = 0.0
        key = t.get_value(F.KEY, str) if F.KEY in t.fields else None
        genre, title, artist, length = (
            t.get_value(f, str) if f in t.fields else None for f in (F.GENRE, F.TITLE, F.ARTIST, F.LENGTH))
        rows.append({"path": path, "local": local_path(path), "name": Path(path).name, "bpm": bpm, "key": key,
                     "camelot": parse_key(key), "genre": genre or "",
                     "title": title or Path(path).stem, "artist": artist or "", "length": length or ""})
    return rows


def bpm_score(a, b):
    """1.0 for same tempo, falling to 0 at 6% apart; half/double time counts as the same."""
    if a <= 0 or b <= 0:
        return 0.0
    best = 0.0
    for mult in (1.0, 2.0, 0.5):
        r = b / (a * mult)
        diff = abs(r - 1.0)
        best = max(best, max(0.0, 1.0 - diff / 0.06))
    return best


def recommend(seed, tracks, top=10):
    """Rank tracks that would mix well after `seed` (a dict from load_tracks)."""
    scored = []
    for t in tracks:
        if t["path"] == seed["path"] or t["name"] == seed["name"]:
            continue
        k = key_score(seed["camelot"], t["camelot"])
        b = bpm_score(seed["bpm"], t["bpm"])
        if k == 0 or b == 0:
            continue
        genre_bonus = 0.05 if seed["genre"] and seed["genre"] == t["genre"] else 0.0
        total = 0.6 * k + 0.4 * b + genre_bonus
        scored.append((round(total, 3), k, round(b, 2), t))
    scored.sort(key=lambda x: x[0], reverse=True)
    seen, out = set(), []
    for row in scored:  # the library holds several copies of some files
        if row[3]["name"] not in seen:
            seen.add(row[3]["name"])
            out.append(row)
    return out[:top]


def find_seed(tracks, text):
    matches = [t for t in tracks if text.lower() in t["name"].lower()]
    return matches
