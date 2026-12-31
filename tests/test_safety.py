"""Ways a song could have been damaged, each tried on a copy. All of them were real bugs, found before the first release."""
import errno
import io
import json
import os
import shutil
import sqlite3
import stat
import struct
import unittest
from pathlib import Path
from unittest import mock

from mutagen.id3 import GEOB, ID3
from serato_tools.track_cues_v1 import TrackCuesV1

import bridge
from dj_app import now_playing, recommend, serato_write as w, sets
from tests.test_phrase_pilot import songs
from tests.test_recovery import Temp

CUE = [["START", 12345]]


def add_frame(path, name, body):
    """Put one more tag in a song's ID3v2 tag, byte for byte, as a careless program might have."""
    data = path.read_bytes()
    size = lambda n: bytes((n >> s) & 0x7F for s in (21, 14, 7, 0))
    path.write_bytes(data[:6] + size(sum(b << s for b, s in zip(data[6:10], (21, 14, 7, 0), strict=True)) + 10 + len(body))
                     + name + struct.pack(">L", len(body)) + b"\0\0" + body + data[10:])


def old_tag(*cues):
    """Serato's older cue tag, holding these cues."""
    none = TrackCuesV1.Entry(False, None, False, None, b"\0\x7f\x7f\x7f\x7f\x7f", b"\0\0\0", TrackCuesV1.EntryType.INVALID, 0)
    slots = [TrackCuesV1.Entry(True, ms, False, None, none.field5, b"\xcc\0\0", TrackCuesV1.EntryType.CUE, 0) for ms in cues]
    slots += [none] * (14 - len(slots))
    data = b"\x02\x05" + struct.pack(">I", 14) + b"".join(e._serialize() for e in slots) + TrackCuesV1.Color(b"\xff\xff\xff")._serialize()
    return GEOB(encoding=0, mime="application/octet-stream", filename="", desc="Serato Markers_", data=data)


class Songs(Temp):
    def setUp(self):
        super().setUp()
        self.patch(w, "BACKUPS", self.dir / "b"); self.patch(w, "LOG", self.dir / "b/log.json"); self.patch(w, "serato_running", lambda: False)
        self.song = self.dir / "song.mp3"
        shutil.copy(songs(False, 1)[0], self.song)

    def backups(self):
        return list((self.dir / "b").glob("*/*"))

    def refused(self, why, error=ValueError):
        before = self.song.read_bytes()
        with self.assertRaisesRegex(error, why):
            w.write(str(self.song), CUE)
        self.assertEqual(self.song.read_bytes(), before)
        self.assertEqual((self.backups(), w.written(), list(self.dir.glob(".phrase*"))), ([], {}, []))

    def test_tags_that_cannot_be_read_are_not_lost(self):
        plain = self.song.read_bytes()
        for name, body in ((b"TIT2", b"\x01\xff\xfeD\xd8"), (b"TPE4", b"\x03D\xe9j\xe0"), (b"APIC", b"\x01image/jpeg\0\x03\xff\xfec\0o\0v\0\xff\xd8\xff\xe0J")):
            with self.subTest(name):
                self.song.write_bytes(plain); add_frame(self.song, name, body)
                self.refused("damaged or doubled tag")

    def test_unusual_tags_that_can_be_read_are_fine(self):
        for name, body in ((b"XYZW", b"\0hello"), (b"TCOM", b"\0"), (b"TRCK", b"\x01\xff\xfe"), (b"TXXX", b"\0Empty\0")):
            add_frame(self.song, name, body)
        before = self.song.read_bytes()
        w.write(str(self.song), CUE)
        self.assertEqual(w._frames(self.song)["XYZW"], 1)
        w.undo(str(self.song))
        self.assertEqual(self.song.read_bytes(), before)

    def test_cues_only_in_the_older_tag_are_not_lost(self):
        tags = ID3(self.song, translate=False); tags.add(old_tag(1000, 20000)); tags.save(self.song, v2_version=tags.version[1])
        self.refused("older format")
        tags = ID3(self.song, translate=False); tags.setall("GEOB:Serato Markers_", []); tags.save(self.song, v2_version=tags.version[1])
        w.add_cues(self.song, [("A", 1000), ("B", 20000)])  # now both tags agree, as Serato leaves them
        tags = ID3(self.song, translate=False); tags.add(old_tag(1000, 20000)); tags.save(self.song, v2_version=tags.version[1])
        w.write(str(self.song), CUE)
        self.assertEqual([c["ms"] for c in w.read_cues(self.song)], [1000, 12345, 20000])

    def stop(self, swapped):
        """Write, but have the app stop just before or just after the finished copy takes the song's place."""
        swap = os.replace

        def replace(a, b):
            if Path(b).name != self.song.name:
                return swap(a, b)
            if swapped:
                swap(a, b)
            raise KeyboardInterrupt
        with mock.patch.object(w.os, "replace", replace), self.assertRaises(KeyboardInterrupt):
            w.write(str(self.song), CUE)

    def test_stopped_before_the_swap(self):
        before = self.song.read_bytes()
        self.stop(swapped=False)
        self.assertEqual((self.song.read_bytes(), w.can_undo(str(self.song))), (before, True))
        w.write(str(self.song), CUE)  # it can be tried again at once
        w.undo(str(self.song))
        self.assertEqual((self.song.read_bytes(), w.written()), (before, {}))

    def test_stopped_after_the_swap(self):
        before = self.song.read_bytes()
        self.stop(swapped=True)
        self.assertNotEqual(self.song.read_bytes(), before)
        self.assertEqual((w.can_undo(str(self.song)), w.backup_use()["spare"]), (True, 0))
        w.undo(str(self.song))
        self.assertEqual(self.song.read_bytes(), before)

    def test_undo_list_that_cannot_be_saved(self):
        save, calls = w._save_log, []

        def full(log):
            calls.append(log)
            if len(calls) == 1:
                raise OSError(errno.ENOSPC, "No space left on device")
            save(log)
        with mock.patch.object(w, "_save_log", side_effect=full):
            self.refused("No space", OSError)

    def test_damaged_backup_is_not_put_back(self):
        w.write(str(self.song), CUE)
        audio = w._audio(self.song)
        for hashed in (True, False):  # entries from before the hash was kept have none
            with self.subTest(hashed=hashed):
                log = w.written(); entry = log[str(self.song)]
                if not hashed:
                    del entry["was"]; w._save_log(log)
                backup = Path(entry["backup"]); backup.write_bytes(backup.read_bytes()[:20000])
                w.undo(str(self.song))
                self.assertEqual((w._audio(self.song), w.read_cues(self.song), w.written()), (audio, [], {}))
                w.write(str(self.song), CUE)

    def test_undo_when_the_file_was_replaced(self):
        w.write(str(self.song), CUE)
        shutil.copy(songs(False, 2)[1], self.song)
        tags = ID3(self.song, translate=False); tags.add(old_tag(1000)); tags.save(self.song, v2_version=tags.version[1])
        before = self.song.read_bytes()
        w.undo(str(self.song))
        self.assertEqual((self.song.read_bytes(), w.written()), (before, {}))

    def test_song_without_tags(self):
        data = self.song.read_bytes()
        self.song.write_bytes(data[10 + sum(b << s for b, s in zip(data[6:10], (21, 14, 7, 0), strict=True)):])
        self.refused("no ID3 tag")

    def test_locked_song(self):
        os.chflags(self.song, stat.UF_IMMUTABLE)
        self.addCleanup(lambda: os.chflags(self.song, 0))
        self.refused("locked")
        os.chflags(self.song, 0); self.song.chmod(0o444)
        self.refused("locked")

    def test_link_to_a_song(self):
        link, before = self.dir / "link.mp3", self.song.read_bytes()
        link.symlink_to(self.song)
        w.write(str(link), CUE)
        self.assertTrue(link.is_symlink())
        self.assertEqual(len(w.read_cues(self.song)), 1)
        w.undo(str(link))
        self.assertEqual((link.is_symlink(), self.song.read_bytes()), (True, before))

    def test_tag_at_the_end_is_kept(self):
        end = b"TAG" + b"Another title".ljust(30, b"\0") + b"x" * 95
        with self.song.open("ab") as f:
            f.write(end)
        before = self.song.read_bytes()
        tags = w._frames(self.song)
        w.write(str(self.song), CUE)
        self.assertEqual((self.song.read_bytes()[-128:], w._frames(self.song)), (end, tags))
        w.undo(str(self.song))
        self.assertEqual(self.song.read_bytes(), before)

    def test_longest_name(self):
        long = self.song.rename(self.dir / ("ñ" * 120 + "x" * 100 + ".mp3"))
        w.write(str(long), CUE)
        w.undo(str(long))

    def test_serato_opens_halfway_through_a_set(self):
        paths = [str(self.song), str(self.dir / "b.mp3")]
        shutil.copy(self.song, paths[1])
        self.patch(bridge, "load_tracks", lambda: [{"path": p, "local": p, "status": "ok"} for p in paths])
        self.patch(w, "serato_running", mock.Mock(side_effect=[False, False, False, True]))
        ask = {"songs": [{"path": p, "cues": CUE} for p in paths], "batch": "1"}
        with mock.patch.object(bridge.sys, "stdin", io.StringIO(json.dumps(ask))):
            first, second = bridge.write_many()
        self.assertIsNone(first["error"])
        self.assertIn("Quit Serato", second["error"])


class OddEntries(Temp):
    def test_history_rows_without_a_song_or_a_time(self):
        db = self.dir / "h.sqlite"
        con = sqlite3.connect(db)
        con.execute("create table history_session (id integer primary key, start_time integer, end_time integer)")
        con.execute("create table history_entry (id integer primary key, session_id integer, portable_id text, name text, artist text, bpm real,"
                    " key text, deck text, played integer, start_time integer, end_time integer)")
        con.execute("insert into history_session values (1, 100, -1)")
        for i, (path, start) in enumerate(((None, 100), ("a.mp3", None), ("b.mp3", 300)), 1):
            con.execute("insert into history_entry values (?,1,?,'','',100,'','1',1,?,-1)", (i, path, start))
        con.commit(); con.close()
        self.assertEqual(list(now_playing.history(db)[0]), ["/b.mp3"])
        self.assertEqual([d["path"] for d in now_playing.now_playing(db, True)["decks"]], ["/b.mp3"])

    def test_numbers_that_are_not_numbers(self):
        for text in ("nan", "inf", "-1", "0", "", "x"):
            self.assertIsNone(bridge.seconds(text), text)
        real = recommend.DatabaseV2.get_tracks

        def odd(db):
            tracks = list(real(db))
            tracks[0].set_value(db.Fields.BPM, "nan")
            return tracks
        with mock.patch.object(recommend.DatabaseV2, "get_tracks", odd):
            self.assertEqual(recommend.load_tracks()[0]["bpm"], 0.0)

    def test_one_odd_set_does_not_hide_the_others(self):
        self.patch(sets, "FOLDER", self.dir)
        (self.dir / "aaaaaaaa.json").write_text('{"id": "aaaaaaaa", "name": "x", "created": 1, "seconds": 60, "items": [null]}')
        sets.save({"id": "bbbbbbbb", "name": "Fine", "created": 2, "seconds": 60, "items": []})
        found = sets.load()
        self.assertEqual(([s["name"] for s in found["sets"]], found["unreadable"]), (["Fine"], ["aaaaaaaa.json"]))

    def test_errors_in_plain_words(self):
        for e, want in ((OSError(errno.ENOSPC, "x"), "disk is full"), (PermissionError(errno.EACCES, "x", "/a/b.mp3"), "“b.mp3”"),
                        (bridge.subprocess.CalledProcessError(1, ["/bin/cp"], stderr=b"cp: No space left on device"), "disk is full"),
                        (ValueError("As it is."), "As it is.")):
            self.assertIn(want, bridge.plain(e))
            self.assertNotIn("Errno", bridge.plain(e))


if __name__ == "__main__":
    unittest.main()
