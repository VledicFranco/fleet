// What every route file needs: look up a session or an account (404 when there is none), a required string field
// (400), a list's `?limit=`, the references an audit entry carries, arbitration of supervisor writes
// (rules/arbitration.ts) turned into the API's answer, and the provenance gate in shadow mode (rules/supervisor-gate.ts,
// RFC 002 §2).
import { promptRefusal, type AccountInfo, type Actor, type FleetEvent, type SessionInfo } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import { replacedSessions, type Hub } from '../fleet/index.ts';
import type { Integrity } from '@fleet/harness';
import { arbitrate, conversationTaint, DRIVE_ALL, lowest, MEMORY_READ, supervisorVerdict } from '../rules/index.ts';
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

/** Nothing is typed into a session that asks something, or that is being restarted. The node looks once more as it types. */
export function mustTakePrompt(hub: Hub, s: SessionInfo): void {
  const refused = hub.submitRefusal(s) ?? promptRefusal(s);
  if (refused) throw new HttpError(409, refused);
}

/**
 * Events as `actor` may read them. A start in its own worktree that was refused for another is on record with the words
 * for the owner alone (git's own line, HttpError.forOwner; sessions.ts): anyone else reads that it failed (ADR-025).
 */
export const eventsFor = (actor: Actor, events: FleetEvent[]): FleetEvent[] => (actor === 'human' ? events : events.map((e) =>
  (e.kind === 'audit.spawn' && 'failed' in e.data ? { ...e, data: { ...e.data, failed: 'the reason is on the owner\'s page' } } : e)));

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

/** The supervisor sessions that are running, on whatever computer. */
const runningSupervisors = (hub: Hub): SessionInfo[] => [...hub.sessions.values()].filter((x) => x.role === 'supervisor' && x.state !== 'exited');
/** Those of them the keeper has not replaced (fleet/keeper.ts replacedSessions): any of these may be her now. */
const liveSupervisors = (hub: Hub): SessionInfo[] => { const gone = replacedSessions(hub); return runningSupervisors(hub).filter((x) => !gone.has(x.id)); };

/**
 * Whether the hub can vouch for this session's hooks: its computer has reported its inventory on the link it is on now
 * (`hub.reported` forgets a computer whose link closes), and the hooks it queued come right after it. While its link is
 * down a node queues them, and her MCP server still reaches the hub over HTTP: what she reads then is told only later. A
 * `/clear` among the queued hooks can still land after a read served while they are handed over (ADR-007, «A queued
 * /clear can hide a read»).
 */
const vouched = (hub: Hub, x: SessionInfo): boolean => hub.reported.has(x.nodeId);

/**
 * How far the supervisor's conversation can be trusted now (RFC 002 §2): the hub cannot tell supervisors apart (one API
 * token), so it is the least trusted of every running supervisor session's it can vouch for; `untrusted` with none that
 * may be her (`liveSupervisors`), or one of those whose hooks may not all have arrived (`vouched`). A session the keeper
 * replaced counts while its computer reports it (it runs until the keeper has stopped it), and not while that computer is
 * away: the keeper started her elsewhere because it was (ADR-007, «The gate's known gaps»).
 */
export function supervisorTaint(hub: Hub): Integrity {
  const live = liveSupervisors(hub);
  if (!live.length || !live.every((x) => vouched(hub, x))) return 'untrusted';
  return lowest(runningSupervisors(hub).filter((x) => vouched(hub, x)).map((x) => conversationTaint(hub.db.sessionEvents(x.id, GATE_WINDOW))));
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
 * What is kept with the words of a record the supervisor writes (A-17): how far she could be trusted then, `model` at
 * most, as for a fact of hers. Nothing with the owner's.
 */
export const supervisorsWords = (hub: Hub, c: Pick<Ctx, 'actor'>): Integrity | undefined => (c.actor === 'supervisor' ? lowest(['model', safeSupervisorTaint(hub)]) : undefined);

/**
 * Before kept facts are served to the supervisor: refuses (503) when the hub cannot vouch for a session that may be her
 * to count the read on, so a read is never served uncounted. Its words say why, for she passes them on to the owner: no
 * session that may be her runs (one the keeper replaced, or one that has exited, is none: `liveSupervisors`), or none of
 * those is on a computer the hub vouches for (`vouched`: after a hub restart, or while her node's link is down).
 */
export function mustCountReads(hub: Hub): void {
  const live = liveSupervisors(hub);
  if (!live.length) throw new HttpError(503, 'what Fleet keeps waits until Lysica runs again: every session of hers has ended or was replaced (her keeper says how it goes: GET /api/lysica)');
  if (!live.some((x) => vouched(hub, x))) throw new HttpError(503, 'what Fleet keeps waits until the hub knows the supervisor session (its computer is reconnecting)');
}

/**
 * Records, on every running supervisor session (the hub cannot tell which one asked), one the keeper replaced included
 * (it runs until the keeper has stopped it, and may be the one that asked), that kept facts this trusted were served to the
 * supervisor; refuses first unless at least one that may be her is a session the hub vouches for.
 */
export function recordMemoryRead(hub: Hub, floor: Integrity): void {
  mustCountReads(hub);
  for (const x of runningSupervisors(hub)) hub.event({ kind: MEMORY_READ, actor: 'supervisor', sessionId: x.id, nodeId: x.nodeId, accountId: x.accountId, data: { floor } });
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
