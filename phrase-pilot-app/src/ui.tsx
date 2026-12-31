import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent, type ReactNode } from "react";

/** State that is remembered between launches. */
export function usePersist<T>(key: string, start: T): [T, (v: T | ((old: T) => T)) => void] {
  const [value, setValue] = useState<T>(() => {
    try { const s = localStorage.getItem(key); return s === null ? start : JSON.parse(s); } catch { return start; }
  });
  useEffect(() => localStorage.setItem(key, JSON.stringify(value)), [key, value]);
  return [value, setValue];
}

/** True when a shortcut key was meant for the page, not for a text box or a button. */
export const freeKey = (e: KeyboardEvent) => !e.metaKey && !e.ctrlKey && !e.altKey &&
  (e.target === document.body || (e.target instanceof Element && e.target.matches(".list, [role=option]")));

const PATHS = {
  search: "M7 2.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9ZM10.4 10.4 14 14", chevron: "m6 4 4 4-4 4", x: "m4 4 8 8M12 4l-8 8",
  plus: "M8 3v10M3 8h10", check: "m3 8.5 3.2 3L13 4.5", crate: "M2.5 5.5h11v8h-11zM4 5.5v-3h8v3M6 8.5h4",
  folder: "M2 4h4l1.5 2H14v7H2z", smart: "M2.5 3h11L9.5 8v5l-3-1.5V8z", set: "M2.5 4h11M2.5 8h11M2.5 12h6",
  live: "M8 6.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3ZM4.6 4.6a4.8 4.8 0 0 0 0 6.8M11.4 4.6a4.8 4.8 0 0 1 0 6.8",
  library: "M3 3v10M6 3v10M9 3v10M11.5 3.3l2 9.5", pin: "M8 9.5V14M5 9.5h6L9.8 7V3H6.2v4z", more: "M3.5 8h.01M8 8h.01M12.5 8h.01",
  lock: "M4 7.5h8v6H4zM5.5 7.5V5a2.5 2.5 0 0 1 5 0v2.5", reload: "M13 8a5 5 0 1 1-1.5-3.6M13 2v3h-3", left: "M2.5 3h11v10h-11zM6 3v10", right: "M2.5 3h11v10h-11zM10 3v10",
  compare: "M5 3v10M11 3v10M2 6l3-3 3 3M8 10l3 3 3-3", columns: "M2.5 3h11v10h-11zM6.2 3v10M9.8 3v10", flag: "M4 14V2.5M4 3h8l-2 2.7L12 8.5H4",
};
export function Icon({ name }: { name: keyof typeof PATHS | "play" | "pause" }) {
  if (name === "play") return <svg className="icon solid" viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3v10l8-5z" /></svg>;
  if (name === "pause") return <svg className="icon solid" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 3h3v10H4zM9 3h3v10H9z" /></svg>;
  return <svg className="icon" viewBox="0 0 16 16" aria-hidden="true"><path d={PATHS[name]} /></svg>;
}

export type MenuItem = "-" | { head: string } |
  { label: string; run: () => void; keys?: string; disabled?: boolean; checked?: boolean; danger?: boolean; stay?: boolean };
type Open = { x: number; y: number; items: () => MenuItem[]; back: Element | null };
let show: (m: Open) => void = () => {};

/** Opens a menu at the pointer, or under the button that was pressed. */
export function openMenu(e: MouseEvent, items: () => MenuItem[]) {
  e.preventDefault(); e.stopPropagation();
  const r = e.currentTarget.getBoundingClientRect();
  const under = e.type !== "contextmenu";
  show({ x: under ? r.left : e.clientX, y: under ? r.bottom + 4 : e.clientY, items, back: document.activeElement });
}

export function MenuHost() {
  const [menu, setMenu] = useState<Open | null>(null);
  const [, redraw] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  show = setMenu;
  const close = () => { if (menu?.back instanceof HTMLElement) menu.back.focus({ preventScroll: true }); setMenu(null); };
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !menu) return;
    el.style.left = `${Math.max(6, Math.min(menu.x, innerWidth - el.offsetWidth - 6))}px`;
    el.style.top = `${Math.max(6, Math.min(menu.y, innerHeight - el.offsetHeight - 6))}px`;
    el.focus();
  }, [menu]);
  if (!menu) return null;
  const step = (d: number) => {
    const all = [...box.current!.querySelectorAll<HTMLButtonElement>("button:enabled")];
    all[(all.indexOf(document.activeElement as HTMLButtonElement) + d + all.length + (d < 0 && document.activeElement === box.current ? 1 : 0)) % all.length]?.focus();
  };
  return (
    <div className="shade" onPointerDown={(e) => e.target === e.currentTarget && close()} onContextMenu={(e) => { e.preventDefault(); close(); }}>
      <div className="menu" role="menu" tabIndex={-1} ref={box} onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") close();
        if (e.key === "ArrowDown") { e.preventDefault(); step(1); }
        if (e.key === "ArrowUp") { e.preventDefault(); step(-1); }
      }}>
        {menu.items().map((m, i) => m === "-" ? <hr key={i} /> : "head" in m ? <p key={i}>{m.head}</p> : (
          <button key={i} role={m.checked === undefined ? "menuitem" : "menuitemcheckbox"} aria-checked={m.checked} disabled={m.disabled} className={m.danger ? "danger" : ""}
            onMouseEnter={(e) => e.currentTarget.focus()} onClick={() => { m.run(); if (m.stay) setTimeout(() => redraw((n) => n + 1)); else close(); }}>
            <i>{m.checked && <Icon name="check" />}</i><span>{m.label}</span>{m.keys && <kbd>{m.keys}</kbd>}
          </button>
        ))}
      </div>
    </div>
  );
}

/** A window over the app. Escape or a click outside closes it. */
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const press = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    window.addEventListener("keydown", press, true);
    return () => window.removeEventListener("keydown", press, true);
  }, [onClose]);
  return (
    <div className="shade dim" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label={title}>
        <h2>{title}</h2>
        {children}
        <div className="actions"><button className="action" autoFocus onClick={onClose}>Done</button></div>
      </div>
    </div>
  );
}

/** The line between two panels. Drag it, use the arrow keys, or double-click for the usual width. */
export function Divider({ label, width, onWidth, min, max, usual, side }: {
  label: string; width: number; onWidth: (w: number) => void; min: number; max: number; usual: number; side: "left" | "right";
}) {
  const from = useRef<{ x: number; w: number } | null>(null);
  const set = (w: number) => onWidth(Math.round(Math.min(max, Math.max(min, w))));
  const sign = side === "left" ? 1 : -1;
  return (
    <div className={`divider ${side}`} role="separator" aria-orientation="vertical" aria-label={label} tabIndex={0}
      aria-valuenow={width} aria-valuemin={min} aria-valuemax={max}
      onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); from.current = { x: e.clientX, w: width }; }}
      onPointerMove={(e) => from.current && set(from.current.w + sign * (e.clientX - from.current.x))}
      onPointerUp={() => { from.current = null; }} onDoubleClick={() => onWidth(usual)}
      onKeyDown={(e) => { const d = e.key === "ArrowRight" ? 12 : e.key === "ArrowLeft" ? -12 : 0; if (d) { e.preventDefault(); set(width + sign * d); } }} />
  );
}

export const level = (e: number) => (e >= 8 ? "high" : e >= 4 ? "mid" : "low");

/** Appears after a few seconds of waiting: macOS holds files back until its permission question is answered. */
export function Slow() {
  const [on, setOn] = useState(false);
  useEffect(() => { const t = window.setTimeout(() => setOn(true), 6000); return () => clearTimeout(t); }, []);
  return on ? <span role="status">This is taking a while. If macOS is asking whether Phrase Pilot may open a folder, choose Allow.</span> : null;
}

/** Energy as a number and a bar. A dash means it hasn't been measured. */
export const Energy = ({ value, rated }: { value: number | null; rated?: boolean }) => value
  ? <span className={`energy ${level(value)}`} title={rated ? `Energy ${value} of 10, your own rating` : `Energy about ${value} of 10. An estimate of how dense it sounds, often too low for sparse songs`}><b>{value}</b><i><u style={{ width: `${value * 10}%` }} /></i></span>
  : <span className="none" title="Energy hasn’t been measured">–</span>;

/** Which version this is, when that is known. */
export const Version = ({ label }: { label: string }) => label
  ? <small className={`version ${label}`} title={label === "clean" ? "Clean version, from its name or your mark" : "Explicit version, from its name or your mark"}>{label === "clean" ? "Clean" : "Explicit"}</small> : null;

/** Where the energy starts and ends on a scale of 10, so a jump from 4 to 8 looks different from 4 to 5. */
export function EnergyShift({ from, to }: { from: number | null; to: number | null }) {
  if (!from || !to) return <span className="shift none" title="Energy hasn’t been measured for both songs">energy ?</span>;
  const [a, b] = [Math.min(from, to), Math.max(from, to)];
  const way = to > from ? "up" : to < from ? "down" : "flat";
  return (
    <span className={`shift ${way}`} title={`Energy about ${from} to ${to}, estimated from the sound`}>
      <i>{Array.from({ length: 10 }, (_, i) => <u key={i} className={i + 1 === from ? "from" : i + 1 >= a && i + 1 <= b ? "on" : ""} />)}</i>
      <b>{from === to ? `${to}` : `${from}→${to}`}</b>
    </span>
  );
}

/** A part of the inspector that can be folded away. */
export function Section({ id, title, aside, children }: { id: string; title: string; aside?: ReactNode; children: ReactNode }) {
  const [open, setOpen] = usePersist(`section:${id}`, true);
  return (
    <section className={open ? "open" : ""}>
      <header><button aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="chevron" />{title}</button>{open && aside}</header>
      {open && children}
    </section>
  );
}

/** Width of an element, kept up to date. */
export function useWidth<T extends HTMLElement>(): [(el: T | null) => void, number] {
  const [width, setWidth] = useState(0);
  const stop = useRef(() => {});
  const ref = useCallback((el: T | null) => {
    stop.current();
    if (!el) return;
    const watch = new ResizeObserver(() => setWidth(el.clientWidth));
    watch.observe(el); setWidth(el.clientWidth);
    stop.current = () => watch.disconnect();
  }, []);
  return [ref, width];
}

export type Press = PointerEvent<HTMLElement>;
/** Songs being dragged from the list. The browser hides drag data until the drop, so it is kept here. */
export const dragged = { paths: [] as string[] };
