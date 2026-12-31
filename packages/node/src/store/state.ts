// The node's persisted state, <data>/state.json: its id, its accounts, when their usage was last checked, and the sessions to resume after a restart
// (with their launch extras, which may hold tokens), always written atomically and readable by the node's user only.
// An unreadable file stops the node with a plain message rather than starting it empty and overwriting the real state.
import fs from 'node:fs';
import type { AccountInfo, SessionInfo } from '@fleet/protocol';
import type { Checked } from '../accounts/index.ts';
import type { Conversation, Cut, LaunchExtras } from '../session/index.ts';
import { randomId, writeJsonAtomic } from '../util.ts';

/** `cut`: what the end of this run cuts of its work, if it ends now (session/cut.ts); absent: nothing, or a release that did not save it. `pastLimits`: the limits it had gone on after (ManagedSession), absent alike. `conversations`: the ones of Claude Code's it was in (session/conversations.ts); absent: a release that did not save them. `login`: whom its claude was last started as (the address of its account's login); absent: not known. */
export interface PersistedSession { info: SessionInfo; extras?: LaunchExtras; cut?: Cut; pastLimits?: string[]; conversations?: Conversation[]; login?: string }
/** `usageChecks`: the last check of each account's usage, by its id (accounts/schedule.ts); absent: a release that did not save them. */
export interface PersistedState { nodeId: string; accounts: AccountInfo[]; sessions: PersistedSession[]; usageChecks?: Record<string, Checked> }

export function loadState(file: string): PersistedState {
  if (!fs.existsSync(file)) return { nodeId: randomId('node'), accounts: [], sessions: [] };
  try {
    const st = JSON.parse(fs.readFileSync(file, 'utf8')) as PersistedState;
    if (!st || typeof st.nodeId !== 'string') throw new Error('nodeId missing');
    return { nodeId: st.nodeId, accounts: st.accounts ?? [], sessions: st.sessions ?? [], ...(st.usageChecks && { usageChecks: st.usageChecks }) };
  } catch (e) {
    throw new Error(`${file} is unreadable (${e instanceof Error ? e.message : e}); fix it or move it aside to start this node fresh`);
  }
}

export function saveState(file: string, st: PersistedState): void {
  // It holds tokens (a supervisor's API token, a session's vault token: ADR-010): readable by the node's user only.
  writeJsonAtomic(file, st, 0o600);
}
