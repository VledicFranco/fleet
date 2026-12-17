// How many sessions an account may run at once (RFC §4.3 policy, H-3): the owner's per-account cap. What counts is a
// worker or supervisor session that has not exited (login and probe sessions spend no usage), plus the starts the hub
// has asked for and not heard back about, so two quick spawns cannot both take the last place. Pure.
import type { SessionInfo } from '@fleet/protocol';

/** Sessions that count against their account's cap, per account id. */
export function sessionsPerAccount(sessions: Iterable<SessionInfo>): Map<string, number> {
  const n = new Map<string, number>();
  for (const s of sessions) {
    if ((s.role === 'worker' || s.role === 'supervisor') && s.state !== 'exited') n.set(s.accountId, (n.get(s.accountId) ?? 0) + 1);
  }
  return n;
}

/** Accounts that have no place left under `cap` (none when there is no cap), counting `starting` as already running. */
export function fullAccounts(sessions: Iterable<SessionInfo>, cap: number | undefined, starting: ReadonlyMap<string, number> = new Map()): Set<string> {
  const full = new Set<string>();
  if (cap === undefined) return full;
  const n = sessionsPerAccount(sessions);
  for (const [id, k] of starting) n.set(id, (n.get(id) ?? 0) + k);
  for (const [id, k] of n) if (k >= cap) full.add(id);
  return full;
}

/** The account a node call would start one more counted session on, or null: a worker or supervisor spawn, the revive
 *  of an exited session (a running one comes back as it is), a handoff to another account. */
export function accountStartedOn(method: string, params: Record<string, unknown>, session: (id: string) => SessionInfo | undefined): string | null {
  if (method === 'session.spawn') return params.role === 'worker' || params.role === 'supervisor' ? String(params.accountId) : null;
  if (method === 'session.revive') {
    const s = session(String(params.sessionId));
    return s && s.state === 'exited' ? s.accountId : null;
  }
  if (method === 'session.handoff') {
    const s = session(String(params.sessionId));
    return s && s.accountId !== params.toAccountId ? String(params.toAccountId) : null;
  }
  return null;
}
