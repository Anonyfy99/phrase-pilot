#!/bin/bash
# Build everything a release page holds, into dist/release: the installer, the app, the sources its licence asks for,
# and their checksums. GitHub runs this same script for each version. It needs Serato to be closed, and the internet.
#
#     tools/build_release.sh        uses .venv, or the Python in $PYTHON
set -euo pipefail
cd "$(dirname "$0")/.."
PYTHON="$(command -v "${PYTHON:-$PWD/.venv/bin/python}")"
export PATH="$HOME/.cargo/bin:$PATH"
export CI=true  # the installer is made without opening Finder windows
export RUSTFLAGS="--remap-path-prefix=$HOME=~"  # leaves the name of whoever builds it out of the program
VERSION="$("$PYTHON" -c 'import json; print(json.load(open("phrase-pilot-app/src-tauri/tauri.conf.json"))["version"])')"
BUNDLE=phrase-pilot-app/src-tauri/target/release/bundle OUT=dist/release NAME="Phrase-Pilot-$VERSION"
rm -rf "$OUT" "$BUNDLE"; mkdir -p "$OUT"

echo "== Pack the Python side"
"$PYTHON" -m PyInstaller --noconfirm --log-level WARN backend.spec
echo "== List what is in it, and its licences"
"$PYTHON" tools/third_party.py
echo "== Build the app and the installer"
(cd phrase-pilot-app && npm run tauri build -- --config src-tauri/tauri.release.json --bundles app,dmg)

echo "== Try it"
APP="$BUNDLE/macos/Phrase Pilot.app"
codesign --verify --deep --strict "$APP"
# not on GitHub: some packages were built there too, and name the same folder
if [ -z "${GITHUB_ACTIONS:-}" ] && grep -rlaF "$HOME/" "$APP"; then echo "These files name a folder of this computer." >&2; exit 1; fi
"$PYTHON" tools/smoke_test.py "$APP"

echo "== Collect"
mv "$BUNDLE"/dmg/*.dmg "$OUT/$NAME-apple-silicon.dmg"
ditto -c -k --keepParent "$APP" "$OUT/$NAME-apple-silicon.app.zip"
tar -cf "$OUT/$NAME-library-sources.tar" -C build sources
(cd "$OUT" && shasum -a 256 -- * > SHA256SUMS.txt && cat SHA256SUMS.txt)
