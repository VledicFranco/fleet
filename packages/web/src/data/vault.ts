// The port to the hub's vault (ADR-009, docs/spec.md «Vault»): the owner's secrets as names and notes, one value at a
// time behind the password, and the browser profiles sessions have used. Values are returned to the caller and never
// kept here.
import type { VaultEntry } from '@fleet/protocol';
import { api, del, get, put } from './api.ts';

/** Where the vault's master key lives: the OS keychain, or a key file in the hub's data folder. */
export type VaultKeySource = 'keychain' | 'file';
export interface VaultList { key: VaultKeySource; secrets: VaultEntry[] }
export interface BrowserProfile { nodeId: string; name: string; inUse: string | null }

const at = (name: string) => `/api/vault/${encodeURIComponent(name)}`;

export const vault = {
  list: () => get<VaultList>('/api/vault'),
  /** Adds or replaces (the hub refuses a bad name, an empty value or a Claude credential with 400). */
  put: (name: string, body: { value: string; note?: string; agents?: boolean }) => put<VaultEntry>(at(name), body),
  /** 401 here means the password was wrong, not that the owner is logged out. */
  reveal: (name: string, password: string) => api<{ value: string }>('POST', `${at(name)}/reveal`, { password }, undefined, { passwordCheck: true }).then((r) => r.value),
  remove: (name: string) => del<{ ok: true }>(at(name)),
  profiles: () => get<{ profiles: BrowserProfile[] }>('/api/vault/profiles').then((r) => r.profiles),
};
