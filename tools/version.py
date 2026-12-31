"""The version is written in five files, six times. Check that they agree, change them together, or print the release notes.

    .venv/bin/python tools/version.py              say it
    .venv/bin/python tools/version.py v0.2.0       stop unless it is 0.2.0 everywhere, changelog included
    .venv/bin/python tools/version.py --set 0.2.0  change it
    .venv/bin/python tools/version.py --notes      the text for its release page
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
APP = ROOT / "phrase-pilot-app"
# the file, and what comes right before the version in it
PLACES = [(APP / "src-tauri/tauri.conf.json", '"version": "'), (APP / "package.json", '"version": "'),
          (APP / "package-lock.json", '"name": "phrase-pilot-app",\n  "version": "'),
          (APP / "package-lock.json", '"name": "phrase-pilot-app",\n      "version": "'),
          (APP / "src-tauri/Cargo.toml", 'name = "phrase-pilot-app"\nversion = "'),
          (APP / "src-tauri/Cargo.lock", 'name = "phrase-pilot-app"\nversion = "')]


def found():
    return [re.search(re.escape(before) + r'([^"]+)"', file.read_text())[1] for file, before in PLACES]


def notes(version):
    """This version's part of the changelog, then how to install it and what is in it."""
    part = re.search(rf"(?ms)^## {re.escape(version)}\b[^\n]*\n(.*?)(?=^## |\Z)", (ROOT / "CHANGELOG.md").read_text())
    if not part:
        sys.exit(f"CHANGELOG.md says nothing about {version}")
    repo = re.search(r'^REPO = "(.+)"', (ROOT / "tools/third_party.py").read_text(), re.M)[1]
    text = re.sub(r"\]\((?!http)([^)]+)\)", rf"]({repo}/blob/v{version}/\1)", part[1].strip())
    return f"""{text}

### Installing it

For Macs with Apple Silicon and macOS 14 or later. Download `Phrase-Pilot-{version}-apple-silicon.dmg`, open it and drag Phrase Pilot to Applications.

**The app is not signed with an Apple developer certificate and not notarized, so macOS will stop it the first time.** \
[What to do then]({repo}/blob/v{version}/README.md#macos-will-warn-you).

### The files

- `.dmg`: the installer. `.app.zip`: the same app without one.
- `library-sources.tar`: source code of the open-source libraries inside the app, which their licences ask for. You don't need it to use the app.
- `SHA256SUMS.txt`: checksums, to compare with `shasum -a 256` on what you downloaded.

The app as a whole is under the GNU GPL, version 3 or later; Phrase Pilot's own source code is under the MIT License. \
[Why]({repo}/blob/v{version}/docs/licensing.md)."""


if __name__ == "__main__":
    ask = sys.argv[1:]
    if ask[:1] == ["--set"]:
        if len(ask) != 2 or not re.fullmatch(r"\d+\.\d+\.\d+", ask[1]):
            sys.exit("A version looks like 0.2.0")
        for file, before in PLACES:
            file.write_text(re.sub(re.escape(before) + r'[^"]+"', lambda m, b=before: f'{b}{ask[1]}"', file.read_text(), count=1))
    if len(set(found())) != 1:
        sys.exit("The version differs between files: " + ", ".join(f"{f.name} {v}" for (f, _), v in zip(PLACES, found(), strict=True)))
    version = found()[0]
    if ask == ["--notes"]:
        print(notes(version))
    elif ask[:1] == ["--set"] or not ask:
        print(version)
    elif ask[0] != f"v{version}" or not notes(version):
        sys.exit(f"The tag is {ask[0]}, but the files say {version}")
