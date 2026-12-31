"""Write THIRD_PARTY_LICENSES.txt: what the downloadable app contains, under which licences, and where its source is.

    .venv/bin/python tools/third_party.py

Run it after `pyinstaller backend.spec` and `npm run build`. It lists what was really packed, not what is installed:
PyInstaller's lists in build/backend, the crates Cargo links for Apple Silicon, and the window's npm packages. It needs
the internet: some libraries are inside a package that doesn't list them, so it reads their own source archives. Those
are left in build/sources, to publish next to the app, because its licence (GPL) requires the source to stay available.

It stops with an error if something packed has no licence text, or a licence not known to fit the GPL, version 3.
"""
import ast
import hashlib
import json
import os
import re
import subprocess
import sys
import tarfile
import tempfile
import tomllib
from collections import Counter
from importlib.metadata import distributions
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BUILD, SOURCES, WINDOW = ROOT / "build/backend", ROOT / "build/sources", ROOT / "phrase-pilot-app"
REPO = "https://github.com/Anonyfy99/phrase-pilot"
SPDX = "https://raw.githubusercontent.com/spdx/license-list-data/c4a7237ec8f4654e867546f9f409749300f1bf4c/text/"
OBJC2 = "https://raw.githubusercontent.com/madsmtm/objc2/ee9a7ada2131f5944b8750428e265c15632f2a19/"

# Licences that may be part of a GPL-3.0-or-later whole, by SPDX name. Add one only after reading it: docs/licensing.md
FITS = {"0BSD", "Apache-2.0", "Apache-2.0 WITH LLVM-exception", "BSD-2-Clause", "BSD-3-Clause", "BSL-1.0", "CC0-1.0", "ISC", "MIT", "MIT-0",
        "MPL-2.0", "PSF-2.0", "Qhull", "TU-Berlin-1.0", "Unicode-3.0", "Unlicense", "Zlib", "LGPL-2.0-or-later", "LGPL-2.1-only",
        "LGPL-2.1-or-later", "GPL-2.0-or-later", "GPL-2.0-or-later WITH Bootloader-exception", "GPL-3.0-or-later"}
# packages whose own label is missing, vague or leaves something out. Checked by reading their licence files.
LABELS = {"mdurl": "MIT", "soundfile": "BSD-3-Clause",
          "scipy": "BSD-3-Clause AND BSD-2-Clause AND MIT AND BSL-1.0 AND Qhull AND Apache-2.0 WITH LLVM-exception",
          "pyinstaller": "GPL-2.0-or-later WITH Bootloader-exception AND Apache-2.0"}
# crates that name a licence but don't ship its text, by repository
MISSING = {"https://github.com/madsmtm/objc2": OBJC2 + "LICENSE-MIT.txt", "https://github.com/servo/stylo": SPDX + "MPL-2.0.txt"}

# What is inside soundfile's libsndfile, from the build script of the exact file it ships:
# https://github.com/bastibe/libsndfile-binaries/blob/a3e6f9769d0c7e91d2d036cf0fdbe5b4bbf18b87/mac_build.sh
# name, version, licence, source, its SHA-256, licence files in it, and words that prove this version is in the packed file
XIPH, FORGE = "https://downloads.xiph.org/releases/", "https://downloads.sourceforge.net/project/"
SOUND = [
    ("libsndfile", "1.2.2", "LGPL-2.1-or-later AND Apache-2.0 AND TU-Berlin-1.0",
     "https://github.com/libsndfile/libsndfile/releases/download/1.2.2/libsndfile-1.2.2.tar.xz",
     "3799ca9924d3125038880367bf1468e53a1b7e3686a934f098b7e1d286cdb80e", r"COPYING|src/GSM610/COPYRIGHT", b"libsndfile-1.2.2"),
    ("LAME", "3.100", "LGPL-2.0-or-later", FORGE + "lame/lame/3.100/lame-3.100.tar.gz",
     "ddfe36cab873794038ae2c1210557ad34857a4b6bdc515785d1da9e175b1da1e", r"COPYING|LICENSE", b"LAME3.100"),
    ("mpg123", "1.32.3", "LGPL-2.1-only", FORGE + "mpg123/mpg123/1.32.3/mpg123-1.32.3.tar.bz2",
     "2d9913a57d4ee8f497a182c6e82582602409782a4fb481e989feebf4435867b4", r"COPYING", b"1.32.3"),
    ("FLAC", "1.4.3", "BSD-3-Clause", XIPH + "flac/flac-1.4.3.tar.xz",
     "6c58e69cd22348f441b861092b825e591d0b822e106de6eb0ee4d05d27205b70", r"COPYING\.Xiph", b"libFLAC 1.4.3"),
    ("Ogg", "1.3.5", "BSD-3-Clause", XIPH + "ogg/libogg-1.3.5.tar.gz",
     "0eb4b4b9420a0f51db142ba3f9c64b333f826532dc0f48c6410ae51f4799b664", r"COPYING", b"OggS"),
    ("Vorbis", "1.3.7", "BSD-3-Clause", XIPH + "vorbis/libvorbis-1.3.7.tar.gz",
     "0e982409a9c3fc82ee06e08205b1355e5c6aa4c36bca58146ef399621b0ce5ab", r"COPYING", b"libVorbis 1.3.7"),
    ("Opus", "1.4", "BSD-3-Clause", XIPH + "opus/opus-1.4.tar.gz",
     "c9b32b4253be5ae63d1ff16eea06b94b5f0f2951b7a02aceef58e3a3ce49c51f", r"COPYING", b"libopus 1.4"),
]
LICENCE_FILE = re.compile(r"(^|[_.-])(licen[sc]es?|copying|copyright|notice|unlicense)([_.-]|$)", re.I)
NOT_TEXT = {".py", ".pyc", ".pyi", ".rs", ".js", ".ts", ".json", ".yml", ".html", ".svg", ".spdx"}

parts = {}  # (name, version): {"licence", "source", "texts", "inside"}


def fits(licence):
    """Whether a component under this licence, written the SPDX way, may be part of a GPL-3.0-or-later app."""
    known = re.sub(r"[\w.+-]+( WITH [\w.-]+)?", lambda m: m[0].lower() if m[0] in ("AND", "OR") else str(m[0] in FITS), licence)
    return bool(re.fullmatch(r"(True|False|and|or|[() ])+", known)) and eval(known)  # noqa: S307  (nothing but those words can get here)


def add(name, version, licence, source, texts, inside):
    """Note a component. The same one can be inside several programs."""
    licence = re.sub(r"\s*/\s*", " OR ", licence or "")
    texts = [t.replace("\r\n", "\n").strip("\n") for t in texts if t.strip()]
    if not licence or not texts:
        sys.exit(f"{name} {version}, inside {inside}, has no {'licence text' if licence else 'licence'}. Find it before publishing the app.")
    if not fits(licence):
        sys.exit(f"{name} {version}, inside {inside}, is under {licence!r}, which isn't known to fit the GPL. Read it, then see FITS and LABELS.")
    part = parts.setdefault((name, version), {"licence": licence, "source": source, "texts": texts, "inside": []})
    part["inside"] += [inside] * (inside not in part["inside"])


def web(url):
    return subprocess.run(["curl", "-fsSL", "--retry", "5", url], check=True, stdout=subprocess.PIPE).stdout


def archive(url, sha=None):
    """A source archive, downloaded once and checked."""
    file = SOURCES / url.rsplit("/", 1)[1]
    if not file.exists():
        SOURCES.mkdir(parents=True, exist_ok=True)
        file.write_bytes(web(url))
    if sha and hashlib.sha256(file.read_bytes()).hexdigest() != sha:
        file.unlink()
        sys.exit(f"{url} isn't the file it should be. Its SHA-256 has changed.")
    return file


def read(data):
    try:
        return data.decode()
    except UnicodeDecodeError:
        return data.decode("latin-1")


def texts_in(file, wanted):
    """The licence texts in a source archive whose path matches. From C code, only the notice at the top."""
    with tarfile.open(file) as tar:
        found = [(m.name.split("/", 1)[1], read(tar.extractfile(m).read())) for m in sorted(tar, key=lambda m: m.name)
                 if m.isfile() and "/" in m.name and re.fullmatch(wanted, m.name.split("/", 1)[1])]
    return [text[:text.index("*/") + 2] if name.endswith(".c") else text for name, text in found]


def sdist(name, version):
    """The source archive of a Python package."""
    files = json.loads(web(f"https://pypi.org/pypi/{name}/{version}/json"))["urls"]
    source = next((f for f in files if f["packagetype"] == "sdist"), None) or sys.exit(f"{name} {version} has no source archive on PyPI")
    return archive(source["url"], source["digests"]["sha256"])


def crates(manifest, inside):
    """The Rust crates linked into a program for Apple Silicon. Those that only run while building are left out."""
    cargo = ["cargo", "metadata", "--locked", "--format-version", "1", "--filter-platform", "aarch64-apple-darwin", "--manifest-path", manifest]
    env = {**os.environ, "PATH": f"{os.environ['PATH']}:{Path.home() / '.cargo/bin'}"}
    data = json.loads(subprocess.run(cargo, check=True, stdout=subprocess.PIPE, env=env, cwd=ROOT).stdout)
    packages, links = {p["id"]: p for p in data["packages"]}, {n["id"]: n["deps"] for n in data["resolve"]["nodes"]}
    todo, seen = [data["resolve"]["root"]], set()
    while todo:
        if (one := todo.pop()) not in seen:
            seen.add(one)
            if not any("proc-macro" in t["kind"] for t in packages[one]["targets"]):  # a macro's own crates stay in the compiler
                todo += [d["pkg"] for d in links[one] if any(k["kind"] is None for k in d["dep_kinds"])]
    texts, found = {}, sorted((packages[i] for i in seen if packages[i]["source"]), key=lambda p: (p["name"], p["version"]))
    for p in found:
        folder = Path(p["manifest_path"]).parent
        texts[p["id"]] = [read(f.read_bytes()) for f in sorted([*folder.glob("*"), *folder.glob("LICENSES/*")]) if is_licence(f) and f.is_file()]
    for p in found:
        repo = re.sub(r"(\.git)?(/tree/.*)?/?$", "", p["repository"] or "")
        same = next((texts[q["id"]] for q in found if repo and texts[q["id"]] and (q["repository"] or "").startswith(repo)), None)
        own = texts[p["id"]] or same or ([read(web(MISSING[repo]))] if repo in MISSING else [])
        add(p["name"], p["version"], p["license"], f"https://crates.io/crates/{p['name']}/{p['version']}", own, inside)


def is_licence(file):
    return bool(LICENCE_FILE.search(file.name)) and file.suffix not in NOT_TEXT


def label(package):
    """A Python package's licence, the SPDX way when it gives one."""
    info, name = package.metadata, package.metadata["Name"]
    kinds = [c.rsplit(" :: ", 1)[1].replace("MIT License", "MIT") for c in info.get_all("Classifier") or [] if c.startswith("License :: ")]
    return LABELS.get(name) or info.get("License-Expression") or info.get("License") or " AND ".join(kinds)


def packed():
    """Everything PyInstaller packed, as its name in the app, the file it came from and its kind."""
    for table in ("PYZ", "PKG", "EXE", "COLLECT"):
        for rows in ast.literal_eval((BUILD / f"{table}-00.toc").read_text()):
            yield from (r for r in rows if isinstance(r, tuple) and len(r) == 3) if isinstance(rows, list) else ()


def python_side():
    """Python, its packages, and the libraries compiled into them."""
    owners, files, native = {}, {}, {}
    for name, file, kind in packed():
        if kind == "BINARY":
            native[name] = Path(file).read_bytes()
        if "/site-packages/" in file:
            site, path = file.rsplit("/site-packages/", 1)
            if site not in owners:
                owners[site] = {str(f): d for d in distributions(path=[site + "/site-packages"]) for f in d.files or []}
            if path not in owners[site]:
                sys.exit(f"{name} was packed, but no installed package owns it")
            files.setdefault(owners[site][path], []).append(Path(file))
        elif not (kind in ("SYMLINK", "OPTION") or file == "-" or file.startswith(str(ROOT)) or re.search(r"/(lib/python3\.\d+|Python\.framework)/", file)
                  or kind == "BINARY"):
            sys.exit(f"{name} was packed from an unexpected place")
    known = {"python": r"Python|.*/Python|libpython3.*", "ssl": r"libssl\..*|libcrypto\..*", "sound": r"_soundfile_data/libsndfile.*"}
    for name in native:
        if not any(re.fullmatch(k, name) for k in known.values()):
            sys.exit(f"{name} is a library this script doesn't know. Add it, and what is compiled into it.")
    data = {k: b"".join(native[n] for n in sorted(native) if re.fullmatch(v, n)) for k, v in known.items()}

    version = re.search(rb"\0(3\.\d+\.\d+)\+?\0", data["python"])[1].decode()
    source = f"https://www.python.org/ftp/python/{version}/Python-{version}.tar.xz"
    add("Python", version, "PSF-2.0 AND MIT AND BSD-2-Clause AND CC0-1.0", source,
        texts_in(archive(source), r"LICENSE|Doc/license\.rst|Modules/expat/COPYING|Modules/_hacl/Hacl_Hash_SHA2\.c"), "Python side")
    version = re.search(rb"OpenSSL (3\.\d+\.\d+)", data["ssl"])[1].decode()
    source = f"https://github.com/openssl/openssl/releases/download/openssl-{version}/openssl-{version}.tar.gz"
    add("OpenSSL", version, "Apache-2.0", source, texts_in(archive(source), r"LICENSE\.txt"), "Python side")
    for name, version, licence, source, sha, wanted, proof in SOUND:
        if proof not in data["sound"]:
            sys.exit(f"The packed libsndfile doesn't contain {name} {version}. soundfile has changed: update SOUND from its build script.")
        extra = [read(web(SPDX + "Apache-2.0.txt"))] if "Apache" in licence else []
        add(name, version, licence, source, texts_in(archive(source, sha), wanted) + extra, "soundfile")

    same = lambda name: re.sub(r"[-_.]+", "-", name).lower()
    pinned = {same(line.split("==")[0]) for line in (ROOT / "requirements.txt").read_text().splitlines() if "==" in line}
    if extra := sorted(p.metadata["Name"] for p in files if same(p.metadata["Name"]) not in pinned | {"pyinstaller"}):
        sys.exit(f"Packed, but not in requirements.txt: {', '.join(extra)}. Exclude it in backend.spec, or pin it.")
    for package, own in sorted(files.items(), key=lambda p: p[0].metadata["Name"].lower()):
        name, version = package.metadata["Name"], package.version
        texts = [read(package.locate_file(f).read_bytes()) for f in sorted(package.files) if is_licence(f)]
        source = sdist(name, version)
        if name == "scipy":  # its download leaves out the licences of the libraries it is built from
            texts += texts_in(source, r"(?!doc/|benchmarks/|\.github/|.*_build_utils/|.*/doc/)(.*/)?[^/]*(LICEN[SC]E|licen[sc]e|COPYING)[^/]*(?<!\.yml)")
        for file in own:  # notices that only sit at the top of a module, and are lost when it is compiled
            top = re.match(r"(#.*\n|\s*\n)*", read(file.read_bytes()))[0] if file.suffix == ".py" else ""
            texts += [re.sub(r"(?m)^# ?", "", top)] if "Redistributions in binary form" in top else []
        add(name, version, label(package), f"https://pypi.org/project/{name}/{version}/#files", texts, "Python side")
        if any(b"/rustc/" in f.read_bytes() for f in own if f.suffix == ".so"):
            with tempfile.TemporaryDirectory() as folder, tarfile.open(source) as tar:
                tar.extractall(folder, filter="data")
                top = next(Path(folder).iterdir())
                build = tomllib.loads((top / "pyproject.toml").read_text())["tool"]["maturin"]
                crates(top / build.get("manifest-path", "Cargo.toml"), name)


def rust():
    """The Rust standard library, part of every Rust program."""
    env = {**os.environ, "PATH": f"{os.environ['PATH']}:{Path.home() / '.cargo/bin'}"}
    ask = lambda *a: subprocess.run(["rustc", *a], check=True, stdout=subprocess.PIPE, env=env, text=True).stdout
    version, folder = ask("--version").split()[1], Path(ask("--print", "sysroot").strip()) / "share/doc/rust/licenses"
    texts = [(folder / f"{n}.txt").read_text() for n in ("Apache-2.0", "LLVM-exception", "Unicode-3.0")]
    add("Rust standard library", version, "(MIT OR Apache-2.0) AND Apache-2.0 WITH LLVM-exception AND Unicode-3.0",
        f"https://static.rust-lang.org/dist/rustc-{version}-src.tar.xz", texts, "app shell")


def window():
    """The npm packages in the built window, and the bundler's few lines of glue."""
    todo, seen = [*json.loads((WINDOW / "package.json").read_text())["dependencies"], "vite", "rolldown"], set()
    while todo:
        if (name := todo.pop()) in seen:
            continue
        seen.add(name)
        folder = WINDOW / "node_modules" / name
        info = json.loads((folder / "package.json").read_text())
        repo = info["repository"] if isinstance(info["repository"], str) else info["repository"]["url"]
        repo = re.sub(r"^git\+|\.git$", "", repo)
        texts = [read(f.read_bytes()) for f in sorted(folder.iterdir()) if is_licence(f) and "THIRD-PARTY" not in f.name]
        if name in ("vite", "rolldown"):  # only their own code is in the window, not what they are built from
            texts = [t.split("# Licenses of bundled dependencies")[0] for t in texts]
        else:
            todo += info.get("dependencies", {})
        same = (p["texts"] for (n, _), p in parts.items() if n == "tauri-" + name.rsplit("/", 1)[-1])  # the plugin's Rust half has the texts
        add(name, info["version"], info["license"], f"{repo} (npm {info['version']})", texts or next(same, []), "window")


def write():
    """Put it all in one file: the app's terms, the components, then each licence text once."""
    version = json.loads((WINDOW / "src-tauri/tauri.conf.json").read_text())["version"]
    mit = (ROOT / "LICENSE").read_text().strip()
    owner = next(line for line in mit.splitlines() if line.startswith("Copyright"))
    texts, users, rows = {}, {}, []
    order = sorted(parts.items(), key=lambda p: (p[0][0].lower(), p[0][1]))
    for (name, number), part in order:
        numbers = []
        for text in part["texts"]:
            same = " ".join(re.sub(r"[^\w<>@]+", " ", text).lower().split())
            texts.setdefault(same, (len(texts) + 1, text))
            numbers.append(texts[same][0])
            users.setdefault(texts[same][0], []).append(f"{name} {number}")
        rows.append((f"{name} {number}", part["licence"], ", ".join(part["inside"]), " ".join(map(str, sorted(set(numbers)))), part["source"]))
    counts = Counter(" OR ".join(sorted(p["licence"].split(" OR "))) if " AND " not in p["licence"] else p["licence"] for p in parts.values())
    line = "=" * 100
    out = [f"""PHRASE PILOT {version}: LICENCES

{owner}

The downloadable app combines Phrase Pilot's own code with the {len(parts)} components listed here. One of them, mutagen, is under
the GNU General Public License, so the app as a whole is distributed under the GNU General Public License, version 3 or
(at your option) any later version. You may use, share and change the app under those terms.

THE APP COMES WITH ABSOLUTELY NO WARRANTY, to the extent the law allows. See sections 15 and 16 of that licence.

Phrase Pilot's own source code can also be used by itself under the MIT License. Each component stays under its own licence.

SOURCE CODE. Everything needed to build this version, free of charge:
- Phrase Pilot: {REPO}, release v{version}
- Python, its packages and the libraries in them: the source archive on the same release page, or the addresses below
- Rust crates and npm packages: the addresses below, at the exact versions named in the repository's lock files
None of the components were changed.

Libsndfile, LAME and mpg123 are under the GNU Lesser General Public License. They are in one separate file that you may
replace with your own build: Contents/Resources/backend/_internal/_soundfile_data/libsndfile_arm64.dylib. Then sign the app
again: codesign --force --deep --sign - "Phrase Pilot.app". LAME's home is https://lame.sourceforge.io. Files under the
Mozilla Public License 2.0 stay under it, and their source is at the addresses below. Qhull is from http://www.qhull.org.

Phrase Pilot is not affiliated with Serato. Product names are trademarks of their owners.

This file is made by tools/third_party.py from what the app really contains. In order:
  1. The GNU General Public License, version 3
  2. The MIT License of Phrase Pilot's source code
  3. The components: name, licence, what it is inside, the numbers of its texts, and where its source is
  4. The licence texts of the components
""", line, "1. THE APP: GNU GENERAL PUBLIC LICENSE, VERSION 3", line, "", read(web(SPDX + "GPL-3.0-or-later.txt")).strip("\n"), "",
           line, "2. PHRASE PILOT'S SOURCE CODE: MIT LICENSE", line, "", mit, "", line, "3. COMPONENTS", line, "",
           *(f"{n:4}  {licence}" for licence, n in sorted(counts.items(), key=lambda c: (-c[1], c[0]))), ""]
    for name, licence, inside, numbers, source in rows:
        out += [name, f"    {licence}", f"    inside: {inside}; texts: {numbers}", f"    {source}"]
    out += ["", line, "4. LICENCE TEXTS OF THE COMPONENTS", line]
    for number, text in texts.values():
        out += ["", "-" * 100, f"[{number}] " + ", ".join(dict.fromkeys(users[number])), "-" * 100, "", text]
    result = "\n".join(out) + "\n"
    if leak := re.search(rf"/Users/|/home/|/private/|{re.escape(str(Path.home()))}", result):
        sys.exit(f"The result has a folder of this computer in it: {result[leak.start() - 80:leak.end() + 80]!r}")
    (ROOT / "THIRD_PARTY_LICENSES.txt").write_text(result)
    print(f"THIRD_PARTY_LICENSES.txt: {len(parts)} components, {len(texts)} licence texts")
    print("\n".join(f"{n:4}  {licence}" for licence, n in counts.most_common()))


if __name__ == "__main__":
    python_side()
    crates(WINDOW / "src-tauri/Cargo.toml", "app shell")
    rust()
    window()
    write()
