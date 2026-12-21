// The commander as the page shows her (V-10): who is in force (her name, and the look whose pictures she wears), which
// persona the owner chose (null: nobody yet, so the canvas asks that first), and every persona they may choose. Read from
// the hub once the page is in, again when the hub says she changed (lysica/useLysica.ts follows its events), and from the
// answer of every change made here. A hub from before personas has no such route: it has nothing to ask, so nobody is
// asked, and she stays Lysica.
import { useSyncExternalStore } from 'react';
import type { Persona, PersonaChoice, PersonasInfo } from '@fleet/protocol';
import { ApiError, del, get, post, put } from './api.ts';
import { setCommanderName } from './name.ts';

export interface Commander {
  /** The hub answered (or has no personas): until then nobody is asked anything. */
  loaded: boolean;
  /** Her name and her look (the folder of her pictures: /<look>/), as in force. */
  name: string;
  look: string;
  /** The persona the owner chose; null while nobody chose. */
  chosen: string | null;
  inForce: string;
  personas: PersonaChoice[];
  problem: string | null;
}

let state: Commander = { loaded: false, name: 'Lysica', look: 'lysica', chosen: null, inForce: 'lysica', personas: [], problem: null };
const listeners = new Set<() => void>();
const emit = () => { for (const l of listeners) l(); };
/** The page's view of the hub's answer. */
export function commanderOf(info: PersonasInfo): Commander {
  const p = info.personas.find((x) => x.id === info.inForce);
  return { loaded: true, name: p?.name ?? 'Lysica', look: p?.look ?? 'lysica', chosen: info.chosen, inForce: info.inForce, personas: info.personas, problem: info.problem };
}
/** The persona in force as last read, when this release can no longer read her: listed so the page can show who commands,
 *  never one to choose, start from or go back to (the hub answers 404). */
export const unreadable = (p: PersonaChoice): boolean => p.builtIn && p.base !== p.id;
/** Whether a tap can make her the commander: also the one in force while the file chooses nobody, or another. */
export const canChoose = (c: Commander, p: PersonaChoice): boolean => !unreadable(p) && (p.id !== c.inForce || p.id !== c.chosen);
/** Who an undo goes back to once `id` is chosen: null when nobody chose, or the page cannot choose that one again. */
export const undoTo = (c: Commander, id: string): string | null =>
  (c.chosen !== id && c.personas.some((p) => p.id === c.chosen && !unreadable(p)) ? c.chosen : null);
const take = (info: PersonasInfo): PersonasInfo => { state = commanderOf(info); setCommanderName(state.name); emit(); return info; };
const enc = encodeURIComponent;
/** How soon a first read that failed is tried again. */
const RETRY_MS = 3000;
let retrying = false;

/** A persona as the owner writes it: the built-in one it starts from, and what it sets over it. */
export interface PersonaDraft extends Persona { base: string }

export const personas = {
  subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; },
  get: () => state,
  async load(): Promise<void> {
    try { take(await get<PersonasInfo>('/api/lysica/personas')); } catch (e) {
      if (e instanceof ApiError && e.status === 404 && !state.loaded) { state = { ...state, loaded: true, chosen: 'lysica' }; emit(); return; }
      // Another failure leaves what the page knew; until it knows who commands (no pictures meanwhile), it asks again.
      if (!state.loaded && !retrying) { retrying = true; setTimeout(() => { retrying = false; void personas.load(); }, RETRY_MS); }
    }
  },
  choose: (id: string) => post<PersonasInfo>('/api/lysica/personas/choose', { id }).then(take),
  /** A new persona of the owner's (its id comes from its name), or, with `id`, one of theirs saved again. */
  save: (persona: PersonaDraft, opts: { id?: string; choose?: boolean } = {}) => (opts.id
    ? put<PersonasInfo>(`/api/lysica/personas/${enc(opts.id)}`, { persona })
    : post<PersonasInfo & { id: string }>('/api/lysica/personas', { persona, choose: opts.choose === true })).then(take),
  remove: (id: string) => del<PersonasInfo>(`/api/lysica/personas/${enc(id)}`).then(take),
};

export function useCommander(): Commander {
  return useSyncExternalStore(personas.subscribe, personas.get);
}

/** The commander's name where no view renders it (labels built outside React). */
export const commanderName = (): string => state.name;
