# Security

## Reporting a problem

Please report it privately, through [this form](https://github.com/Anonyfy99/phrase-pilot/security/advisories/new). Don't open a public issue. Say what you did, what happened and which version you used. Leave out API keys, songs and your library: steps on the demo library are ideal.

This is a small project kept up in spare time. You can expect a first answer within about a week. Once a fix is released, you'll be credited unless you'd rather not be.

## Supported versions

Only the latest release gets fixes.

## What matters most

- Anything that could damage, change or lose a song, a crate or Serato's library without the person agreeing.
- Anything that could expose an API key, or send it to the wrong place.
- A song tag, file name, crate or AI answer that makes the app run something, read other files or contact another address.
- Any request to the network other than to the AI service the person connected.

The design, including its known limits, is described under [Security model](docs/architecture.md#security-model).

## Already known

- The app is not signed with an Apple developer certificate and is not notarized. Download it only from this repository, and compare the checksum on the release page.
- The library that decodes MP3 files, mpg123 1.32.3, has a known flaw ([CVE-2024-10573](https://nvd.nist.gov/vuln/detail/CVE-2024-10573)) that a specially made MP3 might use to crash the app or run code. It is fixed in mpg123 1.32.8, but the newest python-soundfile still carries the older one. Be careful with files from people you don't trust.
- Other software running as you may be able to read the API key through macOS's `security` command. Use a key with a spending limit.
