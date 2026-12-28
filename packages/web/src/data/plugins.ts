// The browser's port to the plugins (ADR-017, docs/spec.md «Plugins»): connecting, changing and removing an account,
// logging in on a provider's own page, and a card's buttons. What the plugins show arrives over the socket (ws.ts). Views
// never fetch; they call these. The hub does it all by the owner's cookie: nothing here decides who may.
import type { PluginState, WordsGrant } from '@fleet/protocol';
import { del, post, put } from './api.ts';

const enc = encodeURIComponent;
const at = (id: string) => `/api/plugins/connections/${enc(id)}`;

/** The button of a card, or of one of its items. `at`: how old what the owner saw was, so nothing newer is answered. */
export interface Press { plugin: string; instance: string | null; card: string; item: string | null; action: string; at: string | null }
/** Where an account belongs and what it is for (E-5); '' takes it away. */
export interface Place { domain?: string; purpose?: string }
export interface ConnectionChange extends Place { title?: string; enabled?: boolean; words?: WordsGrant; values?: Record<string, unknown> }

export const pluginsApi = {
  connect: (plugin: string, title: string, values: Record<string, unknown>, place: Place = {}) => post<{ id: string }>('/api/plugins/connections', { plugin, title, values, ...place }),
  change: (id: string, change: ConnectionChange) => post(at(id), change),
  remove: (id: string) => del(at(id)),
  /** Start it again, or read it now. */
  again: (id: string) => post(`${at(id)}/again`),
  /** The provider's page to log in at, or null when this account needs none. */
  login: (id: string) => post<{ url: string | null }>(`${at(id)}/login`, { page: location.origin }),
  finish: (state: string, code: string) => post<{ id: string }>('/api/plugins/login', { state, code }),
  /** `mark`: this tap's own (`newMark`), by which it counts once also where the browser sends it twice; so has its «Undo». */
  press: ({ plugin, ...target }: Press, mark: string) => post<{ message?: string; undo?: string }>(`/api/plugins/act/${enc(plugin)}`, { ...target, mark }),
  /** Takes back what a press just did, while the hub still can. */
  undo: (name: string, mark: string) => post(`/api/plugins/undo/${enc(name)}`, { mark }),
  zone: (zone: string) => put('/api/plugins/zone', { zone }),
};

/** The list with `next` in it, in the place it had; a plugin that is gone from the release and has nothing left goes. */
export function withPlugin(list: PluginState[], next: PluginState): PluginState[] {
  if (!next.info && !next.instances.length) return list.filter((p) => p.id !== next.id);
  const i = list.findIndex((p) => p.id === next.id);
  return i < 0 ? [...list, next] : list.map((p, k) => (k === i ? next : p));
}
