// What each session and computer takes (O-12, `GET /api/resources`), read once for the whole page however many views show it: as
// often as a computer reports, while a view asks for it (the map always does) and the page is looked at. What cannot be read is not known: no
// figure is shown then, never an old one or a zero.
import { useSyncExternalStore } from 'react';
import type { NodeResources, NodeUse } from '@fleet/protocol';
import { get } from './api.ts';

/** A computer reports as often (@fleet/node resources). */
const EVERY_MS = 10_000;

let latest: readonly NodeResources[] = [];
/** The question on its way; dropped, whatever it answers, once the page is left. */
let asking: AbortController | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
const listeners = new Set<() => void>();
/** Who is told of each reading as it is taken: the computers it names, or null when none stands: it failed, or the page is not looked at. */
const takers = new Set<(names: readonly string[] | null) => void>();

function tell(now: readonly NodeResources[]): void {
  latest = now;
  for (const f of listeners) f();
}

function drop(): void { asking?.abort(); asking = null; }

async function read(): Promise<void> {
  if (document.hidden) { // whoever comes back sees no figure of when they left
    drop();
    if (latest.length) tell([]);
    for (const f of takers) f(null);
    return;
  }
  if (asking) return;
  const mine = asking = new AbortController(), late = setTimeout(() => mine.abort(), EVERY_MS - 1000);
  let now: readonly NodeResources[] | null = null;
  try { now = (await get<{ nodes?: NodeResources[] }>('/api/resources', mine.signal)).nodes ?? []; } catch { /* a hub that is away, or from before it: not known */ }
  clearTimeout(late);
  if (asking !== mine) return;
  asking = null;
  tell(now ?? []);
  for (const f of takers) f(now ? now.map((n) => n.nodeId) : null);
}
const look = () => void read();

function subscribe(f: () => void): () => void {
  listeners.add(f);
  if (!timer) {
    timer = setInterval(look, EVERY_MS);
    document.addEventListener('visibilitychange', look);
    look();
  }
  return () => {
    listeners.delete(f);
    if (listeners.size || !timer) return;
    clearInterval(timer);
    timer = null;
    document.removeEventListener('visibilitychange', look);
    drop();
    latest = [];
  };
}

/**
 * Tells `f` of each reading as the page takes it, with the computers it names, and keeps the page reading meanwhile. Null: no reading stands, for one failed
 * or the page is not looked at, so nothing is known of any computer until the next. Returns how to end that.
 */
export function readings(f: (names: readonly string[] | null) => void): () => void {
  takers.add(f);
  const ends = subscribe(() => undefined);
  return () => { takers.delete(f); ends(); };
}

/** What `pick` makes of the last reading of every computer: a text or a part of the reading itself, so a view is drawn again only when that changed. */
export function useResources<T>(pick: (nodes: readonly NodeResources[]) => T): T {
  return useSyncExternalStore(subscribe, () => pick(latest));
}

/** A computer's own part of its last reading; null when it is not known. */
export const useNodeUse = (id: string): NodeUse | null => useResources((nodes) => nodes.find((n) => n.nodeId === id)?.node ?? null);
