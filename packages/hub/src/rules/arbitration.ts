// Who may act on a session (RFC §4.2, §4.5, D-3). The owner always. The supervisor never on a login or probe
// session, never while the owner is typing in it (the human wins, 409), and only with the drive grant: under
// observe, its prompt becomes a suggestion for the owner and any other act is refused (403). The owner may grant drive
// on every worker at once (`driveAll`, the "Lysica drives every worker" switch, ADR-005); it never reaches a
// supervisor, login or probe session, and the human still wins. The actor comes from the credential, never from
// request data. Whether a cancel of a task stops its worker (cancelStops). And whether the owner's typing holds a supervisor's release back (typingHoldsRelease). Pure.
import type { Actor, SessionInfo } from '@fleet/protocol';

export type Arbitration =
  | { verdict: 'ok' }
  | { verdict: 'suggest' }
  | { verdict: 'refuse'; status: 403 | 409; reason: string };

/** The owner's setting that lets Lysica drive every worker (her page's switch). */
export const DRIVE_ALL = 'supervisor.driveAll';

/** Why a prompt waits while the owner types in its session. */
export const HUMAN_TYPES = 'human is typing in this session';

export function arbitrate(actor: Actor, s: Pick<SessionInfo, 'role' | 'grant'>, humanActive: boolean, op: 'prompt' | 'act', driveAll = false): Arbitration {
  if (actor !== 'supervisor') return { verdict: 'ok' };
  if (s.role === 'login' || s.role === 'probe') return { verdict: 'refuse', status: 403, reason: 'supervisor may not act on login/probe sessions' };
  if (humanActive) return { verdict: 'refuse', status: 409, reason: HUMAN_TYPES };
  const granted = s.grant === 'drive' || (driveAll && s.role === 'worker');
  if (!granted) return op === 'prompt' ? { verdict: 'suggest' } : { verdict: 'refuse', status: 403, reason: 'session grant is observe-only' };
  return { verdict: 'ok' };
}

/**
 * Whether `actor` canceling a task stops its worker `s` (A-24): the supervisor's cancel of a task it did not file does
 * only where it could stop that worker itself. Of a task it filed it always does, though it may only observe the worker:
 * the hub started it for that task. The owner typing there is no part of this: what they wrote is looked at when the
 * stop is due (tasks/workers.ts), not in the ten seconds before a cancel.
 */
export function cancelStops(actor: Actor, filedBy: string, s: Pick<SessionInfo, 'role' | 'grant'>, driveAll: boolean): boolean {
  return filedBy === actor || arbitrate(actor, s, false, 'act', driveAll).verdict === 'ok';
}

/**
 * Whether the owner's typing holds a supervisor's release back: a new hub closes every terminal for a moment, so not
 * while the owner typed into a terminal (any session's, Lysica's too) within `windowMs`. A prompt sent whole (the
 * composer, their chat with Lysica, which is how they ask her to release) is not lost to a hand-over: it does not count.
 */
export function typingHoldsRelease(terminalTypedAt: Iterable<number>, now: number, windowMs: number): boolean {
  for (const at of terminalTypedAt) if (now - at < windowMs) return true;
  return false;
}
