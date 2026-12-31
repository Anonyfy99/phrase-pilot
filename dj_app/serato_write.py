"""Add hot cues to a song's Serato tag, safely, and undo it.

The song is never edited in place: a copy is changed, checked (same audio, same other tags, cues read back) and only
then swapped in. The untouched original is kept in backups/. Existing hot cues are never moved, renamed or removed.
"""
import hashlib
import json
import os
import subprocess
import time
from pathlib import Path

from .lock import locked
from .places import DATA

BACKUPS = DATA / "backups"
LOG = BACKUPS / "log.json"  # song path -> its latest write. A second copy is kept beside it.
PADS = 8
COLORS = {"INTRO": "DARKGREEN", "START": "LIGHTBLUE", "DROP": "RED", "BREAKDOWN": "YELLOWORANGE", "MIX OUT": "PURPLE2"}
CUES, OLD_CUES = "GEOB:Serato Markers2", "GEOB:Serato Markers_"


def serato_running():
    r = subprocess.run(["/usr/bin/pgrep", "-f", r"/Serato DJ[^/]*\.app/Contents/MacOS/"], capture_output=True)
    return r.returncode != 1  # 1 = nothing found; an error counts as running, to be safe


def read_cues(path):
    """Hot cues already in the file: [{"pad", "ms", "name", "color"}], in track order."""
    from serato_tools.track_cues_v2 import TrackCuesV2
    cues = [e for e in TrackCuesV2(str(path)).entries or [] if isinstance(e, TrackCuesV2.CueEntry)]
    return [{"pad": c.index + 1, "ms": c.position, "name": c.name, "color": "#" + c.color.hex()} for c in sorted(cues, key=lambda c: c.position)]


def _clone(src, dst):
    """Copy with dates and attributes; on APFS this shares disk space until one side changes."""
    if subprocess.run(["/bin/cp", "-cp", str(src), str(dst)], capture_output=True).returncode:
        subprocess.run(["/bin/cp", "-p", str(src), str(dst)], check=True, capture_output=True)


def _sha(data):
    return hashlib.sha256(data).hexdigest()


def _audio(path):
    """Hash of everything between the ID3v2 tag at the start and an ID3v1 tag at the end."""
    data = Path(path).read_bytes()
    start = 0
    if data[:3] == b"ID3":
        size = 0
        for b in data[6:10]:
            size = size << 7 | b & 0x7F
        start = 10 + size + (10 if data[5] & 0x10 else 0)
    end = len(data) - 128 if data[-128:-125] == b"TAG" else len(data)
    return _sha(data[start:end].lstrip(b"\0"))


def _load(path):
    from mutagen.id3 import ID3
    tags = ID3(str(path), translate=False)
    if tags.version[1] not in (3, 4):
        raise ValueError("This file uses an old tag format that can’t be edited safely.")
    return tags


def _others(path):
    """Every other tag that holds something; empty text tags are dropped on saving, which loses nothing."""
    return sorted((k, repr(v)) for k, v in _load(path).items()
                  if k not in (CUES, OLD_CUES) and any(map(str, getattr(v, "text", None) or ["x"])))


def _edit(path, change):
    """Apply `change(TrackCuesInfo)` to the file at `path` via a checked copy. Returns the new file's hash."""
    from serato_tools.track_cues_v2 import TrackCuesV2
    path = Path(path)
    before = path.stat()
    tmp = path.with_name(f".phrasepilot-{os.getpid()}.mp3")
    try:
        _clone(path, tmp)
        tag = TrackCuesV2(str(tmp))
        tag.modify_entries(change)
        want = tag.entries
        raw = tag._raw_data
        tags = _load(tmp)
        if CUES in tags:
            tags[CUES].data = raw
        else:
            from mutagen.id3 import GEOB
            tags.add(GEOB(encoding=0, mime="application/octet-stream", filename="", desc="Serato Markers2", data=raw))
        # Serato ignores the new cues if the old-style tag is still there and says otherwise
        tags.pop(OLD_CUES, None)
        tags.save(str(tmp), v2_version=tags.version[1])
        if _audio(tmp) != _audio(path):
            raise RuntimeError("Safety check failed: the audio would have changed. The song was left alone.")
        if _others(tmp) != _others(path):
            raise RuntimeError("Safety check failed: other tags would have changed. The song was left alone.")
        if TrackCuesV2(str(tmp)).entries != want:
            raise RuntimeError("Safety check failed: the cues did not read back. The song was left alone.")
        now = path.stat()
        if (now.st_mtime_ns, now.st_size) != (before.st_mtime_ns, before.st_size):
            raise RuntimeError("The song changed while it was being edited, so it was left alone.")
        digest = _sha(tmp.read_bytes())
        os.replace(tmp, path)
        return digest
    finally:
        tmp.unlink(missing_ok=True)


def add_cues(path, cues):
    """Put `cues` [(name, ms)] on the free pads of the file at `path`. Returns the cues added."""
    from serato_tools.track_cues_v2 import TrackCuesV2
    have = read_cues(path)
    free = [i for i in range(PADS) if i + 1 not in {c["pad"] for c in have}]
    new = [(str(n)[:40], int(ms)) for n, ms in cues if all(abs(c["ms"] - ms) > 100 for c in have)]
    if not new:
        raise ValueError("The song already has hot cues at those points.")
    if len(new) > len(free):
        raise ValueError(f"Only {len(free)} of the 8 hot cue pads are free. Pick fewer cues.")
    added = sorted(zip(free, new, strict=False), key=lambda c: c[1][1])

    def change(info):
        info.cues = sorted([*info.cues, *(TrackCuesV2.CueEntry(
            field1=b"\x00", index=i, position=ms, field4=b"\x00",
            color=TrackCuesV2.CueColors[COLORS.get(n, "RED")].value, field6=b"\x00\x00", name=n)
            for i, (n, ms) in added)], key=lambda c: c.index)
        return info

    digest = _edit(path, change)
    return [{"pad": i + 1, "ms": ms, "name": n} for i, (n, ms) in added], digest


def _read_log(path):
    """The log at `path`, or None if it's missing or damaged."""
    try:
        log = json.loads(path.read_text())
        return log if isinstance(log, dict) and all({"backup", "sha", "added"} <= set(e) for e in log.values()) else None
    except (OSError, ValueError, TypeError):
        return None


def _log():
    copy = LOG.with_name("log-copy.json")
    for f in (LOG, copy):
        log = _read_log(f)
        if log is not None:
            return log
    if LOG.exists() or copy.exists():
        raise ValueError("The list of cues Phrase Pilot added is damaged, so nothing can be added or undone for now. "
                         "Your songs and their backups are untouched, in the backups folder.")
    return {}


def _save_log(log):
    """Both copies, one after the other, so one is always whole. A damaged log is set aside, never overwritten."""
    for f in (LOG, LOG.with_name("log-copy.json")):
        if f.exists() and _read_log(f) is None:
            f.replace(f.with_name(f"{f.stem}-damaged-{time.strftime('%Y%m%d-%H%M%S')}.json"))
        tmp = f.with_suffix(".tmp")
        with tmp.open("w") as out:
            json.dump(log, out, indent=1)
            out.flush()
            os.fsync(out.fileno())
        tmp.replace(f)


def protect_log():
    """Make both copies whole again if one is missing or damaged."""
    with locked(BACKUPS):
        good = [_read_log(f) for f in (LOG, LOG.with_name("log-copy.json"))]
        if good[0] != good[1] and any(g is not None for g in good):
            _save_log(good[0] if good[0] is not None else good[1])


def _spare():
    """Backups no undo needs any more: those cues have been taken out again."""
    needed = {Path(e["backup"]).resolve() for e in _log().values()}
    return [f for f in BACKUPS.glob("*/*") if f.is_file() and f.suffix.lower() == ".mp3" and f.resolve() not in needed]


def backup_use():
    sizes = [f.stat().st_size for f in BACKUPS.glob("*/*") if f.is_file()]
    spare = _spare()
    return {"files": len(sizes), "bytes": sum(sizes), "spare": len(spare), "spare_bytes": sum(f.stat().st_size for f in spare)}


def tidy():
    """Move the spare backups to the Trash."""
    with locked(BACKUPS):
        spare = _spare()
        if spare and not Path("/usr/bin/trash").exists():
            raise RuntimeError(f"This version of macOS has no Trash command. You can delete old backups yourself, in {BACKUPS}.")
        if spare and subprocess.run(["/usr/bin/trash", *map(str, spare)], capture_output=True).returncode:
            raise RuntimeError("macOS couldn’t move the old backups to the Trash. Check what is left in the backups folder.")
    return backup_use()


def _check_closed():
    if serato_running():
        raise ValueError("Quit Serato first. It can overwrite cues that are changed while it’s open.")


def write(path, cues, batch=None):
    """Back up a library song, then add the cues to it. `batch` marks songs that were done together."""
    _check_closed()
    with locked(BACKUPS):
        return _write(path, cues, batch)


def _write(path, cues, batch):
    log = _log()
    if path in log:
        raise ValueError("Phrase Pilot already added cues to this song. Undo those first.")
    folder = BACKUPS / time.strftime("%Y-%m-%d")
    folder.mkdir(parents=True, exist_ok=True)
    backup = folder / f"{_sha(path.encode())[:10]}-{time.strftime('%H%M%S')}-{Path(path).name}"
    _clone(path, backup)
    if _sha(backup.read_bytes()) != _sha(Path(path).read_bytes()):
        raise RuntimeError("The backup didn’t match the song, so nothing was changed.")
    try:
        added, digest = add_cues(path, cues)
    except Exception:
        backup.unlink()
        raise
    log[path] = {"backup": str(backup), "sha": digest, "added": added, "time": time.strftime("%Y-%m-%d %H:%M:%S"), "batch": batch}
    _save_log(log)
    return added


def written():
    """{song path: its latest write} for every song with cues from Phrase Pilot."""
    return _log()


def can_undo(path):
    return path in _log()


def added_pads(path):
    """The pads Phrase Pilot filled in this song."""
    return [c["pad"] for c in _log().get(path, {}).get("added", [])]


def undo(path):
    """Put the original back; if the song has changed since, only take out the cues that were added."""
    _check_closed()
    with locked(BACKUPS):
        _undo(path)


def _undo(path):
    log = _log()
    if path not in log:
        raise ValueError("There is nothing to undo for this song.")
    entry = log[path]
    if _sha(Path(path).read_bytes()) == entry["sha"] and Path(entry["backup"]).exists():
        tmp = Path(path).with_name(f".phrasepilot-{os.getpid()}.mp3")
        try:
            _clone(entry["backup"], tmp)
            os.replace(tmp, path)
        finally:
            tmp.unlink(missing_ok=True)
    else:
        ours = {(c["pad"] - 1, c["ms"], c["name"]) for c in entry["added"]}

        def change(info):
            info.cues = [c for c in info.cues if (c.index, c.position, c.name) not in ours]
            return info

        _edit(path, change)
    del log[path]
    _save_log(log)
