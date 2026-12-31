"""Run from the project folder: .venv/bin/python -m unittest

The tests use a made-up library in a temporary folder, so they need neither Serato nor any music. Set
PHRASE_PILOT_TEST_MINE=1 to run them against your own library instead: it is read, never written.
"""
import atexit
import os
import shutil
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
if not os.environ.get("PHRASE_PILOT_TEST_MINE"):
    from tools.demo_library import make
    _dir = tempfile.mkdtemp(prefix="phrase-pilot-tests-")
    atexit.register(shutil.rmtree, _dir, ignore_errors=True)
    os.environ.update(make(Path(_dir) / "library", count=36, seconds=75))
