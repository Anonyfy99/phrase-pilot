"""What Serato DJ is playing, read from its live history database. Never writes to it.

Serato adds a history row when a track is loaded on a deck and fills in end_time when it leaves the deck.
Standard library only, because the app calls this every few seconds.
"""
import os
import sqlite3
from pathlib import Path

DB = Path.home() / "Library/Application Support/Serato/Library/master.sqlite"
TEST_DB = os.environ.get("PHRASE_PILOT_TEST_HISTORY")  # for testing without Serato


def _connect(db):
    try:
        con = sqlite3.connect(f"file:{db}?mode=ro", uri=True, timeout=1)
        con.execute("select 1 from history_session limit 1")
        return con
    except sqlite3.OperationalError:
        if Path(f"{db}-wal").exists():
            raise
        # nothing has it open, so there is no write-ahead log to read alongside
        return sqlite3.connect(f"file:{db}?immutable=1", uri=True, timeout=1)


def now_playing(db=None, running=None):
    """{"running", "decks": [newest first: {id, path, title, artist, bpm, key, deck, started, played}], "played": [paths]}"""
    db = db or TEST_DB or DB
    if running is None:
        from .serato_write import serato_running
        running = bool(TEST_DB) or serato_running()
    if not running:
        return {"running": False, "decks": [], "played": []}
    if not Path(db).exists():
        raise ValueError("Couldn’t find Serato’s play history. This needs Serato DJ 5 or later.")
    con = _connect(db)
    try:
        con.row_factory = sqlite3.Row
        rows = con.execute(
            "select id, portable_id, name, artist, bpm, key, deck, start_time, end_time, played from history_entry"
            " where session_id = (select max(id) from history_session where end_time is null or end_time <= 0"
            "                     or id = (select max(id) from history_session))"
            " order by start_time desc, id desc").fetchall()
    finally:
        con.close()
    decks, seen = [], set()
    for r in rows:
        if r["deck"] in seen:
            continue
        seen.add(r["deck"])  # only the latest track on each deck can still be on it
        if (r["end_time"] or 0) <= 0:
            decks.append({"id": r["id"], "path": "/" + r["portable_id"].lstrip("/"), "title": r["name"],
                          "artist": r["artist"], "bpm": r["bpm"] or 0, "key": r["key"] or "", "deck": r["deck"],
                          "started": r["start_time"], "played": bool(r["played"])})
    return {"running": True, "decks": decks,
            "played": sorted({"/" + r["portable_id"].lstrip("/") for r in rows if r["played"]})}
