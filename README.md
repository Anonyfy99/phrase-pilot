# Phrase Pilot

A Mac app for planning DJ sets from a Serato library: next songs, sets with sections, hot cues and crates.

## What it reads and changes

- **Reads** Serato's library, crates and play history. It never changes them.
- **Adds cues** to MP3 files only after you confirm. Each song is backed up first and can be undone.
- **Exports sets** as new crates. It never changes a crate that exists.
- **Keeps** your sets in `sets/`, your ratings and marks in `sets/mine/`, and song backups in `backups/`. Back these up: they can't be made again.
- **AI planning** is optional. It sends song details, never audio or file paths, to the service whose key you connect.

## What's where

| | |
|---|---|
| `phrase-pilot-app/` | The app window |
| `bridge.py` | The commands the window calls |
| `dj_app/` | Suggestions, cues, energy, sets, crates and AI planning |
| `evaluate_suggestions.py` | Replays your real sets to measure the suggestions |
| `train_cues.py` | Trains the cue finder on songs with labelled cues |
| `FINAL_AUDIT.md` | What was measured, and the plan |

## Limits

- Energy is an estimate until you rate songs.
- Cues work in MP3 files only.
- Songs on external drives can't be exported.
- It runs only on this Mac, from this folder.
