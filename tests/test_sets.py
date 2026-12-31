"""Saving sets and adding them to Serato, in temporary folders only. Your crates are read, never written."""
import hashlib
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import bridge
from dj_app import recommend, serato_crate, sets
from dj_app.places import SERATO

REAL = SERATO / "Subcrates"


def hashes(folder):
    return {f.name: hashlib.sha256(f.read_bytes()).hexdigest() for f in folder.iterdir()}


class Temp(unittest.TestCase):
    def setUp(self):
        self.dir = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.dir)
        for target, name, value in ((sets, "FOLDER", self.dir / "sets"), (serato_crate, "serato_running", lambda: False)):
            p = mock.patch.object(target, name, value); p.start(); self.addCleanup(p.stop)


class Sets(Temp):
    def test_save_load_delete(self):
        s = {"id": "abcd-1234", "name": "Friday 🎉", "created": 5, "seconds": 90,
             "items": [{"path": "/a.mp3", "title": "A", "artist": "é", "note": "cut on the 1"}]}
        sets.save(s)
        self.assertEqual(sets.load(), {"sets": [s], "unreadable": []})
        (sets.FOLDER / "broken.json").write_text("{")
        self.assertEqual(sets.load(), {"sets": [s], "unreadable": ["broken.json"]})
        sets.delete(s["id"])
        self.assertEqual(sets.load()["sets"], [])
        self.assertEqual(len(list((sets.FOLDER / "deleted").iterdir())), 1)
        parts = {**s, "sections": [{"id": "s1", "name": "Warm-up"}, {"id": "s2", "name": "Peak"}],
                 "items": [{**s["items"][0], "path": "/2", "section": "s2", "lock": True}, {**s["items"][0], "path": "/1", "section": "s1"},
                           {**s["items"][0], "path": "/0", "section": "gone"}]}
        sets.save(parts)
        got = sets.load()["sets"][0]
        self.assertEqual([(i["path"], i.get("section"), i.get("lock")) for i in got["items"]], [("/0", None, None), ("/1", "s1", None), ("/2", "s2", True)])
        self.assertEqual(got["sections"], parts["sections"])
        for bad in ("../../x", "", "a/b-123456"):
            with self.assertRaises(ValueError):
                sets.save({**s, "id": bad})


class Crates(Temp):
    def setUp(self):
        super().setUp()
        self.crates = self.dir / "Subcrates"
        shutil.copytree(REAL, self.crates)

    def test_same_bytes_as_serato(self):
        """Every track list Serato wrote is reproduced exactly from the paths the app uses."""
        for name, paths in bridge.load_crates().items():
            theirs = (REAL / f"{name.replace(' / ', '%%')}.crate").read_bytes()
            ours = serato_crate.build(paths)
            if paths:
                self.assertEqual(theirs[theirs.index(b"otrk"):], ours[ours.index(b"otrk"):], name)

    def test_export_adds_one_file_and_touches_nothing(self):
        paths = [t["path"] for t in recommend.load_tracks()][:200][::-1]
        before = hashes(self.crates)
        self.assertEqual(serato_crate.export("Friday / college: night", paths, self.crates), "Friday college night")
        self.assertEqual(serato_crate.export("friday college NIGHT", paths, self.crates), "friday college NIGHT (2)")
        self.assertEqual(serato_crate.export("afro", paths, self.crates), "afro (2)")
        after = hashes(self.crates)
        self.assertEqual({k: after[k] for k in before}, before)
        self.assertEqual(len(after), len(before) + 3)
        from serato_tools.crate import Crate
        got = Crate(self.crates / "Friday college night.crate").get_track_relpaths()
        self.assertEqual(["/" + str(p) for p in got], paths)

    def test_refusals_write_nothing(self):
        before = hashes(self.crates)
        with mock.patch.object(serato_crate, "serato_running", lambda: True), self.assertRaisesRegex(ValueError, "Quit Serato"):
            serato_crate.export("x", ["/a.mp3"], self.crates)
        for name, paths, why in (("x", [], "no songs"), (" / ", ["/a.mp3"], "name"), ("x", ["/Volumes/U/a.mp3"], "external")):
            with self.assertRaisesRegex(ValueError, why):
                serato_crate.export(name, paths, self.crates)
        for version, why in (("x", "version"), (serato_crate.VERSION, "did not read back")):  # a crate that can't be read, and one without its song
            with mock.patch.object(serato_crate, "build", lambda p, v=version: serato_crate._tag("vrsn", v)), self.assertRaisesRegex(Exception, why):
                serato_crate.export("x", ["/a.mp3"], self.crates)
        self.assertEqual(hashes(self.crates), before)

    def test_bridge_skips_songs_that_left_the_library(self):
        path = recommend.load_tracks()[0]["path"]
        sets.save({"id": "abcd-1234", "name": "Mix test", "created": 5, "seconds": 90, "items": [
            {"path": "/gone.mp3", "title": "Gone"}, {"path": path, "title": "Here"}]})
        db = self.dir / "database V2"
        shutil.copy(recommend.DEFAULT_DB, db)
        with mock.patch.object(recommend, "DEFAULT_DB", db):
            self.assertEqual(bridge.export_set("abcd-1234"), {"name": "Mix test", "count": 1, "skipped": ["Gone"]})
        self.assertTrue((self.crates / "Mix test.crate").exists())


if __name__ == "__main__":
    unittest.main()
