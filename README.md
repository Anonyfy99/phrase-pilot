<p align="center"><img src="docs/images/icon.png" width="112" alt="Phrase Pilot icon"></p>

<h1 align="center">Phrase Pilot</h1>

<p align="center">A Mac companion for Serato DJ: find the next song, plan a set and prepare hot cues, from the library you already have.</p>

<p align="center">
  <a href="https://github.com/Anonyfy99/phrase-pilot/actions/workflows/ci.yml"><img src="https://github.com/Anonyfy99/phrase-pilot/actions/workflows/ci.yml/badge.svg" alt="Checks"></a>
  <a href="https://github.com/Anonyfy99/phrase-pilot/releases"><img src="https://img.shields.io/github/v/release/Anonyfy99/phrase-pilot?include_prereleases" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/source-MIT-blue" alt="Source licence: MIT"></a>
</p>

![The library, with a song open beside it](docs/images/library.png)

<sub>Every song, artist and play in these pictures is invented. They come from the demo library in this repository.</sub>

Phrase Pilot reads your Serato library, crates and play history, and helps with the work around a set. It does not play a set, control decks or replace Serato. You prepare here and perform there.

**Status: beta.** Version 0.1.0 was made and used on one Mac with one DJ's library. Please read the [known limitations](#known-limitations) before using it on songs you care about, and keep your own backup of your music.

## What it does

**Next songs.** Pick a song, or let it follow what Serato is playing, and your library is ranked by tempo, shared crates, key and how often you play each song. Every suggestion shows the pitch change, the key relationship and a way to mix it. Nothing is hidden for clashing; it is ranked lower.

![A song with its waveform, hot cues and next songs](docs/images/song.png)

**Set planning.** Build a running order with sections, notes and locked songs. See the tempo and energy of the whole night, reorder it for smoother transitions, and find the best places in a set for one more song.

![A set with sections and transitions](docs/images/set.png)

**Hot cues.** Suggests where a song starts and where to mix out, on the beatgrid Serato saved. Review one song or a whole set by ear before anything is written. Each song is backed up first, your own cues are left as they are, and it can all be undone.

![Reviewing suggested cues for a whole set](docs/images/review-cues.png)

**Crates.** Export a set as a new Serato crate, find songs that look like they belong in a crate, and see which songs are in none. Crates you already have are never changed.

**Live view.** While Serato is open, it shows the loaded decks and what could follow, leaving out songs already played.

![Following Serato live](docs/images/live.png)

**Clean versions.** Labels songs clean or explicit from their names or your own mark. A clean-only set swaps in the clean versions you own and points out every song that isn't known to be clean.

**Planning with AI (optional).** Describe a set in words, and the AI service you connect writes a running order from songs in your library. Everything else works offline and without a key.

There is a light theme too.

## Install

You need a Mac with Apple Silicon, macOS 14 or later, and a Serato DJ library in your Music folder. It was made with Serato DJ Pro 5. The Live view and play counts need Serato DJ 5 or later.

1. Download the `.dmg` from the [releases page](https://github.com/Anonyfy99/phrase-pilot/releases).
2. Open it and drag Phrase Pilot to Applications.
3. Open Phrase Pilot. The first time, macOS will stop it. See below.

### macOS will warn you

Phrase Pilot is not signed with an Apple developer certificate and is not notarized, so Apple has not checked it. macOS says it can't verify the app and won't open it. If you downloaded it from this repository and choose to trust it:

1. Try to open the app once, and close the warning.
2. Open **System Settings**, then **Privacy & Security**, and scroll down to **Security**.
3. Next to the message about Phrase Pilot, press **Open Anyway** and confirm with your password.

You only do this once per version. If you would rather not, you can [build it yourself](#development). To check a download, run `shasum -a 256` on it and compare the result with the checksum on the release page.

macOS may also ask whether Phrase Pilot can open your Desktop, Documents or Downloads folder, or an external drive. It asks only if songs in your Serato library are there.

## Quick start

1. Open Phrase Pilot. Your songs and crates are listed. It measures each song in the background the first time, which can take several minutes with a big library.
2. Select a song. The panel shows its waveform, its cues and what could come next.
3. Press **Return** to add songs to a set, or right-click a crate and choose **Make a set from this crate**.
4. Open the set to add sections, reorder it or review hot cues.
5. Quit Serato, then choose **Export to Serato**. The set appears as a new crate when you open Serato again.

Adding cues and exporting need Serato to be closed, because Serato can overwrite those changes while it is open.

## Connect an AI service

Open **Settings**, then **AI service**, and paste an API key. You can use Claude, OpenAI, Google Gemini, OpenRouter, xAI, Groq, Mistral, DeepSeek, or another service with an OpenAI-compatible address, including a model running on your Mac. You pay the service directly, under its terms.

- **Where the key is kept:** in the macOS Keychain. It is never written to a file. See the [limits of that](docs/architecture.md#the-api-key).
- **What is sent, only when you ask for a set:** your request; each song's title, artist, tempo, key, energy, length, genre, year, play count and the crates it is in; your crate names; and the current set with its notes, section names, locked songs, planned length and clean-only choice.
- **What is never sent:** audio, artwork and file locations. A song with no title tag is listed by its file name, so that name is sent.

There is no account, no analytics and no other network use. **The planner has only been tested against stand-in services, never a real one**, so treat its first results with care.

## Keyboard shortcuts

| Keys | |
|---|---|
| ↑ ↓ | Move through songs |
| Space | Play or pause, with the song panel or a cue review open |
| 1 to 8 | Play from a hot cue, with the song panel open |
| Return | Add to the set |
| C | Compare the list with a song |
| ⌘K | Find anything |
| ⌘F or / | Search songs |
| ⌘N, ⌘D | New set, duplicate the set |
| ⌥↑ ⌥↓ | Move a song in a set |
| L | Lock a song in a set, or unlock it |
| Delete | Take a song out of a set |
| ⌘Z | Undo the last change to a set |
| ⌘B, ⌘I | Show or hide the sidebar and the song panel |
| ⌘1, ⌘2 | All songs, Live in Serato |
| ⌘R | Read the library again |
| ⌘, | Settings |

## Known limitations

- **Cues are suggestions.** They were checked against one DJ's own labelled cues, on songs left out of training. The first MIX OUT guess was right on 44% of 333 songs, and one of the three offered was right on 74%. DROP and BREAKDOWN are only the largest rise and fall in loudness, and have not been checked.
- **Suggestions were tuned on one library.** Replaying 366 later song changes from that DJ's history, the song really played next was in the top 10 46% of the time. Counting only crates that existed before each set, it was 39%. Expect different results with yours.
- **Energy is a rough estimate** from the sound, often too low for sparse songs. You can set it yourself for any song.
- **Exported crates have been checked file by file, but nobody has confirmed one inside Serato yet.** Existing crates are not touched.
- **Cues work in MP3 files only.** Other formats are listed, play and get suggestions. M4A, MP4 and AAC files have no waveform and no energy estimate.
- **Some MP3 files are left alone**, with the reason shown: locked files, tags in the old ID3v2.2 format, damaged tags that would be lost, and cues that only exist in Serato's older format.
- **Sets with songs on an external drive can't be exported.**
- It reads the Serato library in your Music folder. Libraries kept on another drive, rekordbox, Traktor, Windows and Intel Macs are not supported.
- "Clean" means a file name or you said so. The app does not listen to lyrics.

## Development

You need Python 3.12, Node 24, a [Rust toolchain](https://rustup.rs) and Apple's command line tools (`xcode-select --install`). You do not need Serato: the demo library stands in for it.

```bash
git clone https://github.com/Anonyfy99/phrase-pilot.git
cd phrase-pilot
python3.12 -m venv .venv
.venv/bin/pip install -r requirements.txt -r requirements-dev.txt
(cd phrase-pilot-app && npm ci)
```

Make a demo library in a new folder. It prints the command that starts the app on it.

```bash
.venv/bin/python tools/demo_library.py ~/phrase-pilot-demo
```

To use your own Serato library instead, run `npm run tauri dev` in `phrase-pilot-app/`.

Run the tests:

```bash
.venv/bin/python -m unittest
(cd phrase-pilot-app && npm test && npm run build)
```

Build the app and installer, with Serato closed and an internet connection. The script packs Python and `dj_app/` into one program, puts it inside the app, and tries the result on a demo library.

```bash
tools/build_release.sh
```

The results are in `dist/release/`.

## How it is built

| | |
|---|---|
| `phrase-pilot-app/src/` | The window: React and TypeScript |
| `phrase-pilot-app/src-tauri/` | The Mac app around it: Rust and Tauri 2. It draws the menus and runs the Python side |
| `bridge.py` | The commands the window can call, one short process each |
| `dj_app/` | The work on songs: suggestions, cues, energy, sets, crates and AI planning |
| `tools/` | The demo library, and the scripts that train and measure the suggestions |
| `tests/`, `phrase-pilot-app/tests/` | Tests |

[docs/architecture.md](docs/architecture.md) explains the parts, how songs are changed safely and the security model.

**Your files.** The installed app keeps sets, ratings, song backups and measurements in `~/Library/Application Support/Phrase Pilot`. Run from source, it keeps them in the project folder, in folders Git ignores. Back up `sets` and `backups`: they can't be made again. The window's layout, saved filters and pinned crates are kept by macOS in `~/Library/WebKit/app.phrasepilot.desktop`.

**Removing it.** Remove your API key in Settings, delete the app, then delete both folders. Undo any cues you don't want first, because undoing needs the backups.

## Contributing

Bug reports, ideas and pull requests are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md) and the [roadmap](ROADMAP.md). Please report security problems [privately](SECURITY.md). Changes are listed in the [changelog](CHANGELOG.md).

## Licence

The source code in this repository is under the [MIT License](LICENSE).

The downloadable app is a different case. It also contains [mutagen](https://github.com/quodlibet/mutagen), the library that reads and writes song tags, which is under the GNU GPL, version 2 or later. The app as a whole is therefore passed on under the terms of the GNU GPL, version 3 or later. You may use, share and change it freely; if you pass on the app, or a changed build that includes mutagen, those terms apply to it. The complete source is this repository and the packages it names. [docs/licensing.md](docs/licensing.md) explains this further, and [THIRD_PARTY_LICENSES.txt](THIRD_PARTY_LICENSES.txt) lists every component.

AI services are separate products with their own terms and prices.

## Acknowledgements

Phrase Pilot stands on [serato-tools](https://pypi.org/project/serato-tools/), which understands Serato's files, [mutagen](https://github.com/quodlibet/mutagen), [python-soundfile](https://github.com/bastibe/python-soundfile) and libsndfile, [NumPy](https://numpy.org), [SciPy](https://scipy.org), [Tauri](https://tauri.app), [React](https://react.dev) and [PyInstaller](https://pyinstaller.org). Much of the code was written with Claude Code.

Serato and Serato DJ are trademarks of Serato Limited. Phrase Pilot is an independent project and is not affiliated with, endorsed by or supported by Serato. Other product names belong to their owners.
