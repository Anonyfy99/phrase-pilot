"""Make a small, made-up Serato library: invented songs with generated sound, crates and a play history.

    .venv/bin/python tools/demo_library.py ~/phrase-pilot-demo

It lets you run the app and its tests without Serato, and without showing or touching your own music. Every song,
artist and play in it is made up. It writes only inside the folder you name, which must be new or empty.
"""
import random
import re
import sqlite3
import struct
import sys
import time
import zlib
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

ARTISTS = ["Neon Harbour", "Tola Vance", "Midnight Cartel", "Sade Okoro", "Kasi Lights", "Velvet Static", "Juno Reyes", "Low Tide Club",
           "Papa Zinc", "Marlow & Finch", "Ayo Bright", "The Night Bus", "Cobalt Kid", "Luma Dray", "Concrete Palm", "Zuri Knox"]
TITLES = ["Paper Lanterns", "Slow Motion City", "Gold on the Water", "No Sleep Avenue", "Call Me Later", "Heatwave", "Second Floor",
          "Sugar Cane", "Low Light", "Run It Back", "Coastline", "After Eleven", "Red Dust", "Loose Change", "Mirror Talk", "Parade",
          "Hold the Line", "Sunday Shoes", "Overtime", "Kerosene", "Island Time", "Wrong Number", "Blue Hour", "Big Table", "Static Love",
          "Tell Nobody", "Corner Store", "Fever Season", "Long Way Home", "Bassline Therapy", "Front Row", "Glasshouse", "Night Market",
          "Cherry Cola", "Stay Outside", "Moonwalkers", "Easy Money", "Palm Trees", "Double Text", "Last Train", "Open Window", "Thunder Road Trip",
          "Rooftop Season", "Sound the Horn", "Ten Toes", "Velvet Rope", "Hot Pavement", "One More Hour"]
# name, tempo range, how busy the drums are, year range
STYLES = [("Afrobeats", (98, 112), 0.55, (2016, 2025)), ("Amapiano", (111, 115), 0.45, (2019, 2025)), ("House", (122, 128), 0.8, (2008, 2025)),
          ("Hip-Hop", (78, 98), 0.4, (1998, 2024)), ("R&B", (68, 96), 0.25, (1996, 2023)), ("Dancehall", (94, 106), 0.6, (2001, 2022))]
KEYS = ["Am", "Em", "Bm", "F#m", "Dm", "Gm", "Cm", "Fm", "C", "G", "D", "F"]
ROOTS = {"C": 0, "D": 2, "E": 4, "F": 5, "F#": 6, "G": 7, "A": 9, "B": 11}
RATE = 44100
# part, bars, then how loud the drums, bass, chords and lead are
SHAPE = [("intro", 8, 0.7, 0, 0.1, 0), ("verse", 16, 0.8, 0.7, 0.5, 0.3), ("hook", 16, 1, 1, 0.8, 1), ("verse", 16, 0.8, 0.8, 0.5, 0.4),
         ("break", 8, 0, 0.2, 0.8, 0.3), ("hook", 16, 1, 1, 0.9, 1), ("outro", 8, 0.8, 0.3, 0.1, 0)]


def songs(count, seconds=None):
    """The made-up songs, the same every time."""
    pick, out = random.Random(7), []
    for n in range(count):
        genre, tempo, busy, years = STYLES[n % len(STYLES)]
        title = TITLES[n % len(TITLES)] + (" (Remix)" if n >= len(TITLES) else "")
        bpm = pick.randint(*tempo)
        out.append({"n": n, "title": title + (" (Clean)" if n % 9 == 4 else " (Dirty)" if n % 9 == 7 else ""), "artist": pick.choice(ARTISTS),
                    "genre": genre, "bpm": bpm, "key": pick.choice(KEYS), "year": str(pick.randint(*years)), "busy": busy,
                    "album": pick.choice(TITLES) + " EP", "bars": round(seconds * bpm / 240) if seconds else None, "cued": n % 3 != 1})
    return out


def _sound(s):
    """The song as stereo samples, and its length in seconds: one bar of each part, repeated and mixed."""
    pick, beat = np.random.default_rng(s["n"]), 60 / s["bpm"]
    size = round(4 * beat * RATE)
    t = np.arange(size) / RATE
    root = 55 * 2 ** (ROOTS[s["key"].rstrip("m")] / 12)
    third = 3 if s["key"].endswith("m") else 4

    def hit(at, length, wave):
        out, start = np.zeros(size), int(at * beat * RATE)
        x = np.arange(min(int(length * RATE), size - start)) / RATE
        out[start:start + len(x)] = wave(x) * np.exp(-x * 5 / length)
        return out

    kick = lambda x: np.sin(2 * np.pi * (48 * x + 9 * (1 - np.exp(-x * 35))))
    noise = lambda x: pick.normal(0, 0.35, len(x))
    drums = sum(hit(b, 0.25, kick) for b in ((0, 1, 2, 3) if s["genre"] == "House" else (0, 1.5, 2.5)))
    drums = drums + sum(hit(b, 0.12, noise) for b in (1, 3)) + s["busy"] * sum(hit(b / 4, 0.04, noise) for b in range(1, 16, 2))
    note = lambda half, f=1: np.sin(2 * np.pi * root * f * 2 ** (half / 12) * t)
    bass = np.tanh(2 * note(0)) * (0.6 + 0.4 * np.sign(np.sin(2 * np.pi * t / beat)))
    chords = sum(note(h, 4) for h in (0, third, 7)) / 3
    steps = pick.choice([0, third, 7, 12], 16)
    lead = sum(hit(i / 4, beat / 3, lambda x, h=h: np.sin(2 * np.pi * root * 8 * 2 ** (h / 12) * x)) for i, h in enumerate(steps) if pick.random() < 0.6)
    shape = SHAPE
    if s["bars"]:
        shape = [(p, max(2, round(b * s["bars"] / 88)), *v) for p, b, *v in SHAPE]
    left, right = [], []
    for _, bars, d, b, c, m in shape:
        middle, wide = 0.5 * d * drums + 0.28 * b * bass + 0.1 * c * chords, 0.12 * m * lead
        left.append(np.tile(middle + wide, bars)); right.append(np.tile(middle + 0.4 * wide, bars))
    y = np.stack([np.concatenate(left), np.concatenate(right)], 1)
    return (y / np.abs(y).max() * (0.35 + 0.6 * s["busy"])).astype(np.float32)


def _cover(n):
    """A plain two-colour picture, as a PNG."""
    pick, side = np.random.default_rng(100 + n), 240
    a, b = pick.integers(30, 230, 3), pick.integers(30, 230, 3)
    y, x = np.mgrid[0:side, 0:side] / side
    mix = ((np.hypot(x - pick.random(), y - pick.random()) * pick.integers(3, 9)) % 1 > 0.5)[..., None]
    rows = np.where(mix, a, b).astype(np.uint8)
    raw = b"".join(b"\0" + r.tobytes() for r in rows)
    part = lambda kind, data: struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
    return b"\x89PNG\r\n\x1a\n" + part(b"IHDR", struct.pack(">IIBBBBB", side, side, 8, 2, 0, 0, 0)) + part(b"IDAT", zlib.compress(raw)) + part(b"IEND", b"")


def _song(args):
    """Writes one song, with its tags, beatgrid and maybe a hot cue. Returns it with its path and length."""
    import soundfile as sf
    from mutagen.id3 import APIC, GEOB, ID3, TALB, TCON, TIT2, TPE1, TYER

    from dj_app.serato_write import add_cues
    s, folder = args
    path = Path(folder) / s["genre"].replace("&", "n") / (re.sub(r"[^\w ()-]", "", f"{s['artist']} - {s['title']}") + ".mp3")
    path.parent.mkdir(parents=True, exist_ok=True)
    y = _sound(s)
    sf.write(path, y, RATE, format="MP3")
    tags = ID3()
    for kind, text in ((TIT2, s["title"]), (TPE1, s["artist"]), (TALB, s["album"]), (TCON, s["genre"]), (TYER, s["year"])):
        tags.add(kind(encoding=1, text=text))
    tags.add(APIC(encoding=0, mime="image/png", type=3, desc="", data=_cover(s["n"])))
    grid = b"\x01\x00" + struct.pack(">Iff", 1, 0.0, s["bpm"]) + b"\0"
    tags.add(GEOB(encoding=0, mime="application/octet-stream", filename="", desc="Serato BeatGrid", data=grid))
    tags.save(path, v2_version=3)
    if s["cued"]:
        bar = 240 / s["bpm"]
        add_cues(path, [("Intro", 0), ("Hook", round(bar * 24 * 1000 if not s["bars"] else bar * s["bars"] / 3 * 1000))][: 1 + s["n"] % 2])
    return {**s, "path": str(path), "seconds": len(y) / RATE}


def _database(found, serato):
    tag = lambda name, data: name.encode() + struct.pack(">I", len(data)) + data
    text = lambda name, value: tag(name, value.encode("utf-16-be"))
    out, added = [text("vrsn", "2.0/Serato Scratch LIVE Database")], int(time.time()) - 90 * 86400
    for s in found:
        length = "%02d:%05.2f" % divmod(s["seconds"], 60)
        out.append(tag("otrk", b"".join([text("ttyp", s["path"].rsplit(".", 1)[1]), text("pfil", s["path"].lstrip("/")), text("tsng", s["title"]),
                                       text("tart", s["artist"]),
                                       text("talb", s["album"]), text("tgen", s["genre"]), text("tlen", length), text("tbpm", f"{s['bpm']:.2f}"),
                                       text("tkey", s["key"]), text("ttyr", s["year"]), tag("uadd", struct.pack(">I", added + s["n"] * 3600))])))
    serato.mkdir(parents=True, exist_ok=True)
    (serato / "database V2").write_bytes(b"".join(out))


def _crates(found, folder):
    from dj_app.serato_crate import build
    folder.mkdir()
    of = lambda *genres: [s["path"] for s in found if s["genre"] in genres]
    slow = [s["path"] for s in found if s["bpm"] < 90]
    for name, paths in {"Afro": of("Afrobeats", "Amapiano"), "Afro%%Amapiano": of("Amapiano"), "House": of("House"), "Hip-Hop and R&B": of("Hip-Hop", "R&B"),
                        "Island": of("Dancehall"), "Wedding%%Dinner": slow, "Wedding%%Dancing": [s["path"] for s in found[::5] if s["bpm"] >= 98],
                        "Throwbacks": [s["path"] for s in found if int(s["year"]) < 2012]}.items():
        (folder / f"{name}.crate").write_bytes(build(paths))


def _history(found, file):
    """Six past sessions and one going on now, in the parts of Serato's history the app reads."""
    file.parent.mkdir(parents=True, exist_ok=True)
    con, pick, now = sqlite3.connect(file), random.Random(3), int(time.time())
    con.execute("create table history_session (id integer primary key, start_time integer, end_time integer)")
    con.execute("create table history_entry (id integer primary key autoincrement, session_id integer, portable_id text, name text, artist text,"
                " bpm real, key text, deck text, played integer, start_time integer, end_time integer)")
    often = [s for s in found if s["n"] % 2 == 0]
    for n in range(1, 8):
        going, at = n == 7, now - 420 if n == 7 else now - (8 - n) * 7 * 86400
        chosen = pick.sample(often, min(len(often), 4 if going else 14))
        con.execute("insert into history_session values (?,?,?)", (n, at, -1 if going else at + 3000))
        for i, s in enumerate(sorted(chosen, key=lambda s: s["bpm"])):
            start, last = at + i * 130, going and i >= len(chosen) - 2
            con.execute("insert into history_entry (session_id, portable_id, name, artist, bpm, key, deck, played, start_time, end_time)"
                        " values (?,?,?,?,?,?,?,?,?,?)",
                        (n, s["path"].lstrip("/"), s["title"], s["artist"], s["bpm"], s["key"], str(i % 2 + 1),
                         int(not (going and i == len(chosen) - 1)), start, -1 if last else start + 140))
    con.commit(); con.close()


def places(folder):
    """The environment that points Phrase Pilot at the library in `folder`."""
    return {"PHRASE_PILOT_SERATO": str(folder / "_Serato_"), "PHRASE_PILOT_HISTORY": str(folder / "history.sqlite"),
            "PHRASE_PILOT_DATA": str(folder / "data")}


def make(folder, count=48, seconds=None):
    """Makes the library in `folder` and returns the environment that points Phrase Pilot at it."""
    folder = Path(folder).expanduser().resolve()
    if folder.exists() and any(folder.iterdir()):
        raise ValueError(f"{folder} isn’t empty. Name a new folder.")
    with ProcessPoolExecutor() as pool:
        found = list(pool.map(_song, [(s, folder / "Music") for s in songs(count, seconds)]))
    import soundfile as sf
    extra = {**songs(count + 1, seconds)[-1], "title": "Voice Memo Idea", "seconds": 40.0, "path": str(folder / "Music/Voice Memo Idea.wav")}
    sf.write(extra["path"], _sound({**extra, "bars": 16})[: 40 * RATE], RATE)
    found.append(extra)
    serato = folder / "_Serato_"
    _database(found, serato)
    _crates(found[:-1], serato / "Subcrates")
    _history(found[:-1], folder / "history.sqlite")
    return places(folder)


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    try:
        where = make(sys.argv[1])
    except ValueError as e:
        sys.exit(str(e))
    print("Made. Start the app on it from phrase-pilot-app/ with:\n")
    print(" \\\n".join(f'{k}="{v}"' for k, v in where.items()) + " \\\nnpm run tauri dev")
