"""Try the packed Python side on a made-up library: that everything it needs was packed, and that it can do its work.

    python .github/workflows/smoke_test.py "path/to/Phrase Pilot.app"

Uses no internet, no key and no real library. Needs Serato to be closed, because it adds cues to a made-up song.
"""
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from tools.demo_library import make


def run(*args, ask=None):
    """The answer of one command, or what it said was wrong."""
    r = subprocess.run([BACKEND, *args], input=json.dumps(ask) if ask else "", capture_output=True, text=True, timeout=300)
    return json.loads(r.stdout) if r.returncode == 0 else r.stderr.strip()


def check(what, right, got=None):
    print("ok  " if right else "FAIL", what, "" if right else f"\n     got: {str(got)[-1500:]}")
    if not right:
        sys.exit(1)


if __name__ == "__main__":
    BACKEND = str(Path(sys.argv[1]).resolve() / "Contents/Resources/backend/phrase-pilot-backend")
    with tempfile.TemporaryDirectory() as folder:
        os.environ.update(make(Path(folder) / "library", count=12, seconds=75), PHRASE_PILOT_KEYCHAIN="Phrase Pilot smoke test")
        got = run("library")
        check("library", isinstance(got, dict) and len(got["tracks"]) == 13 and got["crates"] and not got["damaged"], got)
        songs = [t["path"] for t in got["tracks"] if t["path"].endswith(".mp3")]
        got = run("scan")
        check("scan", got == {"read": 13}, got)
        got = run("media", songs[0])
        check("media", isinstance(got, dict) and got["bars"] and got["art"], got)
        got = run("detail", songs[0])
        check("detail", isinstance(got, dict) and len(got["matches"]) > 5 and not got["tag_error"], got)
        got = run("live")
        check("live", isinstance(got, dict) and got["matches"], got)
        got = run("analyze-many", ask={"paths": songs[:3]})  # in helper processes, which start differently once packed
        check("analyze-many", isinstance(got, dict) and len(got) == 3 and all(a["analysis"] and a["analysis"]["cues"] for a in got.values()), got)

        before = Path(songs[0]).read_bytes()
        got = run("write", songs[0], json.dumps([["TEST", 30000]]))
        check("write", isinstance(got, list) and got[0]["name"] == "TEST" and Path(songs[0]).read_bytes() != before, got)
        got = run("undo", songs[0])
        check("undo gives back the same file", got is None and Path(songs[0]).read_bytes() == before, got)

        got = run("save-set", ask={"id": "abcd-1234", "name": "Smoke", "created": 1, "seconds": 90,
                                   "items": [{"path": p, "title": "", "artist": "", "note": ""} for p in songs[:4]]})
        check("save-set", got is None, got)
        got = run("export-set", "abcd-1234")
        check("export-set", got == {"name": "Smoke", "count": 4, "skipped": []} and "Smoke" in run("library")["crates"], got)

        # nothing answers on this port: getting as far as saying so shows both AI clients were packed whole
        os.environ["ANTHROPIC_BASE_URL"] = "http://127.0.0.1:9"
        got = run("check-key", ask={"provider": "anthropic", "key": "sk-ant-not-a-real-key"})
        check("Claude's library", isinstance(got, str) and "internet" in got, got)
        got = run("check-key", ask={"provider": "other", "key": "not-a-real-key", "base": "http://127.0.0.1:9/v1"})
        check("other AI services", isinstance(got, str) and "Couldn’t reach" in got, got)
