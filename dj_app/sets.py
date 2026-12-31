"""Sets you are planning, one file each in sets/. Deleted sets move to sets/deleted/."""
import json
import os
import re
import time
from pathlib import Path

FOLDER = Path(os.environ.get("PHRASE_PILOT_TEST_SETS")  # for testing on copies
              or Path(__file__).resolve().parent.parent / "sets")


def _file(set_id):
    if not re.fullmatch(r"[a-z0-9-]{8,40}", str(set_id)):
        raise ValueError("That set has a bad id.")
    return FOLDER / f"{set_id}.json"


def load():
    """Every saved set, oldest first. Unreadable files are listed by name rather than hidden."""
    good, bad = [], []
    for f in sorted(FOLDER.glob("*.json")):
        try:
            s = json.loads(f.read_text())
            good.append(_clean(s))
        except (ValueError, KeyError, TypeError, OSError):
            bad.append(f.name)
    return {"sets": sorted(good, key=lambda s: s["created"]), "unreadable": bad}


def _clean(s):
    _file(s["id"])
    return {"id": s["id"], "name": str(s["name"])[:80], "created": int(s["created"]), "seconds": int(s["seconds"]),
            "items": [{k: str(i.get(k, "")) for k in ("path", "title", "artist", "note")} for i in s["items"]]}


def save(s):
    s = _clean(s)
    FOLDER.mkdir(exist_ok=True)
    tmp = FOLDER / f"{s['id']}-{os.getpid()}.tmp"
    with tmp.open("w") as f:
        json.dump(s, f, indent=1, ensure_ascii=False)
        f.flush()
        os.fsync(f.fileno())
    tmp.replace(_file(s["id"]))


def delete(set_id):
    f = _file(set_id)
    if f.exists():
        (FOLDER / "deleted").mkdir(exist_ok=True)
        f.replace(FOLDER / "deleted" / f"{time.strftime('%Y%m%d-%H%M%S')}-{f.name}")
