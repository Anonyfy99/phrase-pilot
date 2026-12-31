# How Phrase Pilot works

## The parts

```
 window (React)  --Tauri command-->  shell (Rust)  --one process per command-->  bridge.py --> dj_app/
      ^                                                                              |
      '----------------------------- JSON answer ------------------------------------'
```

- **The window** (`phrase-pilot-app/src/`) holds what is on screen and the quick rules, such as how two songs mix (`mix.ts`) and reordering a set (`order.ts`).
- **The shell** (`src-tauri/src/lib.rs`) draws the menus and runs one `bridge.py` command per request. Long text and keys go through standard input.
- **The Python side** (`bridge.py`, `dj_app/`) reads Serato's files and does all work on songs. A debug build runs it from the project with `.venv`. A release build carries it, with Python, as one program made by `backend.spec`.

Mixing rules exist in both languages, because the window needs them instantly. `phrase-pilot-app/tests/mixing-rules.json` is one list of cases that both test suites must pass.

`dj_app/places.py` decides where everything is kept. The `PHRASE_PILOT_*` variables in [.env.example](../.env.example) point the app at another library, such as the demo one.

## What it reads and writes

| | |
|---|---|
| Serato's library file | Read, from a temporary copy |
| Existing crates | Read, from temporary copies |
| Serato's play history | Read, through a read-only connection |
| New crates | Written on export: one new file, never over an existing one |
| Your MP3 files | Changed only when you confirm adding cues, or undo them |
| Its own folder | Sets, ratings, backups, measurements and the chosen AI model |

## Suggesting the next song

`recommend.py` gives every other song a score and lists the best first. In order of weight:

1. **Tempo and shared crates.** Half and double time count as the same tempo. Sharing a small crate or folder says more than sharing a big one.
2. **How often you have played it**, counted once per session and capped at 8 sessions.
3. **Key**, as a small nudge on the Camelot wheel.

Energy does not affect the order. It is only a filter. Copies and versions of one song count as one song (`songs.py`).

The weights were chosen with `tools/evaluate_suggestions.py`, which replays song changes from a real play history. It uses only plays from before each session, compares weights on earlier sessions and reports the later ones separately. Crates are taken as they are today, which flatters the result, so it also prints the score using only crates that were a day old at the time.

## Suggesting cues

`cues.py` works on the beatgrid Serato already saved in the file. For each 4-bar line it compares loudness, rhythm and tone on both sides. Two small sets of decision trees (`cue_model.json`) then pick START and MIX OUT. They were trained by `tools/train_cues.py` on one DJ's labelled hot cues. The model file holds only numbers. DROP and BREAKDOWN are the largest rise and fall in loudness, with no model behind them.

## Changing a song safely

Adding cues is the only thing that changes your music. `serato_write.py` does it in this order:

1. Stop if Serato is open. If that can't be determined, it counts as open.
2. Stop if the song is locked, or has cues in Serato's older format that would be lost.
3. Copy the song to `backups/` and check that the copy is identical.
4. Make the change on a second copy beside the song. New cues only go on free pads.
5. Read that copy back. The audio must be identical, every other tag must still be there and read the same, and the cues must be the ones asked for. Tags are also compared straight from the file, because the tag library skips ones it can't read. Only text tags with no text in them may disappear.
6. Check that the song hasn't changed in the meantime and add it to the undo list, so that a crash can't leave a changed song without an undo.
7. Swap the copy in with one atomic rename.

If any step fails, the song is left alone. Undo puts the original back, after checking that the backup is still whole. If it isn't, or the song has been changed since, undo removes only the cues that were added. The list of changes is kept in two copies, and if both are damaged the app refuses to write or undo rather than guess.

One tag is dropped on purpose: `Serato Markers_`, the older copy of the cues, because Serato would otherwise ignore the new ones.

Exporting a crate writes a temporary file, reads it back, and links it into place with a call that fails if the name is taken.

## Security model

Song tags, file names, crate names and AI answers are all treated as untrusted text.

**The window.** The content security policy allows no remote scripts, pages, images or connections. Beyond Tauri's own window functions, it can only call the commands listed in `lib.rs`, show a file in Finder and open an https:// link. It can play only the files in your Serato library, which the shell allows one by one.

**The network.** The only requests go from the Python side to the AI service you connected, when you check a key or ask for a set. Addresses must use `https://`, except for a model on this Mac, which is never reached through a proxy. For services other than Claude, which uses Anthropic's own library, redirects are refused so that a key can't be carried to another address. For the services in the list, a key that looks like another company's is refused. With "Another service", the key goes to the address you type, whatever it looks like.

### The API key

The key is stored in the macOS Keychain with Apple's `security` command. It is passed through standard input, because other programs can read command lines, and it is not written to files or logs or shown again.

The limit: the Keychain item belongs to the `security` command, not to Phrase Pilot. Other software running as you could ask that command for it. Use a key made for this app with a spending limit, and remove it in Settings when you stop using it.

### Prompt injection

A song title could contain instructions meant for the AI. The prompt tells the model to treat titles as data, but the app doesn't rely on that:

- The AI has no tools. It can only answer with song numbers, short notes, a name and a summary.
- Each number is checked against your library. Unknown numbers and repeats are dropped, and locked songs stay where they are whatever the answer says.
- Notes and names are shown as plain text and cut to length.
- The result is a draft set that you can undo. It can't write cues, export a crate or change a file.

The worst outcome is a bad running order or a misleading note.

## Tests

The tests need neither Serato nor music. `tests/__init__.py` makes a small library with `tools/demo_library.py` in a temporary folder: generated sound, real tags, beatgrids, crates and a play history. Writing is tested on those files, with checks that undo restores every byte. AI services are replaced by small local servers that answer in each service's format.

To run the same tests against your own library, which is read and never written, use `PHRASE_PILOT_TEST_MINE=1 .venv/bin/python -m unittest`.
