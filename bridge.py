"""JSON bridge between the desktop app and the Python code.

  bridge.py library          all tracks, crates and saved cue suggestions
  bridge.py detail PATH      next-track suggestions and existing hot cues for one track
  bridge.py analyze PATH     cue suggestions for one track (saved in results/app_cues.json)
  bridge.py now              what Serato is playing
  bridge.py live             next-track suggestions for what Serato is playing
  bridge.py write PATH CUES  add cues, a JSON list of [name, ms], to the song (backed up first)
  bridge.py undo PATH        take those cues out again
  bridge.py copy PATH        write the suggested cues into a COPY in test_copies/ (never the real file)

Only `write` and `undo` change a song. Nothing here writes to Serato's own library.
"""
import json
import os
import shutil
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

APP_CUES = HERE / "results/app_cues.json"       # keyed by full path
SF_DATALESS = 0x40000000  # macOS flag: contents are in iCloud, not on this disk


def status(path):
    try:
        return "cloud" if getattr(os.stat(path), "st_flags", 0) & SF_DATALESS else "ok"
    except OSError:
        return "missing"


def seconds(text):
    """'04:40.42' -> 280.42; None if absent or malformed."""
    try:
        total = 0.0
        for part in text.split(":"):
            total = total * 60 + float(part)
        return total or None
    except ValueError:
        return None


def read_json(path):
    return json.loads(path.read_text()) if path.exists() else {}


def load_tracks():
    from dj_app import recommend
    return recommend.load_tracks()


def load_crates():
    from serato_tools.crate import Crate
    from dj_app.recommend import DEFAULT_DB
    out = {}
    folder = Path(DEFAULT_DB).parent / "Subcrates"
    with tempfile.TemporaryDirectory() as d:
        for f in sorted(folder.glob("*.crate")):
            crate = Crate(shutil.copy(f, d))
            paths = [str(p) for p in crate.get_track_relpaths()]
            out[f.stem.replace("%%", " / ")] = ["/" + p.lstrip("/") for p in paths]
    return out


def library():
    from dj_app.cues import VERSION
    tracks, saved = load_tracks(), read_json(APP_CUES)
    rows = []
    for t in tracks:
        cues = saved.get(t["path"])
        if cues and cues.get("v") != VERSION:  # from the old detector
            cues = None
        rows.append({
            "path": t["path"], "title": t["title"], "artist": t["artist"], "genre": t["genre"], "bpm": t["bpm"],
            "key": "%d%s" % t["camelot"] if t["camelot"] else None, "seconds": seconds(t["length"]),
            "status": status(t["local"]), "analysis": cues})
    return {"tracks": rows, "crates": load_crates()}


def pick(tracks, path):
    for t in tracks:
        if t["path"] == path:
            return t
    raise ValueError("That track is not in your Serato library.")


def matches(seed, tracks, skip=()):
    from dj_app.recommend import recommend
    playable = [t for t in tracks if t["path"] not in skip and status(t["local"]) != "missing"]
    return [{"path": t["path"], "score": total, "key_score": k, "bpm_score": b}
            for total, k, b, t in recommend(seed, playable, 25)]


def detail(path):
    from dj_app.serato_write import can_undo, read_cues
    tracks = load_tracks()
    track = pick(tracks, path)
    existing, error = [], None
    if status(track["local"]) == "ok":
        try:
            existing = read_cues(track["local"])
        except Exception as e:  # damaged tag: still show matches, but don't offer to write
            error = f"Couldn’t read this song’s tags: {e}"
    return {"matches": matches(track, tracks), "existing": existing, "tag_error": error, "can_undo": can_undo(path)}


def analyze_track(path):
    track = pick(load_tracks(), path)
    state = status(track["local"])
    if state == "cloud":
        raise ValueError("This track is only in iCloud. Download it in Finder first.")
    if state == "missing":
        raise ValueError("The file is not where Serato expects it.")
    from dj_app.cues import analyze  # slow import, so only here
    result = analyze(track["local"])
    saved = read_json(APP_CUES)
    saved[path] = result
    tmp = APP_CUES.with_suffix(".tmp")
    tmp.write_text(json.dumps(saved, indent=1))
    tmp.replace(APP_CUES)
    return result


def write_cues(path, cues):
    from dj_app.serato_write import write
    track = pick(load_tracks(), path)
    if status(track["local"]) != "ok":
        raise ValueError("The song isn’t on this Mac, so cues can’t be added.")
    return write(track["local"], json.loads(cues))


def undo_cues(path):
    from dj_app.serato_write import undo
    undo(pick(load_tracks(), path)["local"])


def now():
    from dj_app.now_playing import now_playing
    return now_playing()


def live():
    """Suggestions for the track started last, leaving out everything played this session or on a deck."""
    from dj_app.camelot import parse_key
    state = now()
    current = next((d for d in state["decks"] if d["played"]), None)
    if current is None:
        return {"id": None, "matches": []}
    tracks = load_tracks()
    seed = next((t for t in tracks if t["path"] == current["path"]), None) or {
        "path": current["path"], "name": Path(current["path"]).name, "bpm": current["bpm"], "genre": "",
        "camelot": parse_key(current["key"])}
    skip = {*state["played"], *(d["path"] for d in state["decks"])}
    return {"id": current["id"], "matches": matches(seed, tracks, skip)}


def copy_cues(path):
    from dj_app.cues import write_cues_to_copy
    track = pick(load_tracks(), path)
    result = analyze_track(path)
    dest_dir = HERE / "test_copies"
    dest_dir.mkdir(exist_ok=True)
    dst = write_cues_to_copy(track["local"], dest_dir / track["name"], result["cues"])
    return {"copy": str(dst), "cues": result["cues"]}


def main():
    cmd, args = sys.argv[1], sys.argv[2:]
    try:
        out = {"library": library, "detail": detail, "analyze": analyze_track, "now": now, "live": live,
               "write": write_cues, "undo": undo_cues, "copy": copy_cues}[cmd](*args)
    except Exception as e:
        sys.exit(str(e) or type(e).__name__)
    json.dump(out, sys.stdout)


if __name__ == "__main__":
    main()
