"""JSON bridge between the desktop app and the Python code.

  bridge.py library          all tracks, crates and saved cue suggestions
  bridge.py detail PATH      every song ranked as the next track, and existing hot cues
  bridge.py media PATH       waveform, bar lines and artwork
  bridge.py sets             saved sets
  bridge.py save-set         save the set read from stdin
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
  bridge.py cue-state        what hot cues each song has; reads {"paths"} from stdin
  bridge.py analyze-many     cue suggestions for {"paths"} from stdin
  bridge.py write-many       `write` for {"songs": [{"path", "cues"}], "batch"} from stdin
  bridge.py undo-many        `undo` for {"paths"} from stdin
  bridge.py backups          how much space the song backups take, and which are no longer needed
  bridge.py tidy-backups     move the ones no longer needed to the Trash

Only `write`, `undo`, `write-many` and `undo-many` change a song. Only `export-set` writes to Serato's library, and only a new crate file.
"""
import errno
import json
import multiprocessing
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from dj_app.places import DATA

APP_CUES = DATA / "results/app_cues.json"       # keyed by full path
SF_DATALESS = 0x40000000  # macOS flag: contents are in iCloud, not on this disk


def no_cues(track):
    """Why cues can't be read or added, or None."""
    kind = Path(track["path"]).suffix[1:].upper()
    return None if kind == "MP3" else f"This is {'an' if kind[0] in 'AFM' else 'a'} {kind} file. Phrase Pilot can only work with cues in MP3 files."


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
        return total if 0 < total < 1e6 else None  # also not "nan" or "inf"
    except ValueError:
        return None


def read_json(path):
    """A cache that can be made again, so a damaged one counts as empty."""
    try:
        found = json.loads(path.read_text())
    except (FileNotFoundError, ValueError):
        return {}
    return found if isinstance(found, dict) else {}


def load_tracks():
    """Every track, with the best copy of each song first: on this Mac, then with hot cues, then as listed."""
    from dj_app import energy, recommend
    from dj_app.songs import group_copies
    tracks, scanned = group_copies(recommend.load_tracks()), energy.load()
    for t in tracks:
        t["status"] = status(t["local"])
        t["cues"] = scanned.get(t["path"], {}).get("cues", 0)
    return sorted(tracks, key=lambda t: (("ok", "cloud", "missing").index(t["status"]), t["cues"] == 0))


def load_crates(unreadable=None):
    """{name: paths}. The names of damaged crates are added to the `unreadable` list; the rest still load."""
    from serato_tools.crate import Crate

    from dj_app.recommend import DEFAULT_DB
    out = {}
    folder = Path(DEFAULT_DB).parent / "Subcrates"
    with tempfile.TemporaryDirectory() as d:
        for f in sorted(folder.glob("*.crate")):
            name = f.stem.replace("%%", " / ")
            try:
                paths = [str(p) for p in Crate(shutil.copy(f, d)).get_track_relpaths()]
            except Exception:
                if unreadable is not None:
                    unreadable.append(name)
                continue
            out[name] = ["/" + p.lstrip("/") for p in paths]
    return out


def play_counts(tracks):
    """({song base: sessions it was played in}, {path: {song base: sessions it came right after that path}})"""
    from dj_app.now_playing import history
    plays, after = history()
    base = {t["path"]: t["base"] for t in tracks}
    count = {}
    for path, sessions in plays.items():
        if path in base:
            count.setdefault(base[path], set()).update(sessions)
    follows = {}
    for path, nexts in after.items():
        for other, sessions in nexts.items():
            if path in base and other in base:
                follows.setdefault(base[path], {}).setdefault(base[other], set()).update(sessions)
    return {b: len(s) for b, s in count.items()}, {a: {b: len(s) for b, s in n.items()} for a, n in follows.items()}


def library():
    from dj_app import energy, marks
    from dj_app.cues import VERSION
    tracks, saved, scanned = load_tracks(), read_json(APP_CUES), energy.load()
    level, mine, (plays, _) = energy.levels(scanned), marks.load(), play_counts(tracks)
    rated = {t["base"]: mine[t["path"]]["energy"] for t in tracks if mine.get(t["path"], {}).get("energy")}
    rows = []
    for t in tracks:
        cues = saved.get(t["path"])
        if not isinstance(cues, dict) or cues.get("v") != VERSION:  # none, or from the old detector
            cues = None
        # download sites write 1970 when they don't know the year
        rows.append({
            "path": t["path"], "title": t["title"], "artist": t["artist"], "genre": t["genre"], "bpm": t["bpm"],
            "key": "%d%s" % t["camelot"] if t["camelot"] else None, "seconds": seconds(t["length"]) or scanned.get(t["path"], {}).get("seconds") or None,
            "year": t["year"] if t["year"][:4].isdigit() and t["year"][:4] != "1970" else "", "album": t["album"], "added": t["added"],
            "status": t["status"], "analysis": cues, "song": t["song"], "base": t["base"], "energy": rated.get(t["base"]) or level.get(t["path"]),
            "rated": t["base"] in rated, "plays": plays.get(t["base"], 0), "label": mine.get(t["path"], {}).get("label") or t["label"],
            "checked": "label" in mine.get(t["path"], {}),
            "cues": t["cues"], "file": t["name"]})
    damaged = []
    return {"tracks": rows, "crates": load_crates(damaged), "damaged": damaged}


def pick(tracks, path):
    for t in tracks:
        if t["path"] == path:
            return t
    raise ValueError("That track is not in your Serato library.")


def scan():
    from dj_app import energy
    from dj_app.serato_write import protect_log, serato_running
    protect_log()
    if serato_running():  # reading many songs is heavy: never during a set
        return {"read": 0}
    return {"read": energy.scan([t["path"] for t in load_tracks() if t["status"] == "ok"])}


def matches(seed, tracks, played=()):
    """Every playable song, best match first, with the crates it shares with `seed` and how often it came next."""
    from dj_app import energy
    from dj_app.recommend import recommend
    plays, after = play_counts(tracks)
    follows = after.get(seed["base"], {})
    playable = [t for t in tracks if t["status"] != "missing"]
    found = recommend(seed, playable, load_crates(), energy.levels(energy.load()), played=played, top=None, plays=plays)
    return [{"path": m["track"]["path"], "crates": m["crates"], "after": follows.get(m["track"]["base"], 0)} for m in found]


def detail(path):
    from dj_app.serato_write import added_pads, can_undo, read_cues
    tracks = load_tracks()
    track = pick(tracks, path)
    existing, error = [], no_cues(track)
    if track["status"] == "ok" and not error:
        try:
            existing = read_cues(track["local"])
        except Exception:  # damaged tag: still show matches, but don't offer to write
            error = "This song’s tags can’t be read, so cues can’t be shown or added."
    undoable, added = False, []
    try:
        undoable, added = can_undo(path), added_pads(path)
    except ValueError as e:  # the undo list is damaged: everything but adding and undoing still works
        error = error or str(e)
    return {"matches": matches(track, tracks), "existing": existing, "tag_error": error, "can_undo": undoable, "added": added}


def media(path):
    """Waveform, bar lines and artwork."""
    if status(path) != "ok":
        raise ValueError("The song isn’t on this Mac.")
    from dj_app.wave import media as read
    local = pick(load_tracks(), path)["local"]
    try:
        return read(local)
    except PermissionError:
        raise ValueError("macOS isn’t letting Phrase Pilot open this file. Allow its folder in System Settings, under "
                         "Privacy & Security, Files and Folders.") from None
    except Exception:
        if not local.lower().endswith(".mp3"):
            raise ValueError("There’s no waveform for this kind of file. You can still play it.") from None
        raise ValueError("The audio can’t be read. The file may be damaged, or not really an MP3.") from None


def analyze_track(path):
    track = pick(load_tracks(), path)
    state = track["status"]
    if state == "cloud":
        raise ValueError("This track is only in iCloud. Download it in Finder first.")
    if state == "missing":
        raise ValueError("The file is not where Serato expects it.")
    if no_cues(track):
        raise ValueError(no_cues(track))
    from dj_app.cues import analyze  # slow import, so only here
    result = analyze(track["local"])
    save_analyses({path: result})
    return result


def save_analyses(new):
    from dj_app.lock import locked
    with locked(APP_CUES.parent):
        saved = read_json(APP_CUES)
        saved.update(new)
        tmp = APP_CUES.with_suffix(".tmp")
        tmp.write_text(json.dumps(saved, indent=1))
        tmp.replace(APP_CUES)


def _analyze_one(local):
    from dj_app.cues import analyze
    try:
        return analyze(local), None
    except ValueError as e:
        return None, str(e)
    except Exception:  # damaged audio
        return None, "Couldn’t read the audio."


def analyze_many():
    """{path: {"analysis", "error"}} for the {"paths"} on stdin, several songs at a time."""
    from concurrent.futures import ProcessPoolExecutor

    from dj_app.serato_write import serato_running
    if serato_running():
        raise ValueError("Quit Serato first. Listening to a whole set is heavy, and cues can only be added while it’s closed.")
    wanted = set(json.load(sys.stdin)["paths"])
    tracks = [t for t in load_tracks() if t["path"] in wanted and t["status"] == "ok" and not no_cues(t)]
    os.environ["OMP_NUM_THREADS"] = "1"
    with ProcessPoolExecutor(min(6, max(1, (os.cpu_count() or 2) - 2))) as pool:
        found = dict(zip([t["path"] for t in tracks], pool.map(_analyze_one, [t["local"] for t in tracks]), strict=True))
    save_analyses({p: a for p, (a, _) in found.items() if a})
    return {p: {"analysis": a, "error": e} for p, (a, e) in found.items()}


def cue_state():
    """What is in each song now, for the {"paths"} on stdin, in that order."""
    from dj_app.serato_write import read_cues, written
    tracks, log, out = {t["path"]: t for t in load_tracks()}, written(), []
    for path in json.load(sys.stdin)["paths"]:
        t = tracks.get(path)
        row = {"path": path, "existing": [], "problem": None, "added": False, "batch": None}
        out.append(row)
        if t is None or t["status"] != "ok":
            row["problem"] = "Not in your Serato library" if t is None else "Only in iCloud" if t["status"] == "cloud" else "File missing"
            continue
        if no_cues(t):
            row["problem"] = "Not an MP3, so cues can’t be added"
            continue
        try:
            row["existing"] = read_cues(t["local"])
        except Exception:
            row["problem"] = "Its tags can’t be read"
        if t["local"] in log:
            row.update(added=True, batch=log[t["local"]].get("batch"))
    return out


def write_cues(path, cues):
    from dj_app.serato_write import write
    track = pick(load_tracks(), path)
    if track["status"] != "ok":
        raise ValueError("The song isn’t on this Mac, so cues can’t be added.")
    if no_cues(track):
        raise ValueError(no_cues(track))
    return write(track["local"], json.loads(cues))


def plain(e):
    """What went wrong, in words a DJ can use."""
    if isinstance(e, subprocess.CalledProcessError):
        said = (e.stderr or b"").decode(errors="replace") if isinstance(e.stderr, bytes) else e.stderr or ""
        return FULL if "No space left" in said else "A file couldn’t be copied, so nothing was changed. Check that the disk isn’t full or read-only."
    if isinstance(e, OSError):
        if e.errno in (errno.ENOSPC, errno.EDQUOT):
            return FULL
        where = f" “{Path(str(e.filename)).name}”" if e.filename else ""
        if e.errno in (errno.EACCES, errno.EPERM, errno.EROFS):
            return f"macOS didn’t let Phrase Pilot use{where or ' a file'}. It may be locked, or on a disk that can’t be changed."
        if e.errno == errno.ENOENT:
            return f"The file{where} isn’t there any more. Reload the library and try again."
    return str(e) or type(e).__name__


FULL = "The disk is full, so nothing was changed. Free some space and try again."


def _each(songs, job):
    """Runs job(song, local path) for each; one song's problem doesn't stop the others. [{"path", "error"}]"""
    from dj_app.serato_write import _check_closed
    _check_closed()
    tracks, out = {t["path"]: t for t in load_tracks()}, []
    for s in songs:
        t, error = tracks.get(s["path"]), None
        try:
            _check_closed()  # if Serato opens halfway, the rest is left alone and the songs already done are still reported
            if t is None or t["status"] != "ok":
                raise ValueError("The song isn’t on this Mac.")
            if no_cues(t):
                raise ValueError("Not an MP3")
            job(s, t["local"])
        except Exception as e:
            error = plain(e)
        out.append({"path": s["path"], "error": error})
    return out


def write_many():
    """Adds cues to {"songs": [{"path", "cues"}], "batch"} from stdin, each backed up and checked like `write`."""
    from dj_app.serato_write import write
    ask = json.load(sys.stdin)
    return _each(ask["songs"], lambda s, local: write(local, s["cues"], str(ask["batch"])))


def undo_many():
    from dj_app.serato_write import undo
    return _each([{"path": p} for p in json.load(sys.stdin)["paths"]], lambda _, local: undo(local))


def backups():
    from dj_app.serato_write import backup_use
    return backup_use()


def tidy_backups():
    from dj_app.serato_write import tidy
    return tidy()


def undo_cues(path):
    from dj_app.serato_write import undo
    undo(pick(load_tracks(), path)["local"])


def now():
    from dj_app.now_playing import now_playing
    return now_playing()


def live():
    """The library ranked for the track started last, leaving out every version of what was played or is on a deck."""
    from dj_app.camelot import parse_key
    from dj_app.songs import song_id
    state = now()
    current = next((d for d in state["decks"] if d["played"]), None)
    if current is None:
        return {"id": None, "matches": []}
    tracks = load_tracks()
    by_path = {t["path"]: t for t in tracks}
    seed = by_path.get(current["path"]) or {
        "path": current["path"], "bpm": current["bpm"], "camelot": parse_key(current["key"]),
        "base": song_id(current["title"], current["artist"])}
    played = {by_path[p]["base"] for p in (*state["played"], *(d["path"] for d in state["decks"])) if p in by_path}
    return {"id": current["id"], "matches": matches(seed, tracks, played)}


def belongs(crate):
    """Songs that look like they belong in this crate, best first."""
    from dj_app.belongs import suggest
    crates = load_crates()
    if crate not in crates:
        raise ValueError("That crate isn’t in Serato any more.")
    return [t["path"] for _, t in suggest(crate, load_tracks(), crates)]


def mark():
    """Saves what you decided about songs: {"paths", "energy" and/or "label"} from stdin."""
    from dj_app import marks
    marks.save(**json.load(sys.stdin))


def sets():
    from dj_app.sets import load
    return load()


def save_set():
    from dj_app.sets import save
    save(json.load(sys.stdin))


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
    return plan.draft(ask["prompt"], int(ask["seconds"]), ask["items"], lib["tracks"], lib["crates"], ai.load(), ask.get("sections") or [],
                      bool(ask.get("clean")))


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


def main():
    cmd, args = sys.argv[1], sys.argv[2:]
    try:
        out = {"library": library, "scan": scan, "detail": detail, "media": media, "analyze": analyze_track, "now": now, "live": live,
               "write": write_cues, "undo": undo_cues, "cue-state": cue_state, "analyze-many": analyze_many,
               "write-many": write_many, "undo-many": undo_many, "sets": sets, "mark": mark, "belongs": belongs,
               "save-set": save_set, "delete-set": delete_set, "export-set": export_set,
               "draft-set": draft_set, "ai": ai_state, "check-key": check_key, "save-key": save_key, "remove-key": remove_key,
               "backups": backups, "tidy-backups": tidy_backups}[cmd](*args)
    except Exception as e:
        sys.exit(plain(e))
    json.dump(out, sys.stdout)


if __name__ == "__main__":
    multiprocessing.freeze_support()  # in the installed app, helper processes start here too
    main()
