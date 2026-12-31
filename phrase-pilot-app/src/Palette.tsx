import { useMemo, useRef, useState } from "react";
import { bpmText } from "./mix";
import { fold, nearMatches } from "./filter";
import { Icon } from "./ui";
import type { Track } from "./types";

export type Command = { label: string; group: "Actions" | "Go to"; keys?: string; run: () => void };

/** ⌘K: run any command, open any crate or set, or jump to a song. */
export default function Palette({ commands, tracks, onSong, onClose }: {
  commands: Command[]; tracks: Track[]; onSong: (path: string) => void; onClose: () => void;
}) {
  const [text, setText] = useState("");
  const [at, setAt] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const texts = useMemo(() => new Map(tracks.map((t) => [t.path, fold(`${t.title} ${t.artist}`)])), [tracks]);
  const found = useMemo(() => {
    const words = fold(text).split(/\s+/).filter(Boolean);
    const good = commands.filter((c) => words.every((w) => fold(c.label).includes(w)));
    const near = good.length ? null : nearMatches(text, texts);  // a typo
    const songs = words.length ? tracks.filter((t) => (near ? near.has(t.path) : words.every((w) => texts.get(t.path)!.includes(w)))).slice(0, 8) : [];
    return [
      ...good.filter((c) => c.group === "Actions").slice(0, words.length ? 5 : 99).map((c) => ({ ...c, side: undefined as string | undefined })),
      ...good.filter((c) => c.group === "Go to").slice(0, words.length ? 6 : 99).map((c) => ({ ...c, side: undefined as string | undefined })),
      ...songs.map((t) => ({ group: near ? "Songs close to that" : "Songs", label: `${t.title}${t.artist ? `  ·  ${t.artist}` : ""}`, side: `${bpmText(t.bpm)}  ${t.key ?? "–"}`, keys: undefined, run: () => onSong(t.path) })),
    ];
  }, [text, commands, tracks, texts, onSong]);
  const run = (i: number) => { const f = found[i]; if (f) { onClose(); f.run(); } };
  const go = (i: number) => {
    const n = (i + found.length) % (found.length || 1);
    setAt(n);
    requestAnimationFrame(() => box.current?.querySelector(".on")?.scrollIntoView({ block: "nearest" }));
  };
  return (
    <div className="shade dim" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette" role="dialog" aria-label="Commands">
        <label><Icon name="search" /><input autoFocus placeholder="Find a song, crate or command" aria-label="Find a song, crate or command" value={text}
          onChange={(e) => { setText(e.target.value); setAt(0); }} onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Escape") onClose();
            if (e.key === "ArrowDown") { e.preventDefault(); go(at + 1); }
            if (e.key === "ArrowUp") { e.preventDefault(); go(at - 1); }
            if (e.key === "Enter") { e.preventDefault(); run(at); }
          }} /></label>
        <div className="results" ref={box}>
          {found.map((f, i) => (
            <div key={`${f.group}${i}`}>
              {f.group !== found[i - 1]?.group && <p>{f.group}</p>}
              <button className={i === at ? "on" : ""} onMouseMove={() => at !== i && setAt(i)} onClick={() => run(i)}>
                <span>{f.label}</span>{f.side && <em>{f.side}</em>}{f.keys && <kbd>{f.keys}</kbd>}</button>
            </div>
          ))}
          {!found.length && <p className="quiet">Nothing matches “{text}”.</p>}
        </div>
      </div>
    </div>
  );
}
