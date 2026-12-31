"""What Serato DJ is playing, read from its live history database. Never writes to it.

Serato adds a history row when a track is loaded on a deck and fills in end_time when it leaves the deck.
Standard library only, because the app calls this every few seconds.
"""
import os
import sqlite3
from collections import defaultdict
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


def history(db=None):
    """(plays, after): {path: sessions it was played in} and {path: {path that followed: sessions}}.

    A play counts once a session and only when it stayed on the deck for 45 seconds. Empty when Serato keeps no
    history here: suggestions work without it.
    """
    db = db or TEST_DB or DB
    plays, after = defaultdict(set), defaultdict(lambda: defaultdict(set))
    if not Path(db).exists():
        return plays, after
    try:
        con = _connect(db)
        try:
            rows = con.execute("select session_id, portable_id, start_time, end_time from history_entry where played = 1"
                               " order by session_id, start_time, id").fetchall()
        finally:
            con.close()
    except sqlite3.Error:
        return plays, after
    last = None
    for session, path, start, end in rows:
        if (end or 0) > 0 and end - start < 45:
            continue
        path = "/" + path.lstrip("/")
        plays[path].add(session)
        if last and last[0] == session and last[1] != path and 20 < start - last[2] < 600:
            after[last[1]][path].add(session)
        last = (session, path, start)
    return plays, after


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
