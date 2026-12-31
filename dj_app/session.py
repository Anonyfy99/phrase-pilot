"""Read Serato session files to find the track loaded most recently.

Serato writes one 'oent' block per track into History/Sessions/*.session.
Each block stores its file path as UTF-16BE. Read-only.
"""
import re
from pathlib import Path

DEFAULT_SESSIONS = Path.home() / "mnt/Music/_Serato_/History/Sessions"
_PATH = re.compile(rb"\x00/\x00U\x00s\x00e\x00r\x00s[\x00-\xff]*?\x00\.\x00m\x00p\x003")


def newest_session(folder=DEFAULT_SESSIONS):
    files = list(Path(folder).glob("*.session"))
    return max(files, key=lambda p: p.stat().st_mtime) if files else None


def played_paths(session_file):
    """Track paths in the order Serato wrote them (last = most recent)."""
    data = Path(session_file).read_bytes()
    starts = [m.start() for m in re.finditer(rb"oent", data)] + [len(data)]
    out = []
    for a, b in zip(starts, starts[1:]):
        m = _PATH.search(data, a, b)
        if m:
            out.append(m.group(0).decode("utf-16-be"))
    return out
