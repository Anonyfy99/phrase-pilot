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
    sections = []
    for x in s.get("sections") or []:
        if str(x["id"]) not in ("", *(y["id"] for y in sections)):
            sections.append({"id": str(x["id"])[:40], "name": str(x["name"])[:60]})
    ids = [x["id"] for x in sections]
    items = []
    for i in s["items"]:
        item = {k: str(i.get(k, "")) for k in ("path", "title", "artist", "note")}
        if i.get("section") in ids:
            item["section"] = i["section"]
        if i.get("lock"):
            item["lock"] = True
        items.append(item)
    items.sort(key=lambda i: ids.index(i["section"]) if "section" in i else -1)  # keeps the order inside each section
    return {"id": s["id"], "name": str(s["name"])[:80], "created": int(s["created"]), "seconds": int(s["seconds"]),
            "items": items, **({"sections": sections} if sections else {}), **({"clean": True} if s.get("clean") else {})}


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
