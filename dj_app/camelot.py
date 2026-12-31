"""Key parsing and Camelot-wheel compatibility (harmonic mixing)."""
import re

# Camelot numbers by pitch class (0 = C). Minor = "A", major = "B".
_MINOR = {9: "8A", 4: "9A", 11: "10A", 6: "11A", 1: "12A", 8: "1A", 3: "2A", 10: "3A", 5: "4A", 0: "5A", 7: "6A", 2: "7A"}
_MAJOR = {0: "8B", 7: "9B", 2: "10B", 9: "11B", 4: "12B", 11: "1B", 6: "2B", 1: "3B", 8: "4B", 3: "5B", 10: "6B", 5: "7B"}
_NOTE = {"C": 0, "C#": 1, "DB": 1, "D": 2, "D#": 3, "EB": 3, "E": 4, "F": 5, "F#": 6, "GB": 6,
         "G": 7, "G#": 8, "AB": 8, "A": 9, "A#": 10, "BB": 10, "B": 11}


def parse_key(text):
    """Return (camelot_number, letter) for a key such as 'G#m', 'C' or '12A', or None if unknown."""
    if not text:
        return None
    s = text.strip()
    m = re.fullmatch(r"(1[0-2]|0?[1-9])([ABab])", s)
    if m:  # already in Camelot notation
        return int(m[1]), m[2].upper()
    minor = s.lower().endswith("m") or s.lower().endswith("min")
    root = s.rstrip("mM").rstrip("inIN") if minor else s
    root = root.strip().upper()
    if root.endswith("MAJ"):
        root = root[:-3]
    pc = _NOTE.get(root)
    if pc is None:
        return None
    code = _MINOR[pc] if minor else _MAJOR[pc]
    return int(code[:-1]), code[-1]


def key_score(a, b):
    """1.0 same key; 0.9 relative major/minor; 0.85 one step around the wheel; 0.4 two steps; else 0."""
    if not a or not b:
        return 0.0
    (na, la), (nb, lb) = a, b
    if na == nb and la == lb:
        return 1.0
    if na == nb:
        return 0.9
    step = min((na - nb) % 12, (nb - na) % 12)
    if la == lb and step == 1:
        return 0.85
    if la == lb and step == 2:
        return 0.4
    return 0.0
