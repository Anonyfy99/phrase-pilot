"""Planning sets with Claude, against a stand-in for Anthropic's server. No real key, no cost, no internet."""
import json
import os
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from unittest import mock

from dj_app import plan


def song(n, **more):
    return {"path": f"/{n}.mp3", "title": f"Song {n}", "artist": "A|B", "genre": "", "bpm": 100.0, "key": "8A", "seconds": 200,
            "status": "ok", "song": f"s{n}", "base": f"s{n}", "energy": 5, **more}


class Fake(BaseHTTPRequestHandler):
    """Answers like the Messages API: streams `answer`, or fails with `error` = (status, type, message)."""
    answer, stop, error, seen = {}, "end_turn", None, []

    def log_message(self, *_): pass

    def reply(self, status, kind, body):
        self.send_response(status); self.send_header("content-type", kind)
        self.send_header("content-length", str(len(body))); self.send_header("x-should-retry", "false")
        self.end_headers(); self.wfile.write(body)

    def fail(self):
        status, kind, text = Fake.error
        self.reply(status, "application/json", json.dumps({"type": "error", "error": {"type": kind, "message": text}}).encode())

    def do_GET(self):
        if self.headers["x-api-key"] != "sk-ant-test-good-key":
            Fake.error = (401, "authentication_error", "invalid x-api-key"); self.fail(); Fake.error = None; return
        self.reply(200, "application/json", json.dumps({"type": "model", "id": "claude-opus-5-6", "display_name": "x",
                                                       "created_at": "2026-01-01T00:00:00Z"}).encode())

    def do_POST(self):
        Fake.seen.append(json.loads(self.rfile.read(int(self.headers["content-length"]))))
        if Fake.error:
            return self.fail()
        usage = {"input_tokens": 100, "cache_creation_input_tokens": 40000, "cache_read_input_tokens": 0, "output_tokens": 1}
        events = [
            {"type": "message_start", "message": {"id": "m", "type": "message", "role": "assistant", "model": "claude-opus-5-6",
                                                  "content": [], "stop_reason": None, "stop_sequence": None, "usage": usage}},
            {"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}},
            {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": json.dumps(Fake.answer)}},
            {"type": "content_block_stop", "index": 0},
            {"type": "message_delta", "delta": {"stop_reason": Fake.stop, "stop_sequence": None}, "usage": {"output_tokens": 5000}},
            {"type": "message_stop"}]
        self.reply(200, "text/event-stream", "".join(f"event: {e['type']}\ndata: {json.dumps(e)}\n\n" for e in events).encode())


class WithServer(unittest.TestCase):
    def setUp(self):
        server = ThreadingHTTPServer(("127.0.0.1", 0), Fake)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close); self.addCleanup(server.shutdown)
        env = mock.patch.dict(os.environ, {"ANTHROPIC_BASE_URL": f"http://127.0.0.1:{server.server_port}"})
        env.start(); self.addCleanup(env.stop)
        Fake.answer, Fake.stop, Fake.error, Fake.seen = {}, "end_turn", None, []


class Draft(WithServer):
    rows = [song(1), song(2), song("2b", song="s2b", base="s2"), song(3, status="missing"), song(4)]

    def draft(self, items=(), rows=None):
        link = {"provider": "anthropic", "name": "Claude", "key": "sk-ant-test-good-key"}
        return plan.draft("an hour", 90, list(items), rows or self.rows, {"Crate|x": ["/1.mp3"], "Empty": []}, link)

    def answer(self, *ids):
        Fake.answer = {"name": "Night", "summary": "Goes up.", "songs": [{"id": i, "note": f"n{i}"} for i in ids]}

    def test_only_real_songs_once_and_in_order(self):
        # listed as 1=s1, 2=s2, 3=s2b, 4=s4 (s3 is missing). 3 is another version of 2; 0, 9 and -1 don't exist.
        self.answer(4, 2, 3, 0, 9, -1, 4, 1)
        r = self.draft()
        self.assertEqual([i["path"] for i in r["items"]], ["/4.mp3", "/2.mp3", "/1.mp3"])
        self.assertEqual((r["dropped"], r["name"], r["summary"]), (5, "Night", "Goes up."))
        self.assertAlmostEqual(r["cost"], (100 * 4 + 40000 * 5 + 5000 * 20) / 1e6, places=3)

    def test_what_is_sent(self):
        self.answer(1)
        self.draft([{"path": "/1.mp3", "title": "Song 1", "artist": "", "note": "mine"}])
        sent = Fake.seen[0]
        text = sent["system"][1]["text"]
        self.assertIn("1|Song 1|A/B|100|8A|5|3:20||||A", text)
        self.assertNotIn(".mp3", json.dumps(sent))  # file paths stay on this Mac
        self.assertNotIn("Song 3", text)
        self.assertIn("1 (DJ's note: mine)", sent["messages"][0]["content"])
        self.assertEqual((sent["model"], sent["fallbacks"]), ("claude-opus-5-6", "default"))

    def test_your_notes_and_copies_are_kept(self):
        rows = [song(1), song("1copy", song="s1", base="s1"), song(3, status="missing")]
        self.answer(1, 2)
        r = self.draft([{"path": "/1copy.mp3", "title": "", "artist": "", "note": "mine"},
                        {"path": "/3.mp3", "title": "", "artist": "", "note": ""}], rows)
        self.assertEqual([(i["path"], i["note"]) for i in r["items"]], [("/1copy.mp3", "mine"), ("/3.mp3", "n2")])

    def test_sections_and_locks(self):
        rows = [song(n) for n in range(1, 7)]
        item = lambda n, **more: {"path": f"/{n}.mp3", "title": "", "artist": "", "note": "", **more}
        items = [item(1, section="a"), item(2, section="a", lock=True), item(3, section="b"), item(4, section="b", lock=True)]
        sections = [{"id": "a", "name": "Warm-up"}, {"id": "b", "name": "Throwbacks"}, {"id": "c", "name": "Close"}]
        link = {"provider": "anthropic", "name": "Claude", "key": "sk-ant-test-good-key"}
        ask = lambda songs: (setattr(Fake, "answer", {"name": "", "summary": "", "songs": songs}),
                             plan.draft("x", 90, items, rows, {}, link, sections)["items"])[1]
        # 4 is moved, 2 is left out, 6 has a section that doesn't exist, 5 fills the empty one
        got = ask([{"id": 4, "note": "", "section": 1}, {"id": 3, "note": "", "section": 2}, {"id": 6, "note": "", "section": 9},
                   {"id": 1, "note": "", "section": 1}, {"id": 5, "note": "", "section": 3}])
        self.assertEqual([(i["path"][1], i["section"], bool(i.get("lock"))) for i in got],
                         [("1", "a", False), ("2", "a", True), ("3", "b", False), ("4", "b", True), ("6", "b", False), ("5", "c", False)])
        sent = Fake.seen[0]
        self.assertIn("Section 1: Warm-up\n1\n2 (locked)\nSection 2: Throwbacks\n3\n4 (locked)\nSection 3: Close (empty)", sent["messages"][0]["content"])
        self.assertIn("section", sent["output_config"]["format"]["schema"]["properties"]["songs"]["items"]["required"])
        self.assertNotIn("section", plan.SCHEMA["properties"]["songs"]["items"]["required"])

    def test_history_clean_only_and_icloud(self):
        rows = [song(1, year="2016-02-01", plays=12, label="dirty"), song(2, label="clean"), song(3), song(4, status="cloud", label="clean"), song(5)]
        link = {"provider": "anthropic", "name": "Claude", "key": "sk-ant-test-good-key"}
        self.answer(1)
        self.draft(rows=rows)
        text = Fake.seen[0]["system"][1]["text"]
        self.assertIn("|3:20||2016|12", text)
        self.assertNotIn("Song 4", text)  # only in iCloud, so it can't be played
        mine = [{"path": "/5.mp3", "title": "", "artist": "", "note": ""}]
        plan.draft("x", 90, mine, rows, {}, link, (), True)
        text = Fake.seen[1]["system"][1]["text"]
        self.assertEqual([n for n in range(1, 6) if f"Song {n}" in text], [2, 5])  # the clean one, and yours
        with self.assertRaisesRegex(ValueError, "marked clean"):
            plan.draft("x", 90, [], [song(1)], {}, link, (), True)

    def test_problems_are_explained(self):
        self.answer(1)
        for stop, words in (("refusal", "declined"), ("max_tokens", "incomplete"), ("schema_enforcement_failed", "incomplete")):
            Fake.stop = stop
            with self.assertRaisesRegex(ValueError, words):
                self.draft()
        for error, words in (((401, "authentication_error", "x"), "accept that API key"), ((429, "rate_limit_error", "x"), "limit"),
                             ((400, "invalid_request_error", "Your credit balance is too low"), "out of credit"),
                             ((400, "invalid_request_error", "odd thing"), "odd thing$"), ((529, "overloaded_error", "x"), "busy")):
            Fake.error = error
            with self.assertRaisesRegex(ValueError, words):
                self.draft()
        Fake.error, Fake.stop = None, "end_turn"
        self.answer(99)
        with self.assertRaisesRegex(ValueError, "find songs"):
            self.draft()

    def test_no_internet(self):
        with mock.patch.dict(os.environ, {"ANTHROPIC_BASE_URL": "http://127.0.0.1:9"}), self.assertRaisesRegex(ValueError, "internet"):
            self.draft()


if __name__ == "__main__":
    unittest.main()
