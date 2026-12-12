// The node's persisted state, <data>/state.json: its id, its accounts and the sessions to resume after a restart
// (with their launch extras), always written atomically. An unreadable file stops the node with a plain message
// rather than starting it empty and overwriting the real state.
import fs from 'node:fs';
import type { AccountInfo, SessionInfo } from '@fleet/protocol';
import type { LaunchExtras } from '../session/index.ts';
import { randomId, writeJsonAtomic } from '../util.ts';

export interface PersistedSession { info: SessionInfo; extras?: LaunchExtras }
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
  writeJsonAtomic(file, st);
}
