// What every route file needs: look up a session or an account (404 when there is none), a required string field
// (400), the references an audit entry carries, arbitration of supervisor writes (rules/arbitration.ts) turned into
// the API's answer, and the provenance gate in shadow mode (rules/supervisor-gate.ts, RFC 002 §2).
import type { AccountInfo, SessionInfo } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import type { Hub } from '../fleet/index.ts';
import type { Integrity } from '@fleet/harness';
import { arbitrate, conversationTaint, lowest, supervisorVerdict } from '../rules/index.ts';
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

/**
 * Arbitration for supervisor writes (RFC §4.2/§4.5). Returns 'suggest' when the prompt should become a suggestion.
 * `action` names the write (`prompt`, `kill`, …) for the provenance gate's audit.
 */
export function guard(hub: Hub, c: Ctx, s: SessionInfo, op: 'prompt' | 'act', action: string): 'ok' | 'suggest' {
  const a = arbitrate(c.actor, s, hub.humanIsActive(s.id), op, hub.db.setting(DRIVE_ALL) === 'true');
  if (a.verdict === 'refuse') throw new HttpError(a.status, a.reason);
  if (c.actor === 'supervisor') shadowGate(hub, action, refs(s));
  return a.verdict;
}

/**
 * How far the supervisor's conversation can be trusted now (RFC 002 §2): the hub cannot tell supervisors apart (one API
 * token), so it is the least trusted of every running supervisor session's; with none running, `untrusted`.
 */
export function supervisorTaint(hub: Hub): Integrity {
  const supervisors = [...hub.sessions.values()].filter((x) => x.role === 'supervisor' && x.state !== 'exited');
  if (!supervisors.length) return 'untrusted';
  const floor = hub.factsFloor();
  return lowest(supervisors.map((x) => conversationTaint(hub.db.sessionEvents(x.id, GATE_WINDOW), floor)));
}

/** How many of a supervisor session's latest events the gate reads to find where its conversation started. */
export const GATE_WINDOW = 1000;

/**
 * The provenance gate in shadow mode: a supervisor write the rule would hold or refuse is audited as `gate.shadow`
 * and still goes ahead. It never throws: a failure here is logged and changes nothing (ADR-007's «Wrong if»).
 */
export function shadowGate(hub: Hub, action: string, at: { sessionId: string | null; nodeId?: string | null; accountId?: string | null }): void {
  try {
    if ((hub.cfg.supervisorGate ?? 'shadow') === 'off') return;
    const taint = supervisorTaint(hub);
    const v = supervisorVerdict(action, taint);
    if (v.decision !== 'perform') hub.audit('supervisor', 'gate.shadow', at, { action, taint, would: v.decision, why: v.why });
  } catch (e) {
    console.error('[fleet-hub] the provenance gate failed (the write goes ahead):', e instanceof Error ? e.message : e);
  }
}
