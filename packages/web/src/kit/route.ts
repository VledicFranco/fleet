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
let goingBack = false;
/** Reads the address. An entry of the history is marked once, as it is made, with whether it was opened from the canvas: the mark outlives Back, Forward and a reload. */
function arrive(): Route {
  const route = parseRoute(location.hash);
  if (history.state === null) history.replaceState({ overCanvas: shown === 'fleet' }, '');
  shown = route.name;
  goingBack = false;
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
/**
 * A dialog has an entry of the history of its own while it is open, so that Back closes it and not the page under it. It has
 * no address: what it asks is nobody's link.
 */
export function useBackCloses(open: boolean, close: () => void): void {
  useEffect(() => {
    if (!open) return;
    dialogs++;
    if (!entry().dialog) history.pushState({ ...entry(), dialog: true }, '');
    const back = () => { if (!entry().dialog) close(); };
    window.addEventListener('popstate', back);
    return () => {
      dialogs--;
      window.removeEventListener('popstate', back);
      // Closed another way: its entry goes too, unless the page went on from it (navigate took its place).
      setTimeout(() => { if (!dialogs && entry().dialog) history.back(); });
    };
  }, [open]);
}

/** `instead`: in the place of the page on show, which «back» then does not return to. */
export function navigate(path: string, instead = false): void {
  if (instead || entry().dialog) location.replace(`#${path}`); else location.hash = `#${path}`;
}

/** Closes the panel on show: a step back when it was opened from the canvas, else its address becomes the canvas's. */
export function closePanel(): void {
  if (goingBack || parseRoute(location.hash).name === 'fleet') return;
  if (entry().overCanvas) { goingBack = true; history.back(); } else location.replace('#/');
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
