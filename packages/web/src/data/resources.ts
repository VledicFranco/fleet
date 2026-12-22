// What each session and computer takes (O-12, `GET /api/resources`), read once for the whole page however many views show it: as
// often as a computer reports, only while one of them is drawn and the page is looked at. What cannot be read is not known: no
// figure is shown then, never an old one or a zero.
import { useSyncExternalStore } from 'react';
import type { NodeResources } from '@fleet/protocol';
import { get } from './api.ts';

/** A computer reports as often (@fleet/node resources). */
const EVERY_MS = 10_000;

let latest: readonly NodeResources[] = [];
let asking = false;
let timer: ReturnType<typeof setInterval> | null = null;
const listeners = new Set<() => void>();

function tell(now: readonly NodeResources[]): void {
  latest = now;
  for (const f of listeners) f();
}

async function read(): Promise<void> {
  if (document.hidden) { if (latest.length) tell([]); return; } // whoever comes back sees no figure of when they left
  if (asking) return;
  asking = true;
  let now: readonly NodeResources[] = [];
  try { now = (await get<{ nodes?: NodeResources[] }>('/api/resources', AbortSignal.timeout(EVERY_MS - 1000))).nodes ?? []; } catch { /* a hub that is away, or from before it: not known */ }
  asking = false;
  tell(listeners.size && !document.hidden ? now : []);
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
    latest = [];
  };
}

/** What `pick` makes of the last reading of every computer: a text or a part of the reading itself, so a view is drawn again only when that changed. */
export function useResources<T>(pick: (nodes: readonly NodeResources[]) => T): T {
  return useSyncExternalStore(subscribe, () => pick(latest));
}
