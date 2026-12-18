// The port to the hub's vault (ADR-010, docs/spec.md «Vault»): the owner's secrets as names and notes, one value at a
// time behind the password, and the browser profiles sessions have used with whether agents may use each (the owner
// opens or closes one). Values are returned to the caller and never kept here.
import type { VaultEntry } from '@fleet/protocol';
import { api, del, get, post, put } from './api.ts';

/** Where the vault's master key lives: the OS keychain, or a key file in the hub's data folder. */
export type VaultKeySource = 'keychain' | 'file';
export interface VaultList { key: VaultKeySource; secrets: VaultEntry[] }
/** `agents`: Lysica may start a session with this profile (off until the owner opens it). */
export interface BrowserProfile { nodeId: string; name: string; inUse: string | null; agents: boolean }

const at = (name: string) => `/api/vault/${encodeURIComponent(name)}`;

export const vault = {
  list: () => get<VaultList>('/api/vault'),
  /** Adds or replaces (the hub refuses a bad name, an empty value or a Claude credential with 400). */
  put: (name: string, body: { value: string; note?: string; agents?: boolean }) => put<VaultEntry>(at(name), body),
  /** 401 here means the password was wrong, not that the owner is logged out. */
  reveal: (name: string, password: string) => api<{ value: string }>('POST', `${at(name)}/reveal`, { password }, undefined, { passwordCheck: true }).then((r) => r.value),
  remove: (name: string) => del<{ ok: true }>(at(name)),
  profiles: () => get<{ profiles: BrowserProfile[] }>('/api/vault/profiles').then((r) => r.profiles),
  /** Opens a browser profile to agents, or closes it (owner only). */
  profileAgents: (nodeId: string, name: string, agents: boolean) =>
    post<{ nodeId: string; name: string; agents: boolean }>(`/api/vault/profiles/${encodeURIComponent(nodeId)}/${encodeURIComponent(name)}`, { agents }),
};
