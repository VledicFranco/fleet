// Who may act on a session (RFC §4.2, §4.5, D-3). The owner always. The supervisor never on a login or probe
// session, never while the owner is typing in it (the human wins, 409), and only with the drive grant: under
// observe, its prompt becomes a suggestion for the owner and any other act is refused (403). The actor comes from the
// credential, never from request data. Pure.
import type { Actor, SessionInfo } from '@fleet/protocol';

export type Arbitration =
  | { verdict: 'ok' }
  | { verdict: 'suggest' }
  | { verdict: 'refuse'; status: 403 | 409; reason: string };

export function arbitrate(actor: Actor, s: Pick<SessionInfo, 'role' | 'grant'>, humanActive: boolean, op: 'prompt' | 'act'): Arbitration {
  if (actor !== 'supervisor') return { verdict: 'ok' };
  if (s.role === 'login' || s.role === 'probe') return { verdict: 'refuse', status: 403, reason: 'supervisor may not act on login/probe sessions' };
  if (humanActive) return { verdict: 'refuse', status: 409, reason: 'human is typing in this session' };
  if (s.grant !== 'drive') return op === 'prompt' ? { verdict: 'suggest' } : { verdict: 'refuse', status: 403, reason: 'session grant is observe-only' };
  return { verdict: 'ok' };
}
