// What every route file needs: look up a session or an account (404 when there is none), a required string field
// (400), a list's `?limit=`, the references an audit entry carries, arbitration of supervisor writes
// (rules/arbitration.ts) turned into the API's answer, and the provenance gate in shadow mode (rules/supervisor-gate.ts,
// RFC 002 §2).
import type { AccountInfo, SessionInfo } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import type { Hub } from '../fleet/index.ts';
import type { Integrity } from '@fleet/harness';
import { arbitrate, conversationTaint, DRIVE_ALL, type HER_REQUESTS, lowest, MEMORY_READ, supervisorVerdict } from '../rules/index.ts';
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

/**
 * A list's `?limit=`: a positive whole number (a fraction is rounded down), else `fallback`. SQLite refuses NaN or 2.5
 * as a LIMIT (a 500) and reads a negative one as no limit at all. It refuses one past a 64-bit integer too (1e20), so a
 * number that large is held to the largest whole number JavaScript counts exactly: it still asks for every row.
 */
export function limitParam(c: Ctx, fallback: number): number {
  const n = Math.floor(Number(c.url.searchParams.get('limit') ?? fallback));
  return Number.isFinite(n) && n > 0 ? Math.min(n, Number.MAX_SAFE_INTEGER) : fallback;
}

/** The owner's setting: the supervisor (Lysica) drives every worker session without a per-session grant (ADR-005). */
export { DRIVE_ALL } from '../rules/index.ts';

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
 * The outcome of a write that is audited before its computer is asked (the trail must have it even if the hub stops
 * meanwhile): told on the bus once the computer did it, so the measure never counts one that was refused or never arrived.
 */
export async function acted<T>(hub: Hub, c: Ctx, s: SessionInfo, action: (typeof HER_REQUESTS)[number] | 'keys', outcome: Promise<T>, keys?: unknown[]): Promise<T> {
  const r = await outcome;
  hub.bus.emit('acted', c.actor, action, s.id, keys);
  return r;
}

/**
 * How far the supervisor's conversation can be trusted now (RFC 002 §2): the hub cannot tell supervisors apart (one API
 * token), so it is the least trusted of every running supervisor session's; with none running, `untrusted`.
 */
export function supervisorTaint(hub: Hub): Integrity {
  const supervisors = [...hub.sessions.values()].filter((x) => x.role === 'supervisor' && x.state !== 'exited');
  if (!supervisors.length) return 'untrusted';
  return lowest(supervisors.map((x) => conversationTaint(hub.db.sessionEvents(x.id, GATE_WINDOW))));
}

/** `supervisorTaint` that never throws: a failure is logged and counts as `untrusted` (fail closed, write unblocked). */
export function safeSupervisorTaint(hub: Hub): Integrity {
  try {
    return supervisorTaint(hub);
  } catch (e) {
    console.error('[fleet-hub] the provenance gate could not read the conversation (counted untrusted):', e instanceof Error ? e.message : e);
    return 'untrusted';
  }
}

/**
 * The running supervisor sessions the hub can vouch for: on a node that is online and has reported its inventory, so
 * every hook that session sent before now has arrived (a node queues hooks while its link is down).
 */
function knownSupervisors(hub: Hub): SessionInfo[] {
  return [...hub.sessions.values()].filter((x) => x.role === 'supervisor' && x.state !== 'exited' && hub.nodes.get(x.nodeId)?.online && hub.reported.has(x.nodeId));
}

/**
 * Before kept facts are served to the supervisor: refuses (503) when the hub cannot vouch for a supervisor session to
 * count the read on, so a read is never served uncounted (after a hub restart, or while her node's link is down).
 */
export function mustCountReads(hub: Hub): void {
  if (!knownSupervisors(hub).length) throw new HttpError(503, 'kept facts wait until the hub knows the supervisor session (its computer is reconnecting)');
}

/**
 * Records, on every running supervisor session (the hub cannot tell which one asked), that kept facts this trusted were
 * served to the supervisor; refuses first unless at least one of them is a session the hub vouches for.
 */
export function recordMemoryRead(hub: Hub, floor: Integrity): void {
  mustCountReads(hub);
  for (const x of hub.sessions.values()) if (x.role === 'supervisor' && x.state !== 'exited') hub.event({ kind: MEMORY_READ, actor: 'supervisor', sessionId: x.id, nodeId: x.nodeId, accountId: x.accountId, data: { floor } });
}

/** How many of a supervisor session's latest events the gate reads to find where its conversation started. */
export const GATE_WINDOW = 1000;

/**
 * The provenance gate in shadow mode: a supervisor write the rule would hold or refuse is audited as `gate.shadow`
 * and still goes ahead. It never throws: a failure here is logged and changes nothing (ADR-007's «Wrong if»).
 */
export function shadowGate(hub: Hub, action: string, at: { sessionId: string | null; nodeId?: string | null; accountId?: string | null }, known?: Integrity): void {
  try {
    if ((hub.cfg.supervisorGate ?? 'shadow') === 'off') return;
    const taint = known ?? supervisorTaint(hub);
    const v = supervisorVerdict(action, taint);
    if (v.decision !== 'perform') hub.audit('supervisor', 'gate.shadow', at, { action, taint, would: v.decision, why: v.why });
  } catch (e) {
    console.error('[fleet-hub] the provenance gate failed (the write goes ahead):', e instanceof Error ? e.message : e);
  }
}
