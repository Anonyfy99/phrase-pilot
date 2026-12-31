"""Add a set to Serato as a NEW crate file. Existing crates and Serato's database are never changed.

Serato 4 and 5 keep crates in their own database, but compare the Subcrates folder with what they last wrote there
and read in any new file when they start. When they quit they rewrite the folder, so Serato must be closed here.
"""
import os
import re
import struct
import unicodedata
from pathlib import Path

from .serato_write import serato_running

VERSION = "1.0/Serato ScratchLive Crate"
# "#" is the crate's own order. No sort is stored, so Serato shows the songs in set order.
COLUMNS = (("#", "31"), ("song", "250"), ("artist", "200"), ("bpm", "0"), ("key", "0"), ("length", "0"), ("comment", "0"))


def _tag(name, data):
    data = data if isinstance(data, bytes) else data.encode("utf-16-be")
    return name.encode() + struct.pack(">I", len(data)) + data


def build(paths):
    """The contents of a crate file holding `paths` (as in Serato's library) in this order."""
    return b"".join([
        _tag("vrsn", VERSION),
        *(_tag("ovct", _tag("tvcn", name) + _tag("tvcw", width)) for name, width in COLUMNS),
        *(_tag("otrk", _tag("ptrk", p.removeprefix("/"))) for p in paths)])


def crate_name(name, folder):
    """`name` made safe for a file, with a number added if a crate is already called that."""
    name = re.sub(r"\s+", " ", re.sub(r"[/:\\\x00-\x1f]|%%", " ", unicodedata.normalize("NFC", name))).strip(" .")
    while len(name.encode()) > 150:
        name = name[:-1].rstrip()
    if not name:
        raise ValueError("Give the set a name first.")
    # also avoid the names of parent crates that only exist through their sub-crates
    fold = lambda s: unicodedata.normalize("NFC", s).casefold()
    taken = {fold(f.stem.split("%%")[0]) for f in folder.glob("*.crate")}
    out, n = name, 2
    while fold(out) in taken:
        out, n = f"{name} ({n})", n + 1
    return out


def export(name, paths, folder):
    """Write the new crate and return its name."""
    from serato_tools.crate import Crate
    if serato_running():
        raise ValueError("Quit Serato first. It rewrites its crates when it closes, which would remove this one.")
    if not folder.is_dir():
        raise ValueError("Serato’s crate folder wasn’t found.")
    if not paths:
        raise ValueError("This set has no songs to export.")
    if any(p.startswith("/Volumes/") for p in paths):
        raise ValueError("Songs on an external drive can’t be exported yet: Serato keeps their crates on that drive.")
    tmp = folder / f".phrasepilot-{os.getpid()}.crate"
    try:
        with tmp.open("xb") as f:
            f.write(build(paths))
            f.flush()
            os.fsync(f.fileno())
        if [str(p) for p in Crate(tmp).get_track_relpaths()] != [p.removeprefix("/") for p in paths]:
            raise RuntimeError("Safety check failed: the crate did not read back correctly, so it was not added.")
        while True:
            final = crate_name(name, folder)
            try:
                os.link(tmp, folder / f"{final}.crate")  # unlike a rename, this can never replace a file
                return final
            except FileExistsError:
                continue
    finally:
        tmp.unlink(missing_ok=True)
