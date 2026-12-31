"""Add hot cues to a song's Serato tag, safely, and undo it.

The song is never edited in place: a copy is changed, checked (same audio, same other tags, cues read back) and only
then swapped in. The untouched original is kept in backups/, and the undo list names it before the swap, so a crash can't
leave a changed song that can't be undone. Existing hot cues are never moved, renamed or removed.
"""
import hashlib
import json
import os
import stat
import struct
import subprocess
import time
from collections import Counter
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
    from mutagen.id3 import ID3, ID3NoHeaderError
    try:
        tags = ID3(str(path), translate=False, load_v1=False)  # else an ID3v1 tag at the end would be copied into this one
    except ID3NoHeaderError:
        raise ValueError("This file has no ID3 tag at its start, so cues can’t be added safely.") from None
    if tags.version[1] not in (3, 4):
        raise ValueError("This file uses an old tag format that can’t be edited safely.")
    return tags


LABELLED = {b"TXXX": 0, b"WXXX": 0, b"COMM": 3, b"USLT": 3}  # tags whose text comes after a label, and the language before it


def _texts(name, body):
    """The parts of a tag's text, or () if there is none. A label with nothing after it counts as none."""
    raw, wide, parts, ended = body[1 + LABELLED.get(name, 0):], body[0] in (1, 2), [], False
    while raw:
        wide = wide and not (name == b"WXXX" and parts)  # only the label of a web address can be UTF-16
        end = next((i for i in range(0, len(raw), 1 + wide) if not raw[i:i + 1 + wide].strip(b"\0")), len(raw))
        part, ended, raw = raw[:end], end < len(raw), raw[end + 1 + wide:]
        code = "utf-16" if part[:2] in (b"\xff\xfe", b"\xfe\xff") else "utf-16-le" if body[0] == 1 else "utf-16-be"
        parts.append(part.decode(code if wide else "utf-8" if body[0] == 3 else "latin-1", "replace"))
    if name in LABELLED and (len(parts) > 1 or ended) and not any(parts[1:]):
        return ()
    return tuple(p for p in parts if p)


def _frames(path):
    """What the file's tags hold, read straight from it: how many there are of each kind and text. mutagen silently skips tags
    it can't read, and would drop them on saving. Text tags with no text are left out: saving drops those, which loses nothing."""
    from mutagen.id3 import Frames
    from mutagen.id3._tags import ID3Header, determine_bpi
    from mutagen.id3._util import unsynch
    with Path(path).open("rb") as f:
        head = ID3Header(f)
        data = f.read(head.size - f.tell())
    if head.version[1] < 4 and head.f_unsynch:
        try:
            data = unsynch.decode(data)
        except ValueError:
            pass  # marked as encoded, but isn't
    size_of = int if head.version[1] < 4 else determine_bpi(data, Frames)
    found = Counter()
    while len(data) > 10 and data[:4].strip(b"\0"):
        name, size, flags = struct.unpack(">4sLH", data[:10])
        size = size_of(size)
        body, data = data[10:10 + size], data[10 + size:]
        if name == b"GEOB" and b"\0Serato Markers_\0" in body[:80]:
            continue  # dropped on purpose, see _old_cues_only
        kind, text = name.decode("latin-1"), None
        if name == b"GEOB" and b"\0Serato Markers2\0" in body[:80]:
            kind = CUES
        elif body and not flags & 0xFF and body[0] < 4 and (name[:1] == b"T" or name in LABELLED):  # not compressed or the like
            text = _texts(name, body)
            if name[:2] == b"TD":
                text = tuple(t.replace(" ", "T") for t in text)  # two ways to write the same date and time
        if body and text != ():
            found[kind, text] += 1
    return found


def _old_cues_only(path):
    """Whether Serato's older cue tag holds a cue or loop that the newer one doesn't. Only the newer one is written."""
    from serato_tools.track_cues_v1 import TrackCuesV1
    from serato_tools.track_cues_v2 import TrackCuesV2
    if OLD_CUES not in _load(path):
        return False
    old = [(e.type == TrackCuesV1.EntryType.LOOP, e.start_position) for e in TrackCuesV1(str(path)).entries
           if isinstance(e, TrackCuesV1.Entry) and e.start_position_set]
    new = [(True, e.startposition) if isinstance(e, TrackCuesV2.LoopEntry) else (False, e.position)
           for e in TrackCuesV2(str(path)).entries or [] if isinstance(e, (TrackCuesV2.CueEntry, TrackCuesV2.LoopEntry))]
    return any(all(loop != is_loop or abs(p - ms) > 2 for loop, p in new) for is_loop, ms in old)


def _check_writable(path):
    """Refuse a locked song before anything is copied: the copies would be locked too."""
    if path.stat().st_flags & (stat.UF_IMMUTABLE | stat.SF_IMMUTABLE) or not os.access(path, os.W_OK):
        raise ValueError("The song file is locked. Unlock it in Finder (select it, then File, Get Info), then try again.")
    if not os.access(path.parent, os.W_OK):
        raise ValueError("The song’s folder can’t be changed, so the song was left alone.")


def _flush(path):
    """Have macOS write the file out before anything relies on it."""
    with Path(path).open("rb") as f:
        os.fsync(f.fileno())


def _others(path):
    """Every other tag that holds something; empty text tags are dropped on saving, which loses nothing."""
    return sorted((k, repr(v)) for k, v in _load(path).items()
                  if k not in (CUES, OLD_CUES) and any(map(str, getattr(v, "text", None) or ["x"])))


def _edit(path, change, ready=lambda digest: None):
    """Apply `change(TrackCuesInfo)` to the file at `path` via a checked copy. `ready` gets the new file's hash just
    before the swap; if it fails, the song stays as it was."""
    from serato_tools.track_cues_v2 import TrackCuesV2
    path = Path(path).resolve()  # the song itself, not a link to it
    _check_writable(path)
    if _old_cues_only(path):
        raise ValueError("This song has cues or loops in Serato’s older format that Phrase Pilot can’t keep, so it was left alone.")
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
        tags.save(str(tmp), v2_version=tags.version[1], v23_sep=None)
        end = path.read_bytes()[-128:]
        if end[:3] == b"TAG":  # an ID3v1 tag, which saving rewrites: put the old one back
            with tmp.open("r+b") as f:
                f.seek(-128, os.SEEK_END)
                f.write(end)
        if _audio(tmp) != _audio(path) or (end[:3] == b"TAG" and tmp.read_bytes()[-128:] != end):
            raise RuntimeError("Safety check failed: the audio would have changed. The song was left alone.")
        if _frames(path) - _frames(tmp):
            raise ValueError("This song has a damaged or doubled tag that would have been lost, so it was left alone.")
        if _others(tmp) != _others(path):
            raise RuntimeError("Safety check failed: other tags would have changed. The song was left alone.")
        if TrackCuesV2(str(tmp)).entries != want:
            raise RuntimeError("Safety check failed: the cues did not read back. The song was left alone.")
        now = path.stat()
        if (now.st_mtime_ns, now.st_size) != (before.st_mtime_ns, before.st_size):
            raise RuntimeError("The song changed while it was being edited, so it was left alone.")
        _flush(tmp)
        ready(_sha(tmp.read_bytes()))
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def add_cues(path, cues, ready=lambda added, digest: None):
    """Put `cues` [(name, ms)] on the free pads of the file at `path`. Returns the cues added. `ready` as in `_edit`."""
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

    done = [{"pad": i + 1, "ms": ms, "name": n} for i, (n, ms) in added]
    _edit(path, change, lambda digest: ready(done, digest))
    return done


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
    log, song = _log(), Path(path).resolve()
    if path in log and not _unchanged(log[path], song):
        raise ValueError("Phrase Pilot already added cues to this song. Undo those first.")
    _check_writable(song)
    _sweep(song.parent)
    folder = BACKUPS / time.strftime("%Y-%m-%d")
    folder.mkdir(parents=True, exist_ok=True)
    backup = folder / f"{_sha(path.encode())[:10]}-{time.strftime('%H%M%S')}-{song.name[-100:]}"  # a long name must still fit
    _clone(song, backup)
    original = _sha(backup.read_bytes())
    if original != _sha(song.read_bytes()):
        raise RuntimeError("The backup didn’t match the song, so nothing was changed.")
    _flush(backup)

    def ready(added, digest):  # the undo list first, then the song: a crash in between leaves both the song and its backup
        _save_log({**log, path: {"backup": str(backup), "was": original, "sha": digest, "added": added,
                                 "time": time.strftime("%Y-%m-%d %H:%M:%S"), "batch": batch}})

    try:
        return add_cues(song, cues, ready)
    except Exception:
        if _sha(song.read_bytes()) == original:  # else the swap was made after all, and its undo has to stay
            if _log() != log:
                _save_log(log)
            backup.unlink()
        raise


def _sweep(folder):
    """Remove the unfinished copies of a Phrase Pilot that was killed. The songs themselves were never touched."""
    for f in folder.glob(".phrasepilot-*.mp3"):
        try:
            os.kill(int(f.stem.rsplit("-", 1)[1]), 0)
        except ProcessLookupError:
            f.unlink(missing_ok=True)
        except (ValueError, OSError):
            pass  # not ours, or still at work


def _unchanged(entry, song):
    """Whether the song is still its own backup: the app stopped after writing the undo list and before the swap."""
    try:
        return Path(entry["backup"]).read_bytes() == song.read_bytes()
    except OSError:
        return False


def _whole(entry, song):
    """Whether the backup is still what it was when it was made. Older entries have no hash, so there the audio has to match."""
    try:
        return _sha(Path(entry["backup"]).read_bytes()) == entry["was"] if "was" in entry else _audio(entry["backup"]) == _audio(song)
    except OSError:
        return False


def written():
    """{song path: its latest write} for every song with cues from Phrase Pilot."""
    return _log()


def can_undo(path):
    return path in _log()


def added_pads(path):
    """The pads Phrase Pilot filled in this song."""
    return [c["pad"] for c in _log().get(path, {}).get("added", [])]


def undo(path):
    """Put the original back. If the song has changed since, or the backup is damaged, only take out the cues that were added."""
    _check_closed()
    with locked(BACKUPS):
        _undo(path)


def _undo(path):
    log = _log()
    if path not in log:
        raise ValueError("There is nothing to undo for this song.")
    entry, song = log[path], Path(path).resolve()
    _check_writable(song)
    if _sha(song.read_bytes()) == entry["sha"] and _whole(entry, song):
        tmp = song.with_name(f".phrasepilot-{os.getpid()}.mp3")
        try:
            _clone(entry["backup"], tmp)
            if _sha(tmp.read_bytes()) != _sha(Path(entry["backup"]).read_bytes()):
                raise RuntimeError("The backup couldn’t be copied back, so the song was left alone.")
            _flush(tmp)
            os.replace(tmp, song)
        finally:
            tmp.unlink(missing_ok=True)
    else:
        ours = {(c["pad"] - 1, c["ms"], c["name"]) for c in entry["added"]}

        def change(info):
            info.cues = [c for c in info.cues if (c.index, c.position, c.name) not in ours]
            return info

        if ours & {(c["pad"] - 1, c["ms"], c["name"]) for c in read_cues(song)}:  # else it was replaced, or never changed
            _edit(song, change)
    del log[path]
    _save_log(log)
