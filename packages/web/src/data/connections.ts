// The browser's port to the owner's accounts as one list (E-5, docs/spec.md «Connections»): the list, and adding, changing
// and removing an account that Fleet reaches in a browser. One of a plugin arrives over the socket and is changed by plugins.ts.
import type { ConnectionKind, ConnectionList } from '@fleet/protocol';
import { del, get, post } from './api.ts';

const at = (id: string) => `/api/connections/${encodeURIComponent(id)}`;

/** What the owner writes of an account: '' is no domain. */
export interface BrowserAccountText { title: string; kind: ConnectionKind; domain?: string; purpose: string }

export const connectionsApi = {
  list: () => get<ConnectionList>('/api/connections'),
  add: (a: BrowserAccountText & { nodeId: string; profile: string }) => post<{ id: string }>('/api/connections', a),
  change: (id: string, a: Partial<BrowserAccountText>) => post(at(id), a),
  remove: (id: string) => del(at(id)),
};
