# Phrase Pilot, the app

The window you use: React and TypeScript, in a Tauri shell written in Rust. The work on songs is done by `bridge.py` and
`dj_app/` one folder up, which the shell runs with that folder's `.venv/bin/python`.

| To | Run here |
|---|---|
| Run the tests | `npm test` |
| Check types and build the page | `npm run build` |
| Build the Mac app | `npm run tauri build -- --debug --bundles app` |

The app is built to `src-tauri/target/debug/bundle/macos/`. It only runs on this Mac, from this folder.

The Python tests run one folder up: `.venv/bin/python -m unittest`.
