// What the page remembers on the hub (ADR-016): the same on every device, there after any redeploy. Each key is listed
// in SAVED_KEYS; a view reads it with `saved` or `useSaved` and writes it with `save`. The browser keeps a copy, so reads
// are immediate and a value saved while the hub is away is sent once it is back; until then this browser's copy wins.
// For what belongs to one device or one tab (a layout, the sound, a draft) use `useLocal` or `useDraft` (store.ts) instead.
import { useState } from 'react';
import { ApiError, get, put } from './api.ts';

export const SAVED_KEYS = ['ns.node', 'ns.model', 'ns.mode', 'ns.autoRotate', 'lysica.seen'] as const;
/**
 * One key for each thing in them (a computer's recent folders, a zone's place), so that a page open for days writes over
 * nothing but what it changed.
 */
const FAMILIES = ['recentCwds', 'canvas.wide', 'canvas.tall'] as const;
type Family = (typeof FAMILIES)[number];
export type SavedKey = (typeof SAVED_KEYS)[number] | `${Family}.${string}`;
const isKey = (k: unknown): k is SavedKey => typeof k === 'string' && ((SAVED_KEYS as readonly string[]).includes(k) || FAMILIES.some((f) => k.startsWith(`${f}.`)));

/** The browser's storage, or this page's memory when there is none (private mode). */
const memory = new Map<string, string>();
const read = (k: string): string | null => { try { return localStorage.getItem(`fleet.${k}`) ?? memory.get(k) ?? null; } catch { return memory.get(k) ?? null; } };
const write = (k: string, raw: string): void => { memory.set(k, raw); try { localStorage.setItem(`fleet.${k}`, raw); } catch { /* private mode */ } };
const parse = (raw: string | null): unknown => { try { return raw === null ? undefined : JSON.parse(raw); } catch { return undefined; } };

const UNSENT = 'unsent';
const unsent = (): SavedKey[] => { const v = parse(read(UNSENT)); return Array.isArray(v) ? v.filter(isKey) : []; };
const setUnsent = (keys: Iterable<string>) => write(UNSENT, JSON.stringify([...new Set(keys)]));

const SEND_MS = 400;
const RETRY_MS = 5000;
let timer: ReturnType<typeof setTimeout> | null = null;
const later = (ms: number) => { timer ??= setTimeout(() => { timer = null; void send(); }, ms); };

const fromHub = async (ms: number) => (await get<{ values: Record<string, unknown> }>('/api/state', AbortSignal.timeout(ms))).values;

async function send(): Promise<void> {
  for (const k of unsent()) {
    let raw = read(k);
    try {
      // The last reply seen only moves forward: a page open for days may know less than the hub.
      if (k === 'lysica.seen') {
        const theirs = (await fromHub(5000))[k];
        raw = read(k); // it may have moved on meanwhile
        if (Number(theirs) >= Number(raw)) { write(k, JSON.stringify(theirs)); setUnsent(unsent().filter((x) => x !== k)); continue; }
      }
      if (raw !== null) await put(`/api/state/${k}`, { value: parse(raw) });
      if (read(k) === raw) setUnsent(unsent().filter((x) => x !== k)); else later(SEND_MS); // saved again meanwhile
    } catch (e) {
      // Refused (a hub from before this route, after a rollback; a value too large): it stays here, is tried when the
      // page next opens, and holds up no other key.
      if (e instanceof ApiError && e.status !== 401 && e.status < 500) continue;
      later(RETRY_MS);
      return;
    }
  }
}

export function saved<T>(key: SavedKey, initial: T): T {
  const v = parse(read(key));
  return v === undefined || v === null ? initial : (v as T);
}

/** Every key of a family that has a value, by what comes after its name. */
export function savedIn<T>(family: Family): Record<string, T> {
  const keys = new Set(memory.keys());
  try { for (const k of Object.keys(localStorage)) if (k.startsWith('fleet.')) keys.add(k.slice(6)); } catch { /* private mode */ }
  const start = `${family}.`;
  return Object.fromEntries([...keys].filter((k) => k.startsWith(start)).map((k) => [k.slice(start.length), saved<T | null>(k as SavedKey, null)] as const).filter((x): x is [string, T] => x[1] !== null));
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

let answered = false;
/** Whether the hub answered as this page last took all of them (`loadSaved`): then it knows what the owner saw on their other devices. */
export const savedTold = (): boolean => answered;
/**
 * Takes the hub's values, before the page is drawn. A key this browser could not send yet keeps its own value (of the last reply seen, which only moves
 * forward, the later one is taken), and one the hub has never had is sent to it. Never rejects: without an answer the browser's copy serves.
 */
export async function loadSaved(timeoutMs = 2000): Promise<void> {
  let values: Record<string, unknown>;
  answered = false;
  try { values = await fromHub(timeoutMs); } catch { return; }
  answered = true;
  const own = new Set(unsent());
  for (const k of new Set<SavedKey>([...SAVED_KEYS, ...Object.keys(values).filter(isKey)])) {
    if (k === 'lysica.seen' && Number(values[k]) >= Number(parse(read(k)))) own.delete(k);
    if (own.has(k)) continue;
    if (values[k] !== undefined) write(k, JSON.stringify(values[k])); else if (read(k) !== null) own.add(k);
  }
  setUnsent(own);
  if (own.size) later(0);
}

/** Takes the newest reply of hers the owner saw on another device meanwhile, for a page that was out of sight and is looked at again. It only moves forward. Rejects while the hub does not answer. */
export async function seenElsewhere(): Promise<void> {
  let theirs: number;
  try { theirs = Number((await fromHub(5000))['lysica.seen']); } catch (e) { if (e instanceof ApiError && e.status !== 401 && e.status < 500) return; throw e; } // a hub from before this route
  if (theirs > (Number(parse(read('lysica.seen'))) || 0)) write('lysica.seen', JSON.stringify(theirs));
}

const MAX_RECENT = 6;
export function recentCwds(nodeId: string): string[] {
  // Before ADR-016 one key held every computer's, in this browser only.
  const before = parse(read('recentCwds')) as Record<string, string[]> | undefined;
  const list = saved<string[]>(`recentCwds.${nodeId}`, before?.[nodeId] ?? []);
  return Array.isArray(list) ? list.slice(0, MAX_RECENT) : [];
}
export function rememberCwd(nodeId: string, cwd: string): void {
  save(`recentCwds.${nodeId}`, [cwd, ...recentCwds(nodeId).filter((c) => c !== cwd)].slice(0, MAX_RECENT));
}
