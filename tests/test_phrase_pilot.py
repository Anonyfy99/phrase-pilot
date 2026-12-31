"""Tests on copies only: run with .venv/bin/python -m unittest. Your library is read, never written."""
import shutil
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from dj_app import serato_write as w
from dj_app.now_playing import DB, now_playing
from dj_app.recommend import load_tracks


def songs(with_cues, count):
    out = []
    for t in load_tracks():
        p = Path(t["path"])
        if p.exists() and not getattr(p.stat(), "st_flags", 0) & 0x40000000 and t["bpm"] > 60:
            try:
                if w._load(p) and bool(w.read_cues(p)) == with_cues:
                    out.append(p)
            except Exception:
                continue
        if len(out) == count:
            break
    return out


class Writing(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.dir)
        for name, value in (("BACKUPS", self.dir / "b"), ("LOG", self.dir / "b/log.json")):
            p = mock.patch.object(w, name, value); p.start(); self.addCleanup(p.stop)
        p = mock.patch.object(w, "serato_running", lambda: False); p.start(); self.addCleanup(p.stop)

    def copy(self, src):
        return str(shutil.copy2(src, self.dir / src.name))

    def test_write_and_undo_many(self):
        for src in songs(False, 25) + songs(True, 25):
            with self.subTest(src.name):
                f = self.copy(src)
                original, before = Path(f).read_bytes(), w.read_cues(f)
                if len(before) > 6:
                    continue
                w.write(f, [["START", 12345], ["MIX OUT", 98765]])
                after = w.read_cues(f)
                self.assertEqual([c for c in after if c["ms"] not in (12345, 98765)], before)
                self.assertEqual(len(after), len(before) + 2)
                self.assertEqual(w._audio(f), w._audio(src))
                self.assertEqual(w._others(f), w._others(src))
                w.undo(f)
                self.assertEqual(Path(f).read_bytes(), original)
                self.assertEqual(list(self.dir.glob(".phrasepilot*")), [])

    def test_undo_after_serato_changed_file(self):
        f = self.copy(songs(True, 1)[0])
        before = w.read_cues(f)
        w.write(f, [["START", 12345]])
        w.add_cues(f, [("MINE", 54321)])
        w.undo(f)
        self.assertEqual([c for c in w.read_cues(f) if c["name"] != "MINE"], before)
        self.assertIn("MINE", [c["name"] for c in w.read_cues(f)])

    def test_refusals_leave_song_alone(self):
        f = self.copy(songs(False, 1)[0])
        original = Path(f).read_bytes()
        with mock.patch.object(w, "serato_running", lambda: True), self.assertRaisesRegex(ValueError, "Quit Serato"):
            w.write(f, [["START", 1000]])
        with self.assertRaisesRegex(ValueError, "Pick fewer"):
            w.write(f, [[str(i), i * 1000] for i in range(9)])
        with mock.patch.object(w, "_audio", side_effect=[1, 2]), self.assertRaisesRegex(RuntimeError, "audio"):
            w.write(f, [["START", 1000]])
        self.assertEqual(Path(f).read_bytes(), original)
        w.write(f, [["START", 1000]])
        with self.assertRaisesRegex(ValueError, "Undo those first"):
            w.write(f, [["DROP", 5000]])


class NowPlaying(unittest.TestCase):
    def test_decks_while_serato_writes(self):
        d = Path(tempfile.mkdtemp()); self.addCleanup(shutil.rmtree, d)
        db = d / "m.sqlite"
        shutil.copy(DB, db)
        con = sqlite3.connect(db)
        for table in ("history_session", "history_entry"):
            con.execute(f"update {table} set end_time = start_time + 100 where end_time is null or end_time <= 0")  # noqa: S608
        con.commit(); con.close()
        self.assertEqual(now_playing(db, True)["decks"], [])  # the last session has ended
        self.assertFalse(now_playing(db, False)["running"])
        con = sqlite3.connect(db)  # stays open, as Serato would
        for name in [r[0] for r in con.execute("select name from sqlite_master where type='trigger'")]:
            con.execute(f'drop trigger "{name}"')
        con.execute("insert into history_session(id, start_time, end_time) values (9999, 100, -1)")
        add = "insert into history_entry(portable_id,name,deck,played,start_time,end_time,session_id) values(?,?,?,?,?,?,9999)"
        con.execute(add, ("Users/a/old.mp3", "old", "1", 1, 100, 200))
        con.execute(add, ("Users/a/one.mp3", "one", "1", 1, 200, -1))
        con.execute(add, ("Users/a/two.mp3", "two", "2", 0, 300, -1))
        con.commit()
        con.execute("begin immediate")  # reading must work mid-write
        s = now_playing(db, True)
        self.assertEqual([(x["title"], x["deck"], x["played"]) for x in s["decks"]], [("two", "2", False), ("one", "1", True)])
        self.assertEqual(s["played"], ["/Users/a/old.mp3", "/Users/a/one.mp3"])
        con.close()


if __name__ == "__main__":
    unittest.main()
