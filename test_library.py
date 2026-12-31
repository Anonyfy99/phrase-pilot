"""Songs that aren't MP3, and songs that may belong in a crate. Your library is read, never written."""
import unittest

import bridge
from dj_app import belongs


def song(n, artist="Someone", genre="House", bpm=124.0, status="ok", kind="mp3"):
    return {"path": f"/m/{n}.{kind}", "title": f"T{n}", "artist": artist, "genre": genre, "bpm": bpm, "year": "2020",
            "base": f"b{n}", "status": status}


class Belongs(unittest.TestCase):
    def setUp(self):
        self.house = [song(n) for n in range(20)]
        self.rap = [song(n, "Rapper", "Rap", 90.0) for n in range(20, 60)]
        self.tracks = self.house + self.rap
        self.crates = {"H": [t["path"] for t in self.house[:12]], "H / Sub": [self.house[12]["path"]], "Tiny": [self.rap[0]["path"]]}

    def test_finds_the_rest_and_leaves_out_what_is_there(self):
        got = {t["path"] for _, t in belongs.suggest("H", self.tracks, self.crates)}
        self.assertEqual(got, {t["path"] for t in self.house[13:]})

    def test_too_small_or_missing(self):
        self.assertEqual(belongs.suggest("Tiny", self.tracks, self.crates), [])
        self.house[15]["status"] = "missing"
        self.assertNotIn(self.house[15]["path"], {t["path"] for _, t in belongs.suggest("H", self.tracks, self.crates)})


class OtherFormats(unittest.TestCase):
    def test_no_cues_outside_mp3(self):
        self.assertIsNone(bridge.no_cues(song(1)))
        self.assertIsNone(bridge.no_cues(song(1, kind="MP3")))
        self.assertIn("an M4A file", bridge.no_cues(song(1, kind="m4a")))
        self.assertIn("a WAV file", bridge.no_cues(song(1, kind="wav")))

    def test_library_has_them(self):
        kinds = {t["path"].rsplit(".", 1)[1].lower() for t in bridge.load_tracks()}
        self.assertIn("mp3", kinds)
        self.assertTrue(kinds - {"mp3"})


if __name__ == "__main__":
    unittest.main()
