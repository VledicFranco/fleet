// What "wait for a session" waits for (POST /api/sessions/:id/wait, fleet_wait): settled (idle, needs permission,
// limited, at a gate or exited), a permission request, exit, or any change from the state it started in. At most
// ten minutes, sixty seconds unless asked. A request that asks for anything else is refused (waitRequest). Pure.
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

/** What a wait may wait for. */
export const WAIT_UNTIL = ['idle', 'permission', 'change', 'exited'] as const;
export type WaitUntil = typeof WAIT_UNTIL[number];

/**
 * A wait's body, checked: `until` one of WAIT_UNTIL (idle when left out), `timeoutMs` a number of milliseconds, 0 or
 * more, or a string of digits (as `jq --arg` writes one; 60 s when left out, MAX_WAIT_MS at most); otherwise why not,
 * for a 400. A typo once waited for idle, and a timeout that was not a number answered timedOut at once.
 */
export function waitRequest(until: unknown, timeoutMs: unknown): { until: WaitUntil; timeoutMs: number } | { error: string } {
  const u = until ?? 'idle';
  if (typeof u !== 'string' || !(WAIT_UNTIL as readonly string[]).includes(u)) return { error: `until must be one of ${WAIT_UNTIL.join(', ')}` };
  const t = typeof timeoutMs === 'string' && /^\d+$/.test(timeoutMs) ? Number(timeoutMs) : timeoutMs;
  if (t !== undefined && t !== null && (typeof t !== 'number' || !Number.isFinite(t) || t < 0)) {
    return { error: 'timeoutMs must be a number of milliseconds, 0 or more' };
  }
  return { until: u as WaitUntil, timeoutMs: waitTimeout(t ?? undefined) };
}

