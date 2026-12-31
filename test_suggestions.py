"""Suggestions and duplicate matching, on made-up songs."""
import unittest

from dj_app.recommend import recommend
from dj_app.songs import group_copies, song_id


def track(name, bpm=100.0, camelot=(8, "A"), artist="X", folder="m"):
    return {"path": f"/{folder}/{name}.mp3", "title": name, "artist": artist, "bpm": bpm, "camelot": camelot}


class Copies(unittest.TestCase):
    def same(self, a, b):
        return song_id(*a)[0] == song_id(*b)[0]

    def test_same_song(self):
        self.assertTrue(self.same(("Marigold (feat. Tunde)", "Kite Prince/Tunde"), ("Marigold", "Kite prince")))
        self.assertTrue(self.same(("Dayo - ELEVATOR (Official Video) ft. Mika", ""), ("ELEVATOR", "Dayo/Mika Keys")))
        self.assertTrue(self.same(("Halo (Clean)", "Beyoncé"), ("Halo (Dirty)", "Beyonce")))

    def test_different_songs(self):
        self.assertFalse(self.same(("Alone", "Barno Bay"), ("Alone", "Neon Harbour")))
        self.assertFalse(self.same(("Alone", "Barno Bay"), ("Alone (Kemix Remix)", "Barno Bay")))

    def test_clean_and_dirty_and_tempo_stay_apart(self):
        a = group_copies([track("Halo (Clean)"), track("Halo (Dirty)"), track("Halo"), track("Halo", 128.0, folder="n"),
                          track("Halo", 50.0, folder="o")])
        self.assertEqual(len({t["song"] for t in a}), 4)  # the half-time tag is the same recording as the plain one
        self.assertEqual(a[2]["song"], a[4]["song"])


class Ranking(unittest.TestCase):
    def setUp(self):
        self.t = group_copies([
            track("Seed"), track("Seed", folder="copy"), track("Clash", 101.0, (2, "B"), folder="a"),
            track("Crate", 101.0, (2, "B"), folder="b"), track("Half", 50.0, folder="c"),
            track("Far", 150.0, folder="d"), track("Untagged", 0.0, None, folder="e")])
        self.crates = {"Party": ["/m/Seed.mp3", "/b/Crate.mp3"]}

    def run_it(self, **k):
        return {m["track"]["title"]: m for m in recommend(self.t[0], self.t, self.crates, **k)}

    def test_order_and_reasons(self):
        r = self.run_it()
        self.assertEqual(next(iter(r)), "Crate")
        self.assertEqual(r["Crate"]["reasons"], ["Same crate: Party", "Key clash"])
        self.assertIn("Clash", r)  # a clash is ranked lower, never hidden
        self.assertNotIn("Seed", r)
        self.assertEqual((r["Half"]["difficulty"], r["Half"]["reasons"]), ("Easy blend", ["Half time", "Same key"]))
        self.assertEqual((r["Clash"]["difficulty"], r["Far"]["difficulty"], r["Untagged"]["difficulty"]),
                         ("Quick cut", "Hard switch", "Tempo unknown"))

    def test_played_versions_are_left_out(self):
        self.assertNotIn("Crate", self.run_it(played={self.t[3]["base"]}))

    def test_energy_modes(self):
        energy = {"/m/Seed.mp3": 5, "/a/Clash.mp3": 8, "/b/Crate.mp3": 5, "/c/Half.mp3": 2}
        self.assertEqual(set(self.run_it(energy=energy, mode="hold")), {"Crate"})
        self.assertEqual(set(self.run_it(energy=energy, mode="lift")), {"Clash"})
        self.assertEqual(set(self.run_it(energy=energy, mode="cool")), {"Half"})
        self.assertIn("Energy 5 to 8", self.run_it(energy=energy)["Clash"]["reasons"])


if __name__ == "__main__":
    unittest.main()
