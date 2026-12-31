"""Tell which files are the same song, so copies don't fill lists or get suggested twice."""
import re
import unicodedata
from collections import defaultdict

_NOT = r"(?!\w)"
# words that make a bracketed part a different recording rather than a label
_DIFFERENT = re.compile(r"\b(remix|rmx|refix|mashup|bootleg|blend|flip|cover|live|acoustic|instrumental|acapella|"
                        r"sped|slowed|pt|part|transition)\b")
_MAYBE = re.compile(r"\b(version|mix|edit)\b")  # "Kemix Edit" is another recording, "Radio Edit" is a label
_PLAIN = re.compile(r"\b(original|radio|extended|album|intro|outro|clean|dirty|main|single|explicit)\b")
_FEAT = re.compile(r"\b(feat|ft|featuring|with)\b" + _NOT + r".*")


def _fold(text):
    """Lower case without accents, in any alphabet."""
    text = "".join(c for c in unicodedata.normalize("NFKD", text) if not unicodedata.combining(c))
    return text.lower().replace("&", " and ")


def _squash(text):
    return re.sub(r"[^\w]", "", text)


def song_id(title, artist):
    """The same text for every version of one song."""
    title, artist = _fold(title), _fold(artist)
    first = re.split(r"\s*(?:/|,|;| and | x | feat\b| ft\b)\s*", artist)[0]
    if " - " in title:  # "Artist - Title" file names
        left, right = title.split(" - ", 1)
        if not first or _squash(first) in _squash(left):
            first, title = first or re.split(r"/|,| and | x | feat\b| ft\b", left)[0], right
    parts = re.findall(r"[(\[]([^)\]]*)[)\]]", title)
    core = _FEAT.sub("", re.sub(r"[(\[][^)\]]*[)\]]?", " ", title))
    extra = [_FEAT.sub("", p) for p in parts]
    extra = sorted(_squash(re.sub(_PLAIN.pattern + r"(\s+(version|mix|edit)\b)?", "", p)) for p in extra
                   if _DIFFERENT.search(p) or (_MAYBE.search(p) and not _PLAIN.search(p)))
    return "|".join([_squash(core) or _squash(title), _squash(first), *extra])


def version_label(*names):
    """"clean", "dirty" or "" for unknown, from a title and a file name.

    Only a word in brackets, or last after a dash, says which version it is: "Dirty Wine" and "So Clean" are just titles.
    If the names disagree it counts as dirty, so nothing is called clean by mistake.
    """
    found = set()
    for name in names:
        name = re.sub(r"\.(mp3|m4a|mp4|aac|aiff?|wav|flac|ogg)$", "", _fold(name))
        parts = [_FEAT.sub("", p) for p in re.findall(r"[(\[]([^)\]]*)", name)]
        parts += re.findall(r"(?:-|[)\]])\s*((?:clean|dirty|explicit)\b\W*(?:\d.*)?)$", name)
        for p in parts:
            if re.search(r"\b(dirty|explicit)\b", p):
                found.add("dirty")
            elif re.search(r"\bclean\b(?! bandit)", p) and not re.search(r"\b(not|non) clean\b", p):
                found.add("clean")
    return "dirty" if "dirty" in found else "clean" if found else ""


def group_copies(tracks):
    """Add t["base"] (all versions of a song) and t["song"] (interchangeable copies) to each track.

    Copies whose tempo differs by over 3% (half and double time aside) are kept apart: they are other recordings.
    """
    tempos = defaultdict(list)
    for t in tracks:
        t["base"], t["label"] = song_id(t["title"], t["artist"]), version_label(t["title"], t.get("name", ""))
        key = f"{t['base']}#{t['label']}"
        if t["bpm"] > 0:
            for i, bpm in enumerate(tempos[key]):  # noqa: B007  (the number it stops at is used below)
                if min(abs(t["bpm"] * m / bpm - 1) for m in (1, 2, 0.5)) <= 0.03:
                    break
            else:
                i = len(tempos[key])
                tempos[key].append(t["bpm"])
        else:
            i = 0
        t["song"] = f"{key}#{i}"
    return tracks
