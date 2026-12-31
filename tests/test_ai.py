"""Planning with other AI services, against a stand-in on this Mac. No real key, no cost, no internet."""
import json
import os
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import mock

from dj_app import ai, plan
from tests.test_plan import Fake as Claude, song

GOOD = "test-good-key-123"


class Service(BaseHTTPRequestHandler):
    """Speaks chat completions. `picky` lists options it refuses; `raw` replaces the answer; `error` = (status, body)."""
    answer, picky, raw, error, stream, end, seen, models = {}, (), None, None, True, "stop", [], []

    def log_message(self, *_): pass

    def reply(self, status, kind, body, **extra):
        self.send_response(status); self.send_header("content-type", kind); self.send_header("content-length", str(len(body)))
        for k, v in extra.items(): self.send_header(k, v)
        self.end_headers(); self.wfile.write(body)

    def known(self):
        if self.headers["authorization"] == "Bearer " + GOOD:
            return True
        self.reply(401, "application/json", b'{"error": {"message": "bad key"}}')

    def do_GET(self):
        if self.path.startswith("/moved"):
            return self.reply(302, "text/plain", b"", location="/v1/stolen")
        Service.seen.append(self.path)
        if self.path == "/v1/models" and self.known():
            self.reply(200, "application/json", json.dumps({"data": Service.models}).encode())

    def do_POST(self):
        sent = json.loads(self.rfile.read(int(self.headers["content-length"])))
        Service.seen.append(sent)
        if not self.known(): return
        if Service.error:
            return self.reply(Service.error[0], "application/json", json.dumps(Service.error[1]).encode())
        kind = sent.get("response_format", {}).get("type")
        for bad in Service.picky:
            if bad in (kind, *sent):
                return self.reply(400, "application/json", json.dumps({"error": {"message": f"{bad} is not supported"}}).encode())
        text = Service.raw if Service.raw is not None else json.dumps(Service.answer)
        usage = {"total_tokens": 41234, "cost": 0.0321}
        if not Service.stream:
            whole = {"choices": [{"message": {"content": text}, "finish_reason": Service.end}], "usage": usage}
            return self.reply(200, "application/json", json.dumps(whole).encode())
        parts = [{"choices": [{"delta": {"content": text[i:i + 9]}, "finish_reason": None}]} for i in range(0, len(text), 9)]
        if Service.end: parts.append({"choices": [{"delta": {}, "finish_reason": Service.end}]})
        parts.append({"choices": [], "usage": usage})
        lines = "".join(f"data: {json.dumps(p)}\n\n" for p in parts) + ("data: [DONE]\n\n" if Service.end else "")
        self.reply(200, "text/event-stream; charset=utf-8", lines.encode())


class Base(unittest.TestCase):
    def setUp(self):
        server = ThreadingHTTPServer(("127.0.0.1", 0), Service)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close); self.addCleanup(server.shutdown)
        self.root = f"http://127.0.0.1:{server.server_port}"
        self.base = self.root + "/v1"
        Service.answer = {"name": "Night", "summary": "Up.", "songs": [{"id": 2, "note": ""}, {"id": 1, "note": "slow"}]}
        Service.picky, Service.raw, Service.error, Service.stream, Service.end, Service.seen = (), None, None, True, "stop", []
        Service.models = [{"id": "old", "created": 1}, {"id": "new", "created": 9}, {"id": "text-embedding-9", "created": 10},
                          {"id": "tiny", "created": 11, "context_window": 8000}, {"id": "models/slash", "created": 5}]
        self.link = {"provider": "other", "name": "Test", "model": "new", "base": self.base, "key": GOOD}


class Chat(Base):
    def draft(self, **more):
        return plan.draft("an hour", 90, [], [song(1), song(2)], {}, {**self.link, **more})

    def paths(self): return [i["path"] for i in self.draft()["items"]]

    def test_a_streamed_answer(self):
        r = self.draft()
        self.assertEqual([(i["path"], i["note"]) for i in r["items"]], [("/2.mp3", ""), ("/1.mp3", "slow")])
        self.assertEqual((r["cost"], r["tokens"], r["name"]), (0.032, 41234, "Night"))
        self.assertEqual(Service.seen[0]["response_format"]["type"], "json_schema")
        self.assertNotIn(".mp3", json.dumps(Service.seen))  # file paths stay on this Mac

    def test_services_that_know_fewer_options(self):
        Service.picky = ("json_schema",); self.assertEqual(self.paths(), ["/2.mp3", "/1.mp3"]); self.assertEqual(len(Service.seen), 2)
        Service.picky, Service.seen = ("response_format", "stream_options"), []
        self.assertEqual(self.paths(), ["/2.mp3", "/1.mp3"]); self.assertEqual(len(Service.seen), 3)
        Service.stream = False; self.assertEqual(self.paths(), ["/2.mp3", "/1.mp3"])

    def test_untidy_answers(self):
        good = json.dumps(Service.answer)
        for raw in (f"<think>maybe {{1}}</think>Sure!\n```json\n{good}\n```", good.replace('"id": 2', '"id": "2"'),
                    '{"name": "x", "summary": null, "songs": [2, 1, true, 99, null]}'):
            Service.raw = raw; self.assertEqual(self.paths(), ["/2.mp3", "/1.mp3"], raw)
        for raw, words in (("I can't.", "form Phrase Pilot can use"), ('{"name": "x"}', "find songs")):
            Service.raw = raw
            with self.assertRaisesRegex(ValueError, words): self.draft()

    def test_problems_are_explained(self):
        for end, words in (("length", "cut off"), ("content_filter", "declined"), (None, "cut off")):
            Service.end = end
            with self.assertRaisesRegex(ValueError, words): self.draft()
        for status, body, words in ((429, {"error": {"message": "You exceeded your current quota"}}, "out of credit"), (429, {"detail": "slow down"}, "limit"),
                                    (400, [{"error": {"message": "maximum context length is 8192"}}], "larger context"), (503, {}, "busy"),
                                    (400, {"code": "x", "error": "API key not valid"}, "accept that API key"),
                                    (418, {"error": {"message": f"odd {GOOD}"}}, "odd your key")):
            Service.error, Service.seen = (status, body), []
            with self.assertRaisesRegex(ValueError, words): self.draft()
            self.assertEqual(len(Service.seen), 1)
        Service.error = None
        with self.assertRaisesRegex(ValueError, "accept that API key"): self.draft(key="wrong-key-000")
        with self.assertRaisesRegex(ValueError, "Is it running"): self.draft(base="http://127.0.0.1:9/v1")


class Keys(Base):
    """Uses its own Keychain entry, never yours."""
    def setUp(self):
        super().setUp()
        folder = tempfile.TemporaryDirectory(); self.addCleanup(folder.cleanup)
        for attr, value in (("SERVICE", f"Phrase Pilot test {os.getpid()}"), ("CHOICE", Path(folder.name) / "ai.json")):
            p = mock.patch.object(ai, attr, value); p.start(); self.addCleanup(p.stop)
        self.addCleanup(ai.remove)

    def test_models_worth_offering_newest_first(self):
        self.assertEqual([m["id"] for m in ai.check("other", GOOD, self.base + "/chat/completions/")], ["new", "slash", "old"])

    def test_a_model_on_this_mac_is_not_reached_through_a_proxy(self):
        with mock.patch.dict(os.environ, {"http_proxy": "http://127.0.0.1:9", "no_proxy": ""}):
            self.assertTrue(ai.check("other", GOOD, self.base))

    def test_claude_keys_only_go_to_anthropic(self):
        from dj_app import plan
        for base in ("https://example.com", "http://10.0.0.1:8080", "http://localhost.example.com"):
            with mock.patch.dict(os.environ, {"ANTHROPIC_BASE_URL": base}):
                self.assertEqual(plan.client("sk-ant-test").base_url.host, "api.anthropic.com")

    def test_keys_never_go_to_the_wrong_place(self):
        for provider, key, words in (("openai", "sk-ant-abcdefghijk", "key for Claude"), ("anthropic", "sk-or-v1-abcdefgh", "key for OpenRouter"),
                                     ("google", "gsk_abcdefghijk", "key for Groq"), ("mistral", 'abcdefgh"\ndelete', "look like an API key"),
                                     ("nope", GOOD, "Choose a service")):
            with self.assertRaisesRegex(ValueError, words): ai.check(provider, key)
        for base in ("http://example.com/v1", "ftp://x", "", "https://user:pw@example.com"):
            with self.assertRaisesRegex(ValueError, "https://"): ai.check("other", GOOD, base)
        with self.assertRaisesRegex(ValueError, "different address"): ai.check("other", GOOD, self.root + "/moved")
        self.assertEqual(Service.seen, [])

    def test_saved_replaced_and_removed(self):
        self.assertIsNone(ai.connected())
        for key, model in (("wrong-key-000", "new"), (GOOD, "gone")):
            with self.assertRaises(ValueError): ai.save("other", key, self.base, model)
        self.assertIsNone(ai.connected())
        ai.save("other", f" {GOOD}\n", self.base, "new")
        self.assertEqual(ai.load(), {**self.link, "name": self.base[7:-3]})
        self.assertEqual(ai.save("other", "", "", "old")["model"], "old")  # another model, same key
        with self.assertRaisesRegex(ValueError, "accept that API key"): ai.check("other", "", self.base.replace("127.0.0.1", "localhost"))
        self.assertEqual(ai._key("other"), GOOD)
        self.assertNotIn(GOOD, ai.CHOICE.read_text() + json.dumps(ai.connected()))
        server = ThreadingHTTPServer(("127.0.0.1", 0), Claude); threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close); self.addCleanup(server.shutdown)
        with mock.patch.dict(os.environ, {"ANTHROPIC_BASE_URL": f"http://127.0.0.1:{server.server_port}"}):
            with self.assertRaises(ValueError): ai.save("anthropic", "sk-ant-wrong-key-here")
            self.assertEqual(ai.connected()["model"], "old")  # a refused key leaves the old one alone
            ai.save("anthropic", "sk-ant-test-good-key")
        self.assertEqual((ai.connected()["name"], ai._key("other")), ("Claude", ""))
        ai.CHOICE.unlink()  # a Claude key saved by an earlier version still counts
        self.assertEqual(ai.load()["key"], "sk-ant-test-good-key")
        ai.remove()
        self.assertIsNone(ai.load())


if __name__ == "__main__":
    unittest.main()
