// What each session and computer takes (O-12, `GET /api/resources`), read once for the whole page however many views show it: as
// often as a computer reports, while a view asks for it (the map always does) and the page is looked at. What cannot be read is not known: no
// figure is shown then, never an old one or a zero.
import { useSyncExternalStore } from 'react';
import type { NodeResources, NodeUse } from '@fleet/protocol';
import { get } from './api.ts';

/** A computer reports as often (@fleet/node resources). */
const EVERY_MS = 10_000;

let latest: readonly NodeResources[] = [];
/** Whether `latest` is a reading: one came, and none failed or was dropped since. Until then nothing is known, which is not «no computer is full». */
let known = false;
/** The question on its way; dropped, whatever it answers, once the page is left. */
let asking: AbortController | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
const listeners = new Set<() => void>();

function tell(now: readonly NodeResources[], is = false): void {
  latest = now;
  known = is;
  for (const f of listeners) f();
}

function drop(): void { asking?.abort(); asking = null; }

async function read(): Promise<void> {
  if (document.hidden) { // whoever comes back sees no figure of when they left
    drop();
    if (latest.length || known) tell([]);
    return;
  }
  if (asking) return;
  const mine = asking = new AbortController(), late = setTimeout(() => mine.abort(), EVERY_MS - 1000);
  let now: readonly NodeResources[] | null = null;
  try { now = (await get<{ nodes?: NodeResources[] }>('/api/resources', mine.signal)).nodes ?? []; } catch { /* a hub that is away, or from before it: not known */ }
  clearTimeout(late);
  if (asking !== mine) return;
  asking = null;
  tell(now ?? [], now !== null);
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
    known = false;
  };
}

/** What `pick` makes of the last reading of every computer: a text or a part of the reading itself, so a view is drawn again only when that changed. */
export function useResources<T>(pick: (nodes: readonly NodeResources[]) => T): T {
  return useSyncExternalStore(subscribe, () => pick(latest));
}

/** Whether the last reading is there: false before the first, after one that failed, and from the moment the page is left until it is read again. */
export const useResourcesKnown = (): boolean => useSyncExternalStore(subscribe, () => known);

/** A computer's own part of its last reading; null when it is not known. */
export const useNodeUse = (id: string): NodeUse | null => useResources((nodes) => nodes.find((n) => n.nodeId === id)?.node ?? null);
