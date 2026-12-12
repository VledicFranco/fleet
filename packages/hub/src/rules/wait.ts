// What "wait for a session" waits for (POST /api/sessions/:id/wait, fleet_wait): settled (idle, needs permission,
// limited, at a gate or exited), a permission request, exit, or any change from the state it started in. At most
// ten minutes. Pure.
import type { SessionInfo, SessionState } from '@fleet/protocol';

export const MAX_WAIT_MS = 10 * 60_000;
const SETTLED: SessionState[] = ['idle', 'awaiting-permission', 'limited', 'gate', 'exited'];

export function waitPredicate(until: string, startState: SessionState): (s: SessionInfo) => boolean {
  return (x) => until === 'permission' ? x.state === 'awaiting-permission'
    : until === 'exited' ? x.state === 'exited'
    : until === 'change' ? x.state !== startState
    : SETTLED.includes(x.state);
}

export function waitTimeout(requested: unknown): number {
  return Math.min(Number(requested ?? 60_000), MAX_WAIT_MS);
}
