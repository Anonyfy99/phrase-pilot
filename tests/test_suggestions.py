"""Suggestions, duplicate matching, play history and your own marks, on made-up songs."""
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from dj_app import marks, now_playing, sets
from dj_app.recommend import recommend
from dj_app.songs import group_copies, song_id, version_label


def track(name, bpm=100.0, camelot=(8, "A"), artist="X", folder="m"):
    return {"path": f"/{folder}/{name}.mp3", "title": name, "artist": artist, "bpm": bpm, "camelot": camelot}


class Copies(unittest.TestCase):
    def same(self, a, b):
        return song_id(*a) == song_id(*b)

    def test_same_song(self):
        self.assertTrue(self.same(("Marigold (feat. Tunde)", "Kite Prince/Tunde"), ("Marigold", "Kite prince")))
        self.assertTrue(self.same(("Dayo - ELEVATOR (Official Video) ft. Mika", ""), ("ELEVATOR", "Dayo/Mika Keys")))
        self.assertTrue(self.same(("Halo (Clean)", "Beyoncé"), ("Halo (Dirty)", "Beyonce")))

    def test_different_songs(self):
        self.assertFalse(self.same(("Alone", "Barno Bay"), ("Alone", "Neon Harbour")))
        self.assertFalse(self.same(("Alone", "Barno Bay"), ("Alone (Kemix Remix)", "Barno Bay")))

    def test_other_alphabets(self):
        titles = (("Белая ночь", "Весна"), ("Синий поезд", "Весна"), ("푸른 밤", "하늘"), ("하얀 길", "하늘"), ("夜の道", "空"), ("朝の道", "空"))
        self.assertEqual(len({song_id(*t) for t in titles}), len(titles))
        self.assertTrue(self.same(("Белая ночь (Clean)", "Весна"), ("Белая Ночь", "весна")))

    def test_labels_do_not_hide_a_remix(self):
        self.assertTrue(self.same(("Halo (Kemix Remix Clean)", "X"), ("Halo (Kemix Remix)", "X")))
        self.assertTrue(self.same(("Halo (Kemix Remix Radio Edit)", "X"), ("Halo (Kemix Extended Remix)", "X")))
        for other in ("Halo (Kemix Remix Clean)", "Halo (Radio Live)", "Halo (Acoustic) (Clean)", "Halo (Kemix Edit)"):
            self.assertFalse(self.same((other, "X"), ("Halo", "X")), other)
        for same in ("Halo (Radio Edit)", "Halo (Extended Mix)", "Halo (Original Mix)", "Halo (Clean Version)", "Halo (Intro Clean)"):
            self.assertTrue(self.same((same, "X"), ("Halo", "X")), same)

    def test_clean_and_dirty_and_tempo_stay_apart(self):
        a = group_copies([track("Halo (Clean)"), track("Halo (Dirty)"), track("Halo"), track("Halo", 128.0, folder="n"),
                          track("Halo", 50.0, folder="o")])
        self.assertEqual(len({t["song"] for t in a}), 4)  # the half-time tag is the same recording as the plain one
        self.assertEqual(a[2]["song"], a[4]["song"])


    def test_version_labels(self):
        for names, want in ((("Halo (Clean)",), "clean"), (("Halo (Clean) - 8A - 100",), "clean"), (("Halo", "x---halo--clean-.mp3"), "clean"),
                            (("Marigold (Night) DJ Intro - Dirty",), "dirty"), (("Beamer DJ Intro - Dirty 3A 97",), "dirty"),
                            (("Halo [Explicit]",), "dirty"), (("Halo (Clean)", "Halo (Dirty).mp3"), "dirty"), (("Kite (Intro) Dirty)",), "dirty"),
                            (("Dirty Wine (feat. Ty)",), ""), (("So Fresh, So Clean",), ""), (("Artist - Clean Up",), ""),
                            (("Rather Be (feat. Clean Bandit)",), ""), (("Halo (Clean Bandit Remix)",), ""), (("Halo (Not Clean)",), "")):
            self.assertEqual(version_label(*names), want, names)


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

    def test_songs_you_play_often_get_a_small_lift(self):
        base = {t["title"]: t["base"] for t in self.t}
        clash = [m["track"]["title"] for m in recommend(self.t[0], self.t, {}, plays={base["Clash"]: 8})]
        self.assertLess(clash.index("Clash"), clash.index("Crate"))  # otherwise equal
        self.assertLess(clash.index("Clash"), clash.index("Far"))
        far = [m["track"]["title"] for m in recommend(self.t[0], self.t, {}, plays={base["Far"]: 500})]
        self.assertLess(far.index("Clash"), far.index("Far"))  # never beats a tempo that doesn't fit


class History(unittest.TestCase):
    def test_counts_sessions_and_what_came_next(self):
        with tempfile.TemporaryDirectory() as d:
            db = Path(d) / "h.sqlite"
            con = sqlite3.connect(db)
            con.execute("create table history_session (id integer)")
            con.execute("create table history_entry (id integer primary key, session_id, portable_id, start_time, end_time, played)")
            for row in ((1, "a.mp3", 0, 100, 1), (1, "b.mp3", 90, 200, 1), (1, "a.mp3", 190, 300, 1), (2, "a.mp3", 1000, 1100, 1),
                        (2, "skip.mp3", 1090, 1100, 1), (2, "b.mp3", 1100, 0, 1), (2, "c.mp3", 1200, 1300, 0), (3, "c.mp3", 5000, 5100, 1)):
                con.execute("insert into history_entry (session_id, portable_id, start_time, end_time, played) values (?,?,?,?,?)", row)
            con.commit(); con.close()
            plays, after = now_playing.history(db)
            self.assertEqual({p: len(s) for p, s in plays.items()}, {"/a.mp3": 2, "/b.mp3": 2, "/c.mp3": 1})  # skipped and unplayed don't count
            self.assertEqual(len(after["/a.mp3"]["/b.mp3"]), 2)
            self.assertNotIn("/c.mp3", after["/b.mp3"])  # a new session starts fresh
            self.assertEqual(now_playing.history(Path(d) / "none.sqlite")[0], {})
            (Path(d) / "bad.sqlite").write_text("not a database, but long enough to look at")
            self.assertEqual(now_playing.history(Path(d) / "bad.sqlite")[0], {})


class Marks(unittest.TestCase):
    def test_saved_changed_removed_and_damaged(self):
        with tempfile.TemporaryDirectory() as d, mock.patch.object(sets, "FOLDER", Path(d)):
            self.assertEqual(marks.load(), {})
            marks.save(["/a"], energy=8); marks.save(["/a"], label="clean"); marks.save(["/b"], label="dirty")
            self.assertEqual(marks.load(), {"/a": {"energy": 8, "label": "clean"}, "/b": {"label": "dirty"}})
            marks.save(["/a"], energy=None); marks.save(["/b"], label=None)
            self.assertEqual(marks.load(), {"/a": {"label": "clean"}})
            for bad in ({"energy": 11}, {"energy": "8"}, {"label": "maybe"}, {"title": "x"}):
                with self.assertRaises(ValueError):
                    marks.save(["/a"], **bad)
            self.assertEqual(sets.load(), {"sets": [], "unreadable": []})  # not mistaken for a set
            (Path(d) / "mine/songs.json").write_text('{"/a": ')
            marks.save(["/c"], energy=3)
            self.assertEqual(marks.load(), {"/c": {"energy": 3}})
            self.assertEqual(len(list(Path(d).glob("mine/songs-damaged-*.json"))), 1)


if __name__ == "__main__":
    unittest.main()
