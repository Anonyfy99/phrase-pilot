import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { Draft } from "./types";

const KEYS_PAGE = "https://platform.claude.com/settings/keys";

/** Describe a set, or a change to it, and Claude writes the running order from your library. */
export default function AskClaude({ draft, onAsk, hasKey, onKey, empty }: {
  draft?: Draft; onAsk: (prompt: string) => Promise<true | undefined>; hasKey: boolean;
  onKey: (has: boolean) => void; empty: boolean;
}) {
  const [text, setText] = useState("");
  const [connecting, setConnecting] = useState(false);
  const since = draft?.since ?? null;
  const ask = () => {
    if (!text.trim() || since !== null) return;
    if (!hasKey) { setConnecting(true); return; }
    onAsk(text).then((done) => done && setText(""));
  };

  return (
    <div className="ask">
      <form onSubmit={(e) => { e.preventDefault(); ask(); }}>
        <textarea rows={2} aria-label="What to ask Claude" value={text} maxLength={4000} disabled={since !== null}
          placeholder={empty ? "Describe the set: 2 hours, afrobeats into amapiano, start slow, peak at midnight"
            : "What should change? For example: calmer ending, more dancehall in the middle"}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); ask(); } }} />
        <button className="action" disabled={!text.trim() || since !== null}>
          {empty ? "Plan with Claude" : "Change with Claude"}</button>
      </form>
      {since !== null && <Waiting since={since} />}
      {draft?.message && <p className="hint">{draft.message}</p>}
      {draft?.error && <p className="error">{draft.error}</p>}
      {connecting || !hasKey
        ? connecting
          ? <Connect hasKey={hasKey} onDone={(has) => { setConnecting(false); onKey(has); }} />
          : <p className="hint">Uses your own Claude API key. <button className="link" onClick={() => setConnecting(true)}>Connect it</button></p>
        : since === null && (
          <p className="hint">{!draft?.message && !draft?.error && "Sends your song and crate names to Claude, never the music. Roughly 20 to 50 cents each time. "}
            <button className="link" onClick={() => setConnecting(true)}>Change key</button></p>
        )}
    </div>
  );
}

function Waiting({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  return <p className="hint" role="status">Claude is going through your library, {Math.max(0, Math.round((now - since) / 1000))} s. You can keep using the app.</p>;
}

function Connect({ hasKey, onDone }: { hasKey: boolean; onDone: (hasKey: boolean) => void }) {
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const box = useRef<HTMLInputElement>(null);
  const save = async () => {
    setBusy(true); setError("");
    try { await invoke("save_key", { key }); onDone(true); } catch (e) {
      setError(String(e)); setBusy(false);
      box.current?.focus(); box.current?.select();  // so pasting again replaces it
    }
  };
  return (
    <form className="note" onSubmit={(e) => { e.preventDefault(); if (key.trim() && !busy) save(); }}>
      <button type="button" className="link" onClick={() => openUrl(KEYS_PAGE).catch((e) => setError(String(e)))}>Create a key in the Claude Console</button>, then
      paste it here. It’s kept in this Mac’s Keychain, and API use is billed to your Console account.
      <input type="password" ref={box} autoFocus autoComplete="off" aria-label="Claude API key" placeholder="sk-ant-…" value={key}
        onChange={(e) => setKey(e.target.value)} />
      {error && <p className="error">{error}</p>}
      <div className="actions">
        <button className="action" disabled={!key.trim() || busy}>{busy ? "Checking…" : "Save key"}</button>
        <button type="button" onClick={() => onDone(hasKey)}>Cancel</button>
        {hasKey && <button type="button" className="link" onClick={() =>
          invoke("remove_key").then(() => onDone(false), (e) => setError(String(e)))}>Remove saved key</button>}
      </div>
    </form>
  );
}
