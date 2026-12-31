"""Damaged files and first-run problems, in temporary folders only."""
import io
import json
import os
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import bridge
from dj_app import camelot, energy, recommend, sets
from dj_app import serato_write as w
from dj_app.places import SERATO

BROKEN = ('{"a":', "", "[1, 2]", "null", '{"/a.mp3": 5}', "\x00\x01")
ENTRY = {"backup": "/x/a.mp3", "sha": "1", "added": [{"pad": 3, "ms": 5, "name": "START"}], "batch": "7"}


class Temp(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.dir)

    def patch(self, target, name, value):
        p = mock.patch.object(target, name, value); p.start(); self.addCleanup(p.stop)


class Caches(Temp):
    def test_damaged_caches_never_stop_the_library(self):
        whole = bridge.library()
        cues, scan = self.dir / "cues.json", self.dir / "scan.json"
        self.patch(bridge, "APP_CUES", cues); self.patch(energy, "CACHE", scan)
        for text in BROKEN:
            with self.subTest(text):
                cues.write_text(text); scan.write_text(text)
                self.assertEqual(len(bridge.library()["tracks"]), len(whole["tracks"]))
        bridge.save_analyses({"/b.mp3": {"v": 2}})  # and it's made again
        self.assertEqual(json.loads(cues.read_text()), {"/b.mp3": {"v": 2}})

    def test_samples_have_no_energy_and_do_not_shift_the_rest(self):
        songs = {f"/m/{i}.mp3": {"at": [1, 1], "sound": [i, i, i]} for i in range(20)}
        extra = {f"/m/_Serato_/Imported/S/{i}.mp3": {"at": [1, 1], "sound": [99, 99, 99]} for i in range(9)}
        self.assertEqual(energy.levels({**songs, **extra}), energy.levels(songs))


class UndoList(Temp):
    def setUp(self):
        super().setUp()
        self.patch(w, "BACKUPS", self.dir); self.patch(w, "LOG", self.dir / "log.json")
        self.copy = self.dir / "log-copy.json"

    def test_either_copy_is_enough(self):
        w._save_log({"/a.mp3": ENTRY})
        for bad in (w.LOG, self.copy):
            for text in (*BROKEN[:3], BROKEN[5], None):
                with self.subTest(file=bad.name, text=text):
                    if text is None:
                        bad.unlink()
                    else:
                        bad.write_text(text)
                    self.assertTrue(w.can_undo("/a.mp3"))
                    w.protect_log()
                    self.assertEqual((json.loads(w.LOG.read_text()), json.loads(self.copy.read_text())), ({"/a.mp3": ENTRY},) * 2)
        self.assertTrue(list(self.dir.glob("log*-damaged-*.json")))  # set aside, not lost

    def test_an_older_log_gets_its_copy(self):
        w.LOG.write_text(json.dumps({"/a.mp3": ENTRY}))
        w.protect_log()
        self.assertEqual(json.loads(self.copy.read_text()), {"/a.mp3": ENTRY})

    def test_both_damaged_refuses_rather_than_forgetting(self):
        w.LOG.write_text("{"); self.copy.write_text("{")
        w.protect_log()
        self.patch(w, "serato_running", lambda: False)
        for job in (lambda: w.write("/a.mp3", [["START", 5]]), lambda: w.undo("/a.mp3"), w.tidy, w.backup_use):
            with self.assertRaisesRegex(ValueError, "damaged"):
                job()
        self.assertEqual((w.LOG.read_text(), self.copy.read_text()), ("{", "{"))
        song = next(t["path"] for t in bridge.load_tracks() if t["status"] == "ok")
        d = bridge.detail(song)  # the song still opens
        self.assertTrue(d["matches"]); self.assertFalse(d["can_undo"]); self.assertIn("damaged", d["tag_error"])

    def test_only_unneeded_backups_are_cleared(self):
        day = self.dir / "2026-01-01"; day.mkdir()
        for n in ("needed", "spare"):
            (day / f"{n}.mp3").write_bytes(b"x" * 1000)
        (day / "notes.txt").write_text("not a backup")
        w._save_log({"/a.mp3": {**ENTRY, "backup": str(day / "needed.mp3")}})
        self.assertEqual([w.backup_use()[k] for k in ("spare", "spare_bytes")], [1, 1000])
        real = w.subprocess.run
        moved = []
        def run(cmd, **k):
            if cmd[0] != "/usr/bin/trash":
                return real(cmd, **k)
            moved.extend(cmd[1:]); [os.unlink(p) for p in cmd[1:]]
            return mock.Mock(returncode=0)
        with mock.patch.object(w.subprocess, "run", run):
            self.assertEqual(w.tidy()["spare"], 0)
        self.assertEqual([Path(p).name for p in moved], ["spare.mp3"])
        self.assertTrue((day / "needed.mp3").exists())


class FirstRun(Temp):
    def test_plain_words_when_the_library_cannot_be_read(self):
        f = self.dir / "database V2"
        with self.assertRaisesRegex(ValueError, "no Serato library"):
            recommend.load_tracks(f)
        for data in (b"", b"junk" * 50, recommend.DEFAULT_DB.read_bytes()[:5000]):
            f.write_bytes(data)
            with self.assertRaisesRegex(ValueError, "incomplete or damaged"):
                recommend.load_tracks(f)

    def test_one_damaged_crate_does_not_hide_the_others(self):
        self.patch(recommend, "DEFAULT_DB", self.dir / "database V2")
        (self.dir / "Subcrates").mkdir()
        good = next((SERATO / "Subcrates").glob("*.crate"))
        shutil.copy(good, self.dir / "Subcrates/Good.crate")
        (self.dir / "Subcrates/Bad.crate").write_bytes(b"junk" * 9)
        damaged = []
        self.assertEqual((list(bridge.load_crates(damaged)), damaged), (["Good"], ["Bad"]))

    def test_unreadable_audio_is_said_plainly(self):
        f = self.dir / "x.mp3"; f.write_bytes(b"not a song" * 500)
        self.patch(bridge, "load_tracks", lambda: [{"path": str(f), "local": str(f)}])
        with self.assertRaisesRegex(ValueError, "^The audio can’t be read"):
            bridge.media(str(f))


class Rules(Temp):
    def test_a_very_large_set_is_saved(self):
        self.patch(sets, "FOLDER", self.dir)
        item = {"path": "/a/" + "x" * 150, "title": "é" * 40, "artist": "b" * 40, "note": ""}
        s = {"id": "abcd-1234", "name": "Big", "created": 1, "seconds": 90, "items": [item] * 10000}
        with mock.patch("sys.stdin", io.StringIO(json.dumps(s))):
            bridge.save_set()
        self.assertEqual(sets.load()["sets"], [s])

    def test_same_mixing_rules_as_the_app(self):
        rules = json.loads((Path(__file__).parent.parent / "phrase-pilot-app/tests/mixing-rules.json").read_text())
        fit = lambda x: "good" if x >= 0.85 else "ok" if x else "bad"
        for a, b, want in rules["keys"]:
            self.assertEqual(fit(camelot.key_score(camelot.parse_key(a), camelot.parse_key(b))), want, (a, b))
        for a, b, times, gap, _ in rules["tempos"]:
            got = recommend.tempo_gap(a, b)
            self.assertAlmostEqual(got[0], gap, 3); self.assertEqual(got[1], times, (a, b))


if __name__ == "__main__":
    unittest.main()
