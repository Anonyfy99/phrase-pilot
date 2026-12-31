"""Cues for a whole set at once, on copies only."""
import io
import json
import shutil
import unittest
from pathlib import Path
from unittest import mock

import bridge
from dj_app import serato_write as w
from tests.test_phrase_pilot import Writing, songs


class WholeSet(unittest.TestCase):
    setUp_copies = Writing.setUp

    def setUp(self):
        self.setUp_copies()
        self.files = [str(shutil.copy2(p, self.dir / p.name)) for p in songs(False, 5) + songs(True, 2)]
        broken = self.dir / "broken.mp3"; broken.write_bytes(b"not a song" * 500)
        self.all = [*self.files, str(broken), "/gone.mp3"]
        rows = [{"path": f, "local": f, "status": "missing" if f == "/gone.mp3" else "ok"} for f in self.all]
        for name, value in (("load_tracks", lambda: rows), ("APP_CUES", self.dir / "r/cues.json")):
            p = mock.patch.object(bridge, name, value); p.start(); self.addCleanup(p.stop)

    def ask(self, job, **ask):
        with mock.patch("sys.stdin", io.StringIO(json.dumps(ask))):
            return job()

    def test_suggest_add_and_undo_together(self):
        before = {f: Path(f).read_bytes() for f in self.all[:-1]}
        found = self.ask(bridge.analyze_many, paths=self.all)
        self.assertNotIn("/gone.mp3", found)
        self.assertTrue(found[self.all[-2]]["error"])
        good = [f for f in self.files if found[f]["analysis"]]
        self.assertGreater(len(good), 3)
        self.assertEqual(set(json.loads(bridge.APP_CUES.read_text())), set(good))
        self.assertEqual({f: Path(f).read_bytes() for f in before}, before)  # suggesting changes nothing
        first = {r["path"]: r for r in self.ask(bridge.cue_state, paths=self.all)}
        self.assertEqual(first["/gone.mp3"]["problem"], "File missing")

        todo = [{"path": f, "cues": [["START", 12345]]} for f in [*good, self.all[-2], "/gone.mp3"]]
        done = {r["path"]: r["error"] for r in self.ask(bridge.write_many, songs=todo, batch=77)}
        self.assertEqual([f for f, e in done.items() if not e], good)  # one bad song doesn't stop the rest
        now = {r["path"]: r for r in self.ask(bridge.cue_state, paths=good)}
        for f in good:
            self.assertEqual((now[f]["added"], now[f]["batch"]), (True, "77"))
            self.assertEqual([c for c in now[f]["existing"] if c["ms"] != 12345], first[f]["existing"])
        self.assertTrue(all(r["error"] for r in self.ask(bridge.write_many, songs=todo[:2], batch=78)))  # never twice

        self.assertTrue(all(not r["error"] for r in self.ask(bridge.undo_many, paths=good)))
        self.assertEqual({f: Path(f).read_bytes() for f in before}, before)

    def test_nothing_happens_while_serato_is_open(self):
        before = Path(self.files[0]).read_bytes()
        with mock.patch.object(w, "serato_running", lambda: True):
            for job, ask in ((bridge.write_many, {"songs": [{"path": self.files[0], "cues": [["START", 1000]]}], "batch": 1}),
                             (bridge.undo_many, {"paths": self.files[:1]}), (bridge.analyze_many, {"paths": self.files[:1]})):
                with self.assertRaisesRegex(ValueError, "Quit Serato"):
                    self.ask(job, **ask)
        self.assertEqual(Path(self.files[0]).read_bytes(), before)


if __name__ == "__main__":
    unittest.main()
