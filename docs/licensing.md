# Licences

| | Licence |
|---|---|
| Phrase Pilot's source code, in this repository | [MIT](../LICENSE) |
| The downloadable app, as a whole | GNU GPL, version 3 or later |
| Each component inside the app | Its own, in [THIRD_PARTY_LICENSES.txt](../THIRD_PARTY_LICENSES.txt) |

## Why there are two

The app reads and writes song tags with [mutagen](https://github.com/quodlibet/mutagen), directly and through serato-tools. Mutagen is under the GNU GPL, version 2 or later. The app contains a copy of it, so whoever receives the app must get it under the GPL's terms. OpenSSL and some other components are under the Apache License 2.0, which fits version 3 of the GPL but not version 2, so the app as a whole is under version 3 or later.

Phrase Pilot's own code contains nothing from mutagen, so it can be offered under the MIT License. If you take parts of it that don't need mutagen, only the MIT License applies to them.

## If you pass the app on

You may share the app, changed or not, and you may charge for it. Keep `THIRD_PARTY_LICENSES.txt` in it, say what you changed, and offer the complete source under the GPL. The easiest way is to publish your source and the `library-sources.tar` file next to your download, as the releases here do.

## Adding a dependency

`tools/third_party.py` writes `THIRD_PARTY_LICENSES.txt` from what was really packed into the app. It stops when something has no licence text, or a licence that isn't in its `FITS` list. Before adding a licence to that list, check that it is [compatible with version 3 of the GPL](https://www.gnu.org/licenses/license-list.html).

The copy in the repository describes the build it was last made from. Every release makes its own, and the one inside the app is the one that counts.

This page explains the choices made here. It is not legal advice.
