"""Command line for the Phrase Pilot. Never writes to your real library.

  python cli.py next "Second Floor" --top 10        # next-track suggestions from your library
  python cli.py analyze "Second Floor"              # suggested cue points (prints only)
  python cli.py copy-cues "Second Floor"            # write cues into a COPY in test_copies/
  python cli.py batch --folder Afrobeats --out cues.json --limit 50
"""
import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from dj_app.recommend import load_tracks, find_seed, recommend  # noqa: E402
from dj_app.songs import group_copies  # noqa: E402
from bridge import load_crates  # noqa: E402
from dj_app.cues import analyze, write_cues_to_copy  # noqa: E402

HERE = Path(__file__).parent
COPIES = HERE / "test_copies"


def pick(tracks, text):
    m = find_seed(tracks, text)
    if not m:
        sys.exit(f"no track matches {text!r}")
    if len(m) > 1:
        print(f"{len(m)} matches; using the first. Others:")
        for t in m[1:6]:
            print("   ", t["local"])
    return m[0]


def fmt(ms):
    s = ms // 1000
    return f"{s // 60}:{s % 60:02d}"


def main():
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    n = sub.add_parser("next"); n.add_argument("name"); n.add_argument("--top", type=int, default=10)
    a = sub.add_parser("analyze"); a.add_argument("name")
    c = sub.add_parser("copy-cues"); c.add_argument("name")
    b = sub.add_parser("batch"); b.add_argument("--folder", default="Afrobeats")
    b.add_argument("--out", default="cues.json"); b.add_argument("--limit", type=int, default=50)
    b.add_argument("--offset", type=int, default=0)
    args = ap.parse_args()

    tracks = load_tracks()
    if args.cmd == "next":
        seed = pick(tracks, args.name)
        print(f"Seed: {seed['name']}  BPM {seed['bpm']}  key {seed['key']}")
        for m in recommend(seed, group_copies(tracks), load_crates(), top=args.top):
            t = m["track"]
            print(f"{t['bpm']:>6.1f} {str(t['key']):>5}  {t['name']}  ({m['difficulty']}: {', '.join(m['reasons'])})")
    elif args.cmd == "analyze":
        seed = pick(tracks, args.name)
        res = analyze(seed["local"])
        print(f"{seed['name']}: detected {res['bpm']:.1f} BPM (library says {seed['bpm']})")
        for name, ms in res["cues"]:
            print(f"  {name:<10} {fmt(ms)}")
    elif args.cmd == "copy-cues":
        seed = pick(tracks, args.name)
        res = analyze(seed["local"])
        dst = write_cues_to_copy(seed["local"], COPIES / seed["name"], res["cues"])
        print(f"Wrote {len(res['cues'])} cues to a copy: {dst}")
    elif args.cmd == "batch":
        todo = [t for t in tracks if args.folder in t["path"] and t["camelot"] is not None][args.offset: args.offset + args.limit]
        out = {}
        for t in todo:
            try:
                out[t["name"]] = analyze(t["local"])
            except Exception as e:  # keep going on bad files
                out[t["name"]] = {"error": str(e)}
        Path(args.out).write_text(json.dumps(out, indent=1))
        print(f"Analyzed {len(out)} tracks -> {args.out}")


if __name__ == "__main__":
    main()
