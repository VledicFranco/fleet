// The node's persisted state, <data>/state.json: its id, its accounts and the sessions to resume after a restart
// (with their launch extras, which may hold tokens), always written atomically and readable by the node's user only.
// An unreadable file stops the node with a plain message rather than starting it empty and overwriting the real state.
import fs from 'node:fs';
import type { AccountInfo, SessionInfo } from '@fleet/protocol';
import type { LaunchExtras } from '../session/index.ts';
import { randomId, writeJsonAtomic } from '../util.ts';

export interface PersistedSession {
  info: SessionInfo;
  extras?: LaunchExtras;
  /** Down because Claude Code's version was blocked (O-3), until it may run again (daemon/comeback.ts). `info` says how it was before. */
  waiting?: boolean;
}
export interface PersistedState { nodeId: string; accounts: AccountInfo[]; sessions: PersistedSession[] }

export function loadState(file: string): PersistedState {
  if (!fs.existsSync(file)) return { nodeId: randomId('node'), accounts: [], sessions: [] };
  try {
    const st = JSON.parse(fs.readFileSync(file, 'utf8')) as PersistedState;
    if (!st || typeof st.nodeId !== 'string') throw new Error('nodeId missing');
    return { nodeId: st.nodeId, accounts: st.accounts ?? [], sessions: st.sessions ?? [] };
  } catch (e) {
    throw new Error(`${file} is unreadable (${e instanceof Error ? e.message : e}); fix it or move it aside to start this node fresh`);
  }
}

export function saveState(file: string, st: PersistedState): void {
  // It holds tokens (a supervisor's API token, a session's vault token: ADR-010): readable by the node's user only.
  writeJsonAtomic(file, st, 0o600);
}
