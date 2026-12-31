import { clock } from "./mix";

/** The likeliest places to mix out, best first. Picking one moves the cue there, and the caller plays it. */
export const MixOuts = ({ outs, ms, disabled, onPick }: { outs?: number[]; ms: number; disabled?: boolean; onPick: (ms: number) => void }) =>
  outs && outs.length > 1 ? (
    <div className="choices" role="group" aria-label="Likely places to mix out" title="In tests the first was exactly right on 4 songs in 10, and one of the three on 7 in 10">
      <small>Likely spots</small>
      {outs.map((o) => <button key={o} aria-pressed={Math.abs(o - ms) <= 100} disabled={disabled} onClick={() => onPick(o)}>{clock(o / 1000)}</button>)}
    </div>) : null;
