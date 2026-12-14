// Who may act on a session (RFC §4.2, §4.5, D-3). The owner always. The supervisor never on a login or probe
// session, never while the owner is typing in it (the human wins, 409), and only with the drive grant: under
// observe, its prompt becomes a suggestion for the owner and any other act is refused (403). The owner may grant drive
// on every worker at once (`driveAll`, the "Lysica drives every worker" switch, ADR-005); it never reaches a
// supervisor, login or probe session, and the human still wins. The actor comes from the credential, never from
// request data. And whether the owner's typing holds a supervisor's release back (typingHoldsRelease). Pure.
import type { Actor, SessionInfo } from '@fleet/protocol';

export type Arbitration =
  | { verdict: 'ok' }
  | { verdict: 'suggest' }
  | { verdict: 'refuse'; status: 403 | 409; reason: string };

export function arbitrate(actor: Actor, s: Pick<SessionInfo, 'role' | 'grant'>, humanActive: boolean, op: 'prompt' | 'act', driveAll = false): Arbitration {
  if (actor !== 'supervisor') return { verdict: 'ok' };
  if (s.role === 'login' || s.role === 'probe') return { verdict: 'refuse', status: 403, reason: 'supervisor may not act on login/probe sessions' };
  if (humanActive) return { verdict: 'refuse', status: 409, reason: 'human is typing in this session' };
  const granted = s.grant === 'drive' || (driveAll && s.role === 'worker');
  if (!granted) return op === 'prompt' ? { verdict: 'suggest' } : { verdict: 'refuse', status: 403, reason: 'session grant is observe-only' };
  return { verdict: 'ok' };
}

/**
 * Whether the owner's typing holds a supervisor's release back: a new hub closes every terminal for a moment, so not
 * while the owner typed into a session within `windowMs`. Their chat with the supervisor does not count: asking her
 * to release is how the owner asks for one, and a sent prompt is not lost to a hand-over.
 */
export function typingHoldsRelease(typed: Iterable<[sessionId: string, at: number]>, roleOf: (sessionId: string) => SessionInfo['role'] | undefined, now: number, windowMs: number): boolean {
  for (const [id, at] of typed) if (now - at < windowMs && roleOf(id) !== 'supervisor') return true;
  return false;
}
