"""What you have told Phrase Pilot about songs by ear: their energy, and whether they are clean.

Kept in sets/mine/songs.json, next to your sets, because it can't be made again. Song files are never changed.
"""
import json
import os
import time

from . import sets
from .lock import locked


def _file():
    return sets.FOLDER / "mine" / "songs.json"


def load():
    """{path: {"energy": 1..10, "label": "clean" or "dirty"}}. A damaged file is set aside, never overwritten."""
    f = _file()
    try:
        found = json.loads(f.read_text())
        if not isinstance(found, dict):
            raise ValueError
    except FileNotFoundError:
        return {}
    except ValueError:
        f.replace(f.with_name(f"songs-damaged-{time.strftime('%Y%m%d-%H%M%S')}.json"))
        return {}
    return {p: m for p, m in found.items() if isinstance(m, dict)}


def save(paths, **change):
    """Set or, with None, remove "energy" or "label" for these songs."""
    energy, label = change.get("energy"), change.get("label")
    if not change.keys() <= {"energy", "label"} or label not in (None, "clean", "dirty") \
            or not (energy is None or (type(energy) is int and 1 <= energy <= 10)):
        raise ValueError("That isn’t something that can be saved about a song.")
    f = _file()
    f.parent.mkdir(parents=True, exist_ok=True)
    with locked(f.parent):
        all_marks = load()
        for path in paths:
            mine = {k: v for k, v in {**all_marks.pop(path, {}), **change}.items() if v is not None}
            if mine:
                all_marks[path] = mine
        tmp = f.with_suffix(".tmp")
        with tmp.open("w") as out:
            json.dump(all_marks, out, indent=1, ensure_ascii=False)
            out.flush()
            os.fsync(out.fileno())
        tmp.replace(f)
