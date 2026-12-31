import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { fold } from "./filter";
import type { AiModel, AiState, Draft } from "./types";

/** Describe a set, or a change to it, and the AI you connected writes the running order from your library. */
export default function PlanSet({ draft, onAsk, ai, onAi, empty }: {
  draft?: Draft; onAsk: (prompt: string) => Promise<true | undefined>; ai: AiState; onAi: (to: AiState["connected"]) => void; empty: boolean;
}) {
  const [text, setText] = useState("");
  const [connecting, setConnecting] = useState(false);
  const since = draft?.since ?? null, on = ai.connected;
  const ask = () => {
    if (!text.trim() || since !== null) return;
    if (!on) { setConnecting(true); return; }
    onAsk(text).then((done) => done && setText(""));
  };

  return (
    <div className="ask">
      <form onSubmit={(e) => { e.preventDefault(); ask(); }}>
        <textarea rows={1} aria-label="Describe the set" value={text} maxLength={4000} disabled={since !== null}
          placeholder={empty ? "Describe the set: 2 hours, afrobeats into amapiano, start slow, peak at midnight"
            : "What should change? For example: calmer ending, more dancehall in the middle"}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); ask(); } }} />
        <button disabled={!text.trim() || since !== null}>{empty ? "Plan with AI" : "Change with AI"}</button>
      </form>
      {since !== null && <Waiting since={since} name={on?.name ?? "The AI"} />}
      {draft?.message && <p className="quiet">{draft.message}</p>}
      {draft?.error && <p className="error">{draft.error}</p>}
      {connecting
        ? <Connect ai={ai} onClose={() => setConnecting(false)} onAi={(to) => { setConnecting(false); onAi(to); }} />
        : !on
          ? <p className="quiet">Uses your own API key from Claude, OpenAI, Gemini or another service. <button className="link" onClick={() => setConnecting(true)}>Connect a key</button></p>
          : since === null && (
            <p className="quiet">{!draft?.message && !draft?.error && `Sends your song list with its tags and play counts, your crate names and this set’s notes to ${on.name}, never the music.${on.provider === "anthropic" ? " Roughly 20 to 50 cents each time." : ""} `}
              Using {on.name === "Claude" ? "Claude" : `${on.model} from ${on.name}`}. <button className="link" onClick={() => setConnecting(true)}>Change</button></p>
          )}
    </div>
  );
}

function Waiting({ since, name }: { since: number; name: string }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  return <p className="quiet" role="status">{name} is going through your library, {Math.max(0, Math.round((now - since) / 1000))} s. You can keep using the app.</p>;
}

const priced = (m: AiModel) => (m.price ? `$${m.price[0]} in, $${m.price[1]} out per million tokens` : "");

/** Choose a service, paste its key and, except for Claude, pick a model from the ones that key can use. */
export function Connect({ ai, onAi, onClose }: { ai: AiState; onAi: (to: AiState["connected"]) => void; onClose: () => void }) {
  const [provider, setProvider] = useState(ai.connected?.provider ?? "anthropic");
  const [key, setKey] = useState("");
  const [base, setBase] = useState("");
  const [models, setModels] = useState<AiModel[] | null>(null);
  const [model, setModel] = useState("");
  const [find, setFind] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const box = useRef<HTMLInputElement>(null);
  const now = ai.providers.find((p) => p.id === provider)!;
  const other = provider === "other", saved = ai.connected?.provider === provider;
  const shown = useMemo(() => {
    const words = fold(find).split(/\s+/).filter(Boolean);
    return (models ?? []).filter((m) => words.every((w) => fold(`${m.id} ${m.name}`).includes(w)));
  }, [models, find]);
  const picked = shown.find((m) => m.id === model);
  const reset = () => { setModels(null); setModel(""); setFind(""); setError(""); };
  const ready = !busy && (models ? !!picked : other ? !!base.trim() || saved : !!key.trim() || saved);

  const go = async () => {
    setBusy(true); setError("");
    const link = { provider, key, base: other ? base : null };
    try {
      if (provider !== "anthropic" && !models) {
        const list = await invoke<AiModel[]>("check_key", { ask: link });
        setModels(list);
        if (saved && list.some((m) => m.id === ai.connected!.model)) setModel(ai.connected!.model);
        setBusy(false);
      } else onAi(await invoke<AiState["connected"]>("save_key", { ask: { ...link, model } }));
    } catch (e) {
      setError(String(e)); setBusy(false);
      if (!models) { box.current?.focus(); box.current?.select(); }  // so pasting again replaces it
    }
  };
  return (
    <form className="note connect" onSubmit={(e) => { e.preventDefault(); if (ready) go(); }}>
      <label><span>Service</span>
        <select value={provider} disabled={busy} onChange={(e) => { setProvider(e.target.value); setKey(""); reset(); }}>
          {ai.providers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        {now.keys && <button type="button" className="link" onClick={() => openUrl(now.keys!).catch((e) => setError(String(e)))}>Get a key</button>}
      </label>
      {other && <label><span>Address</span>
        <input aria-label="Service address" placeholder={saved ? "Leave empty to keep the saved address" : "https://api.example.com/v1, or http://localhost:11434/v1"} value={base} disabled={busy} spellCheck={false}
          onChange={(e) => { setBase(e.target.value); reset(); }} /></label>}
      <label><span>API key</span>
        <input type="password" ref={box} autoFocus autoComplete="off" aria-label="API key" value={key} disabled={busy}
          placeholder={saved ? "Leave empty to keep the saved key" : other ? "Not needed for most models on this Mac" : now.starts[0] ? `${now.starts[0]}…` : ""}
          onChange={(e) => {
            const v = e.target.value.trim(), theirs = !other && ai.providers.find((p) => p.starts.some((s) => v.startsWith(s)));
            setKey(e.target.value); reset();
            if (theirs) setProvider(theirs.id);  // the key says which service it's for
          }} /></label>
      {models && <label><span>Model</span>
        <div className="models">
          {models.length > 8 && <input autoFocus aria-label="Find a model" placeholder={`Find one of ${models.length} models`} value={find} onChange={(e) => setFind(e.target.value)} />}
          <select size={6} aria-label="Model" value={picked ? model : ""} onChange={(e) => setModel(e.target.value)}>
            {shown.map((m) => <option key={m.id} value={m.id} title={priced(m)}>{m.name}{m.price ? `  ·  $${m.price[0]} / $${m.price[1]}` : ""}</option>)}
          </select>
          <small>{!shown.length ? `No model matches “${find}”.` : picked ? [picked.id, priced(picked)].filter(Boolean).join(". ") : "Newest first. Larger models usually plan better sets."}</small>
        </div></label>}
      <p className="quiet">The key is kept in this Mac’s Keychain{provider === "anthropic" ? ". API use is billed to your Claude Console account" : other ? " and only sent to that address" : `. ${now.name} bills you for what you use`}.</p>
      {error && <p className="error">{error}</p>}
      <div className="actions">
        <button className="action" disabled={!ready}>{busy ? "Checking…" : provider === "anthropic" ? "Save key" : models ? "Use this model" : "Choose a model"}</button>
        <button type="button" onClick={onClose}>Cancel</button>
        {ai.connected && <button type="button" className="link" disabled={busy} onClick={() =>
          invoke("remove_key").then(() => onAi(null), (e) => setError(String(e)))}>Remove saved key</button>}
      </div>
    </form>
  );
}
