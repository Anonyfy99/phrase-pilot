# Contributing

Thanks for helping. Small, focused changes are the easiest to review. For anything larger, open an issue first so nobody's work is wasted.

## Set up

Follow [Development](README.md#development) in the README. You don't need Serato: `tools/demo_library.py` makes a library with invented songs, crates and plays. [docs/architecture.md](docs/architecture.md) explains how the parts fit.

Work on the demo library, not your own music, especially when changing anything that writes to songs.

## Before you open a pull request

```bash
.venv/bin/ruff check
.venv/bin/python -m unittest
(cd phrase-pilot-app && npm run lint && npm test && npm run build)
(cd phrase-pilot-app/src-tauri && cargo fmt --check && cargo clippy -- -D warnings)
```

GitHub runs these and the other checks in `.github/workflows/` on every pull request.

- Add or change a test when behaviour changes.
- If you change a mixing rule, change it in both `dj_app/` and `phrase-pilot-app/src/mix.ts`, and add the case to `phrase-pilot-app/tests/mixing-rules.json`.
- If you change how suggestions or cues are chosen, say how you measured it. `tools/evaluate_suggestions.py` replays your own play history, and `tools/train_cues.py` reports accuracy on songs left out of training.
- Look at the change in the app, in the dark and light themes, and at the smallest window size.

## Rules that don't bend

1. **Never change a song without the person confirming it**, a verified backup and a working undo.
2. **Never change an existing Serato crate or Serato's own database.**
3. **Never show something as measured when it isn't.** Say "estimate" when it is one, and leave a gap when nothing is known.
4. **Never send anything anywhere except to the AI service the person connected**, and never audio or file locations.

## Style

Match the code around you. Python and TypeScript here favour short functions, plain names, and comments that say why. New dependencies need a good reason, and a licence that fits: list it in the pull request.

Text in the app is plain and short. It says what happened and what to do next, without technical terms.

## Releasing (maintainer)

1. Change the version with `.venv/bin/python tools/version.py --set 0.2.0`, and describe it in `CHANGELOG.md`. If a dependency changed, run `tools/build_release.sh` and commit the new `THIRD_PARTY_LICENSES.txt`; otherwise leave that file as it was.
2. Merge that, then push a tag: `git tag v0.2.0 && git push origin v0.2.0`.
3. GitHub builds it and leaves a draft on the releases page. Download the installer from there, try it on a Mac, then publish the draft.

## Never add to the repository

Music, artwork from real releases, Serato libraries or crates, play histories, API keys, or screenshots of a real library. `.gitignore` catches most of these, but please check your diff. Use the demo library for screenshots.

By contributing, you agree that your work is released under the [MIT License](LICENSE).
