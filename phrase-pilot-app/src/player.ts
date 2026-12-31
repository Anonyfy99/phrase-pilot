import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";

export type Player = {
  audio: HTMLAudioElement; path: string | null; playing: boolean; error: string;
  /** Plays this song, from `at` seconds if given, otherwise from where it was. */
  play: (path: string, at?: number) => void;
  toggle: (path: string, at?: number) => void;
  /** Moves without starting playback. */
  seek: (path: string, at: number) => void;
  pause: () => void;
};

/** One player for the whole app, so starting a preview always stops the last song. */
export function usePlayer(): Player {
  const audio = useMemo(() => new Audio(), []);
  const [path, setPath] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState("");
  const current = useRef<string | null>(null);
  useEffect(() => {
    const on = () => setPlaying(!audio.paused);
    const bad = () => { if (audio.src) setError("Couldn’t open this file for playback."); };
    for (const e of ["play", "pause", "ended"]) audio.addEventListener(e, on);
    audio.addEventListener("error", bad);
    return () => { audio.pause(); for (const e of ["play", "pause", "ended"]) audio.removeEventListener(e, on); audio.removeEventListener("error", bad); };
  }, [audio]);
  const load = useCallback((p: string) => {
    if (current.current === p) return;
    setError(""); current.current = p; setPath(p);
    audio.preload = "auto"; audio.src = convertFileSrc(p);
  }, [audio]);
  const seek = useCallback((p: string, at: number) => { load(p); audio.currentTime = Math.max(0, at); }, [audio, load]);
  const play = useCallback((p: string, at?: number) => {
    if (at === undefined) load(p); else seek(p, at);
    audio.play().catch((e) => { if (e.name !== "AbortError") setError(`Couldn’t play this file: ${e.message}`); });
  }, [audio, load, seek]);
  const pause = useCallback(() => audio.pause(), [audio]);
  const toggle = useCallback((p: string, at?: number) => {
    if (current.current === p && !audio.paused) audio.pause(); else play(p, current.current === p ? undefined : at);
  }, [audio, play]);
  return { audio, path, playing, error, play, toggle, seek, pause };
}
