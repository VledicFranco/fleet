// What every route file needs: look up a session or an account (404 when there is none), a required string field
// (400), the references an audit entry carries, and arbitration of supervisor writes (rules/arbitration.ts) turned
// into the API's answer.
import type { AccountInfo, SessionInfo } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import type { Hub } from '../fleet/index.ts';
import { arbitrate, supervisorVerdict, turnTaint } from '../rules/index.ts';
import { INTEGRITY, type Integrity } from '@fleet/harness';
import type { Ctx } from './router.ts';

export function mustSession(hub: Hub, id: string): SessionInfo {
  const s = hub.sessions.get(id);
  if (!s) throw new HttpError(404, 'no such session');
  return s;
}

export function mustAccount(hub: Hub, id: string): AccountInfo {
  const a = hub.accounts.get(id);
  if (!a) throw new HttpError(404, 'no such account');
  return a;
}

export const refs = (s: SessionInfo) => ({ sessionId: s.id, nodeId: s.nodeId, accountId: s.accountId });

export function str(v: unknown, name: string): string {
  if (typeof v !== 'string' || !v) throw new HttpError(400, `${name} is required`);
  return v;
}

/** The owner's setting: the supervisor (Lysica) drives every worker session without a per-session grant (ADR-005). */
export const DRIVE_ALL = 'supervisor.driveAll';

/** Arbitration for supervisor writes (RFC §4.2/§4.5). Returns 'suggest' when the prompt should become a suggestion. */
export function guard(hub: Hub, c: Ctx, s: SessionInfo, op: 'prompt' | 'act'): 'ok' | 'suggest' {
  const a = arbitrate(c.actor, s, hub.humanIsActive(s.id), op, hub.db.setting(DRIVE_ALL) === 'true');
  if (a.verdict === 'refuse') throw new HttpError(a.status, a.reason);
  if (c.actor === 'supervisor') shadowGate(hub, c, s);
  return a.verdict;
}

/**
 * The provenance gate in shadow mode (RFC 002 §2): the hub cannot tell supervisors apart (one API token), so the turn
 * is the least trusted of every running supervisor session's; a write the rule would hold or refuse is audited as
 * `gate.shadow` and still goes ahead. Measuring that rate comes before enforcing it.
 */
function shadowGate(hub: Hub, c: Ctx, target: SessionInfo): void {
  if ((hub.cfg.supervisorGate ?? 'shadow') === 'off') return;
  const supervisors = [...hub.sessions.values()].filter((x) => x.role === 'supervisor' && x.state !== 'exited');
  const taints = supervisors.map((x) => turnTaint(hub.db.sessionEvents(x.id, 200)));
  const taint: Integrity = taints.reduce<Integrity>((low, t) => (INTEGRITY.indexOf(t) < INTEGRITY.indexOf(low) ? t : low), 'principal');
  const action = c.url.pathname.split('/').pop() ?? 'act';
  const v = supervisorVerdict(action, supervisors.length ? taint : 'untrusted');
  if (v.decision !== 'perform') hub.audit('supervisor', 'gate.shadow', refs(target), { action, taint: supervisors.length ? taint : null, would: v.decision, why: v.why });
}
