// What the page remembers on the hub (ADR-016): the same on every device, there after any redeploy. Each key is listed
// in SAVED_KEYS; a view reads it with `saved` or `useSaved` and writes it with `save`. The browser keeps a copy, so reads
// are immediate and a value saved while the hub is away is sent once it is back; until then this browser's copy wins.
// For what belongs to one device or one tab (a layout, the sound, a draft) use `useLocal` (store.ts) instead.
import { useState } from 'react';
import { ApiError, get, put } from './api.ts';

export const SAVED_KEYS = ['recentCwds', 'ns.node', 'ns.model', 'ns.mode', 'ns.autoRotate', 'lysica.seen'] as const;
export type SavedKey = (typeof SAVED_KEYS)[number];

/** The browser's storage, or this page's memory when there is none (private mode). */
const memory = new Map<string, string>();
const read = (k: string): string | null => { try { return localStorage.getItem(`fleet.${k}`) ?? memory.get(k) ?? null; } catch { return memory.get(k) ?? null; } };
const write = (k: string, raw: string): void => { memory.set(k, raw); try { localStorage.setItem(`fleet.${k}`, raw); } catch { /* private mode */ } };
const parse = (raw: string | null): unknown => { try { return raw === null ? undefined : JSON.parse(raw); } catch { return undefined; } };

const UNSENT = 'unsent';
const unsent = (): string[] => { const v = parse(read(UNSENT)); return Array.isArray(v) ? v.filter((x) => (SAVED_KEYS as readonly unknown[]).includes(x)) : []; };
const setUnsent = (keys: Iterable<string>) => write(UNSENT, JSON.stringify([...new Set(keys)]));

const SEND_MS = 400;
const RETRY_MS = 5000;
let timer: ReturnType<typeof setTimeout> | null = null;
const later = (ms: number) => { timer ??= setTimeout(() => { timer = null; void send(); }, ms); };

async function send(): Promise<void> {
  for (const k of unsent()) {
    const raw = read(k);
    try {
      if (raw !== null) await put(`/api/state/${k}`, { value: parse(raw) });
      if (read(k) === raw) setUnsent(unsent().filter((x) => x !== k)); else later(SEND_MS); // saved again meanwhile
    } catch (e) {
      // Refused (a hub from before this route, after a rollback): kept, and sent when the page next opens.
      if (!(e instanceof ApiError) || e.status === 401 || e.status >= 500) later(RETRY_MS);
      return;
    }
  }
}

export function saved<T>(key: SavedKey, initial: T): T {
  const v = parse(read(key));
  return v === undefined || v === null ? initial : (v as T);
}

export function save(key: SavedKey, value: unknown): void {
  write(key, JSON.stringify(value));
  setUnsent([...unsent(), key]);
  later(SEND_MS);
}

/** `useState` for a saved key. */
export function useSaved<T>(key: SavedKey, initial: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => saved(key, initial));
  return [v, (next) => { setV(next); save(key, next); }];
}

/**
 * Takes the hub's values, before the page is drawn. A key this browser could not send yet keeps its own value, and one
 * the hub has never had is sent to it. Never rejects: without an answer the browser's copy serves.
 */
export async function loadSaved(timeoutMs = 2000): Promise<void> {
  let values: Record<string, unknown>;
  try { values = (await get<{ values: Record<string, unknown> }>('/api/state', AbortSignal.timeout(timeoutMs))).values; } catch { return; }
  const own = new Set(unsent());
  for (const k of SAVED_KEYS) {
    if (own.has(k)) continue;
    if (values[k] !== undefined) write(k, JSON.stringify(values[k])); else if (read(k) !== null) own.add(k);
  }
  setUnsent(own);
  if (own.size) later(0);
}

const MAX_RECENT = 6;
export function recentCwds(nodeId: string): string[] {
  const all = saved<Record<string, string[]>>('recentCwds', {});
  return Array.isArray(all[nodeId]) ? all[nodeId].slice(0, MAX_RECENT) : [];
}
export function rememberCwd(nodeId: string, cwd: string): void {
  save('recentCwds', { ...saved<Record<string, string[]>>('recentCwds', {}), [nodeId]: [cwd, ...recentCwds(nodeId).filter((c) => c !== cwd)].slice(0, MAX_RECENT) });
}
