// Hooks every view uses: the live fleet state from the hub socket, the hash route, and a periodic re-render for
// relative times. The canvas is always there (`#/`); every other route is a panel over it, so Back closes it, and
// closing one goes back too (closePanel): Back never opens again what the owner closed.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { wsManager, type StoreState } from '../data/index.ts';

export function useFleet(): StoreState {
  return useSyncExternalStore(wsManager.subscribe, wsManager.getState);
}

export type Route =
  | { name: 'fleet' | 'list' | 'lysica' | 'audit' | 'vault' | 'accounts' | 'computers' }
  | { name: 'session'; id: string }
  /** A plugin's card, opened. */
  | { name: 'card'; plugin: string; instance: string | null; card: string }
  /** The plugins and their connections; `connect`: the form for a new account of that plugin, `edit`: that connection's. */
  | { name: 'plugins'; connect: string | null; edit: string | null };
export type PanelName = Exclude<Route['name'], 'fleet'>;

const PLAIN = ['list', 'lysica', 'audit', 'vault', 'accounts', 'computers'] as const;
const NONE = '-';

export function parseRoute(hash: string): Route {
  let parts: string[];
  try { parts = hash.replace(/^#?\/?/, '').split(/[?#]/)[0].split('/').map(decodeURIComponent); } catch { return { name: 'fleet' }; }
  const [name, a, b, c] = parts;
  const plain = PLAIN.find((p) => p === name);
  if (plain) return { name: plain };
  if (name === 'session' && a) return { name, id: a };
  if (name === 'card' && a && b && c) return { name, plugin: a, instance: b === NONE ? null : b, card: c };
  if (name === 'plugins') return { name, connect: a === 'new' && b ? b : null, edit: a && a !== 'new' ? a : null };
  return { name: 'fleet' };
}

const enc = encodeURIComponent;
export const sessionPath = (id: string): string => `/session/${enc(id)}`;
export const connectPath = (plugin: string): string => `/plugins/new/${enc(plugin)}`;
export const connectionPath = (id: string): string => `/plugins/${enc(id)}`;
export const cardPath = (plugin: string, instance: string | null | undefined, card: string): string => `/card/${enc(plugin)}/${enc(instance ?? NONE)}/${enc(card)}`;

let shown: Route['name'] | null = null;
/** Reads the address. An entry of the history is marked once, as it is made, with whether it was opened from the canvas: the mark outlives Back, Forward and a reload. */
function arrive(): Route {
  const route = parseRoute(location.hash);
  if (history.state === null) history.replaceState({ overCanvas: shown === 'fleet' }, '');
  shown = route.name;
  return route;
}

export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(arrive);
  useEffect(() => {
    const on = () => setRoute(arrive());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}

interface Entry { overCanvas?: boolean; dialog?: boolean }
const entry = (): Entry => (history.state as Entry | null) ?? {};
let dialogs = 0;
/** The address of a panel asked to close while a dialog stood over it: it closes once the dialog has, if it is still there. */
let closeAfter: string | null = null;
/**
 * What waits, in turn, for a step back of ours (off a closed dialog's entry, or out of a panel) while it is on its way; null
 * when none is. A step lands a moment after it is asked: what came meanwhile and were done at once would step from the wrong
 * place, or be undone by it. Every move to a page goes through navigate and every link to one is a PageLink, so it waits
 * too. A step with nothing behind it would hold all that for good; ours step only off an entry we put over another (a
 * dialog's, a panel opened from the canvas), and a time limit would bring the race back on a loaded machine.
 */
let stepping: Array<() => void> | null = null;
/** Ends the step on its way, its listeners with it: for `freshPage`. */
let endStep: (() => void) | null = null;
/** Keeps `then` for after the step on its way, if one is: true when it did. */
const inTurn = (then: () => void): boolean => !!stepping?.push(then);
/** One step back; once it has landed, what waited runs in turn, and what starts a step of its own holds the rest for it. */
function stepBack(): void {
  const waiting: Array<() => void> = [];
  stepping = waiting;
  const end = () => { window.removeEventListener('popstate', landed); window.removeEventListener('pageshow', away); stepping = null; endStep = null; };
  endStep = end;
  const landed = () => {
    end();
    while (waiting.length && !stepping) waiting.shift()!();
    stepping?.push(...waiting);
  };
  // The step left the page and Forward brought it back as it was (the browser's cache): what waited is from before.
  const away = (e: Event) => { if ((e as PageTransitionEvent).persisted) end(); };
  window.addEventListener('popstate', landed);
  window.addEventListener('pageshow', away);
  history.back();
}
/**
 * For kit/route.test.ts alone, and not through the kit's door: this module as a page just loaded has it, no step on its
 * way and nothing waiting, so a case that failed leaves nothing to the next.
 */
export function freshPage(): void { endStep?.(); shown = null; dialogs = 0; closeAfter = null; }
/** Steps back off a closed dialog's entry, if it is still there once no step is on its way. */
function offDialog(): void {
  if (!inTurn(offDialog) && !dialogs && entry().dialog) stepBack();
}
/**
 * A dialog has an entry of the history of its own while it is open, so that Back closes it and not the page under it. It has
 * no address: what it asks is nobody's link.
 */
export function useBackCloses(open: boolean, close: () => void): void {
  useEffect(() => {
    if (!open) return;
    dialogs++;
    let shut = false;
    const back = () => { if (!entry().dialog) close(); };
    // Its entry, once no step is on its way: one landing now would take the entry it is given and close it.
    const begin = () => {
      if (shut) return;
      if (!entry().dialog) history.pushState({ ...entry(), dialog: true }, '');
      window.addEventListener('popstate', back);
    };
    if (!inTurn(begin)) begin();
    return () => {
      shut = true;
      dialogs--;
      window.removeEventListener('popstate', back);
      // Closed another way: its entry goes too, unless the page went on from it (navigate took its place), and so does the
      // panel that was asked to close meanwhile, if the owner is still on it (Back closes the dialog and keeps the page).
      setTimeout(() => {
        if (dialogs) return;
        const close = closeAfter !== null && closeAfter === location.hash;
        closeAfter = null;
        if (close) closePanel(); else offDialog();
      });
    };
  }, [open]);
}

/** `instead`: in the place of the page on show, which «back» then does not return to. */
export function navigate(path: string, instead = false): void {
  if (inTurn(() => navigate(path, instead))) return;
  if (entry().dialog) { location.replace(`#${path}`); return; }
  // Marked as it is made, from where it was made: what comes before its hashchange (an Escape in turn) reads it. The
  // address on show makes no entry and keeps its mark (opened from the canvas or not); a page put in the place of the one
  // on show stands where that one stood, over the canvas if it was (a connection's card in its form's place).
  const over = instead ? !!entry().overCanvas : parseRoute(location.hash).name === 'fleet';
  if (instead) location.replace(`#${path}`); else location.hash = `#${path}`;
  if (history.state === null) history.replaceState({ overCanvas: over }, '');
}

/** Closes the panel on show: a step back when it was opened from the canvas, else its address becomes the canvas's. */
export function closePanel(): void { closing(dialogs > 0); }
/**
 * `under`: a dialog stood over the panel when it was asked to close, which then waits for it. Read then, not when its turn
 * comes: a dialog opened while a step was on its way (Escape, then N) opens after the panel has closed, over the canvas.
 */
function closing(under: boolean): void {
  if (inTurn(() => closing(under))) return;
  if (under && dialogs) { closeAfter = location.hash; return; }
  // A dialog's entry still there (closed just now, or come back to by Back, Forward or a reload): off it first, for a step
  // back from it lands on this panel and does not leave it.
  if (entry().dialog) { stepBack(); inTurn(() => closing(false)); return; }
  if (parseRoute(location.hash).name === 'fleet') return;
  if (entry().overCanvas) stepBack(); else location.replace('#/');
}

/** Re-render every `ms` (for relative timestamps). */
export function useTick(ms = 15000): void {
  const [, set] = useState(0);
  useEffect(() => {
    const t = setInterval(() => set((x) => x + 1), ms);
    return () => clearInterval(t);
  }, [ms]);
}

/** When what the page shows was last true, once the hub has been out of reach for a moment (a release hands over in less). */
export function useLost(): string | null {
  const { connected, loaded, asOf } = useFleet();
  const [lost, setLost] = useState(false);
  useEffect(() => {
    if (connected) { setLost(false); return; }
    const t = setTimeout(() => setLost(true), 1500);
    return () => clearTimeout(t);
  }, [connected]);
  return lost && loaded ? asOf : null;
}

/** Whether a CSS media query holds now. */
export function useMedia(query: string): boolean {
  const [on, setOn] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const m = matchMedia(query);
    const change = () => setOn(m.matches);
    change();
    m.addEventListener('change', change);
    return () => m.removeEventListener('change', change);
  }, [query]);
  return on;
}
