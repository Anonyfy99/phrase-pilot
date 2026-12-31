"""Where Phrase Pilot keeps its own files, and where it finds Serato's.

The installed app keeps its files in Application Support. Run from source, it keeps them in the project folder, in
folders Git ignores. The PHRASE_PILOT_* variables point it at another library, such as the made-up one from
tools/demo_library.py.
"""
import os
import sys
from pathlib import Path


def _from(name, otherwise):
    return Path(os.environ[name]).expanduser() if os.environ.get(name) else otherwise


INSTALLED = getattr(sys, "frozen", False)
DATA = _from("PHRASE_PILOT_DATA", Path.home() / "Library/Application Support/Phrase Pilot" if INSTALLED
             else Path(__file__).resolve().parent.parent)
SERATO = _from("PHRASE_PILOT_SERATO", Path.home() / "Music/_Serato_")
DEMO_HISTORY = bool(os.environ.get("PHRASE_PILOT_HISTORY"))  # then "Live" shows it as if Serato were open
HISTORY = _from("PHRASE_PILOT_HISTORY", Path.home() / "Library/Application Support/Serato/Library/master.sqlite")
