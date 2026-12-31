"""JSON bridge between the desktop app and the Python code.

  bridge.py library          all tracks, crates and saved cue suggestions
  bridge.py detail PATH      every song ranked as the next track, and existing hot cues
  bridge.py media PATH       waveform, bar lines and artwork
  bridge.py sets             saved sets
  bridge.py save-set JSON    save one set
  bridge.py delete-set ID    move a set to sets/deleted
  bridge.py export-set ID    add a set to Serato as a new crate
  bridge.py draft-set        ask Claude for a set; reads {"prompt", "seconds", "items"} from stdin
  bridge.py ai               the connected AI service, and the ones there are to choose from
  bridge.py check-key        try the API key read from stdin; lists its models
  bridge.py save-key         check and save the API key read from stdin
  bridge.py remove-key       forget the key
  bridge.py scan             measure energy and count cues for new or changed songs
  bridge.py analyze PATH     cue suggestions for one track (saved in results/app_cues.json)
  bridge.py now              what Serato is playing
  bridge.py live             every song ranked for what Serato is playing
  bridge.py write PATH CUES  add cues, a JSON list of [name, ms], to the song (backed up first)
  bridge.py undo PATH        take those cues out again
  bridge.py copy PATH        write the suggested cues into a COPY in test_copies/ (never the real file)

Only `write` and `undo` change a song. Only `export-set` writes to Serato's library, and only a new crate file.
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
    """Every track, with the best copy of each song first: on this Mac, then with hot cues, then as listed."""
    from dj_app import energy, recommend
    from dj_app.songs import group_copies
    tracks, scanned = group_copies(recommend.load_tracks()), energy.load()
    for t in tracks:
        t["status"] = status(t["local"])
        t["cues"] = scanned.get(t["path"], {}).get("cues", 0)
    return sorted(tracks, key=lambda t: (("ok", "cloud", "missing").index(t["status"]), t["cues"] == 0))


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
    from dj_app import energy
    from dj_app.cues import VERSION
    tracks, saved, scanned = load_tracks(), read_json(APP_CUES), energy.load()
    level = energy.levels(scanned)
    rows = []
    for t in tracks:
        cues = saved.get(t["path"])
        if cues and cues.get("v") != VERSION:  # from the old detector
            cues = None
        # download sites write 1970 when they don't know the year
        rows.append({
            "path": t["path"], "title": t["title"], "artist": t["artist"], "genre": t["genre"], "bpm": t["bpm"],
            "key": "%d%s" % t["camelot"] if t["camelot"] else None, "seconds": seconds(t["length"]) or scanned.get(t["path"], {}).get("seconds") or None,
            "year": t["year"] if t["year"][:4].isdigit() and t["year"][:4] != "1970" else "", "album": t["album"], "added": t["added"],
            "status": t["status"], "analysis": cues, "song": t["song"], "base": t["base"], "energy": level.get(t["path"]),
            "cues": t["cues"], "file": t["name"]})
    return {"tracks": rows, "crates": load_crates()}


def pick(tracks, path):
    for t in tracks:
        if t["path"] == path:
            return t
    raise ValueError("That track is not in your Serato library.")


def scan():
    from dj_app import energy
    from dj_app.serato_write import serato_running
    if serato_running():  # reading many songs is heavy: never during a set
        return {"read": 0}
    return {"read": energy.scan([t["path"] for t in load_tracks() if t["status"] == "ok"])}


def matches(seed, tracks, played=()):
    """Every playable song, best match first, with the crates it shares with `seed`."""
    from dj_app import energy
    from dj_app.recommend import recommend
    playable = [t for t in tracks if t["status"] != "missing"]
    found = recommend(seed, playable, load_crates(), energy.levels(energy.load()), played=played, top=None)
    return [{"path": m["track"]["path"], "crates": m["crates"]} for m in found]


def detail(path):
    from dj_app.serato_write import added_pads, can_undo, read_cues
    tracks = load_tracks()
    track = pick(tracks, path)
    existing, error = [], None
    if track["status"] == "ok":
        try:
            existing = read_cues(track["local"])
        except Exception as e:  # damaged tag: still show matches, but don't offer to write
            error = f"Couldn’t read this song’s tags: {e}"
    return {"matches": matches(track, tracks), "existing": existing, "tag_error": error, "can_undo": can_undo(path),
            "added": added_pads(path)}


def media(path):
    """Waveform, bar lines and artwork."""
    if status(path) != "ok":
        raise ValueError("The song isn’t on this Mac.")
    from dj_app.wave import media as read
    return read(pick(load_tracks(), path)["local"])


def analyze_track(path):
    track = pick(load_tracks(), path)
    state = track["status"]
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
    if track["status"] != "ok":
        raise ValueError("The song isn’t on this Mac, so cues can’t be added.")
    return write(track["local"], json.loads(cues))


def undo_cues(path):
    from dj_app.serato_write import undo
    undo(pick(load_tracks(), path)["local"])


def now():
    from dj_app.now_playing import now_playing
    return now_playing()


def live():
    """The library ranked for the track started last, leaving out every version of what was played or is on a deck."""
    from dj_app.songs import song_id
    from dj_app.camelot import parse_key
    state = now()
    current = next((d for d in state["decks"] if d["played"]), None)
    if current is None:
        return {"id": None, "matches": []}
    tracks = load_tracks()
    by_path = {t["path"]: t for t in tracks}
    seed = by_path.get(current["path"]) or {
        "path": current["path"], "bpm": current["bpm"], "camelot": parse_key(current["key"]),
        "base": song_id(current["title"], current["artist"])[0]}
    played = {by_path[p]["base"] for p in (*state["played"], *(d["path"] for d in state["decks"])) if p in by_path}
    return {"id": current["id"], "matches": matches(seed, tracks, played)}


def sets():
    from dj_app.sets import load
    return load()


def save_set(text):
    from dj_app.sets import save
    save(json.loads(text))


def delete_set(set_id):
    from dj_app.sets import delete
    delete(set_id)


def export_set(set_id):
    from dj_app import recommend
    from dj_app.serato_crate import export
    chosen = next((s for s in sets()["sets"] if s["id"] == set_id), None)
    if chosen is None:
        raise ValueError("That set hasn’t been saved.")
    known = {t["path"] for t in recommend.load_tracks()}
    skipped = [i["title"] for i in chosen["items"] if i["path"] not in known]
    paths = [i["path"] for i in chosen["items"] if i["path"] in known]
    name = export(chosen["name"], paths, Path(recommend.DEFAULT_DB).parent / "Subcrates")
    return {"name": name, "count": len(paths), "skipped": skipped}


def draft_set():
    from dj_app import ai, plan
    ask, lib = json.load(sys.stdin), library()
    return plan.draft(ask["prompt"], int(ask["seconds"]), ask["items"], lib["tracks"], lib["crates"], ai.load())


def ai_state():
    from dj_app import ai
    return {"connected": ai.connected(), "providers": ai.providers()}


def check_key():
    from dj_app import ai
    return ai.check(**json.load(sys.stdin))


def save_key():
    from dj_app import ai
    return ai.save(**json.load(sys.stdin))


def remove_key():
    from dj_app import ai
    ai.remove()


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
        out = {"library": library, "scan": scan, "detail": detail, "media": media, "analyze": analyze_track, "now": now, "live": live,
               "write": write_cues, "undo": undo_cues, "sets": sets,
               "save-set": save_set, "delete-set": delete_set, "export-set": export_set,
               "draft-set": draft_set, "ai": ai_state, "check-key": check_key, "save-key": save_key, "remove-key": remove_key, "copy": copy_cues}[cmd](*args)
    except Exception as e:
        sys.exit(str(e) or type(e).__name__)
    json.dump(out, sys.stdout)


if __name__ == "__main__":
    main()
