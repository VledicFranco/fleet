// What the route files share: look up a session or an account (404 when there is none), whether a session takes a prompt now
// (409), a required string field (400), a list's `?limit=`, events as their reader may see them, the references an audit
// entry carries, the wait for a computer that still redials a hub that just started, arbitration of supervisor writes (rules/arbitration.ts) turned into the API's answer, how far the
// supervisor can be trusted now, the reads of hers that count against that (kept facts; the fleet's state served to an MCP
// server from before A-3, which also shows her each question in it), and the provenance gate in shadow mode
// (rules/supervisor-gate.ts, RFC 002 §2).
import { MCP_STATES_ONLY, NOT_BACK_YET, promptRefusal, WORDS_KEPT, type AccountInfo, type Actor, type FleetEvent, type SessionInfo } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import { replacedSessions, type Hub } from '../fleet/index.ts';
import type { Integrity } from '@fleet/harness';
import { arbitrate, conversationTaint, DRIVE_ALL, lowest, MEMORY_READ, promptOfHersRefusal, supervisorVerdict, UNFILTERED_READ } from '../rules/index.ts';
import type { Ctx } from './router.ts';
import type { ShownQuestions } from './shown.ts';

export function mustSession(hub: Hub, id: string): SessionInfo {
  const s = hub.sessions.get(id);
  if (!s) throw new HttpError(404, 'no such session');
  return s;
}

/** For this long after it started a computer may still be on its way back to it: it dials again every 10 s at the least (node link/hub-link.ts). */
const REDIAL_MS = 20_000;
export const REDIALS = new HttpError(504, NOT_BACK_YET);
/** What the owner sends to a session's computer, a message or an image of one, is not refused for a computer that is away while that may be on its way back: it is to be sent again. */
export function mustBeBack(hub: Hub, s: SessionInfo, hubStartedAt = hub.startedAt): void {
  if (!hub.nodes.get(s.nodeId)?.online && Date.now() < hubStartedAt + REDIAL_MS) throw REDIALS;
}

export function mustAccount(hub: Hub, id: string): AccountInfo {
  const a = hub.accounts.get(id);
  if (!a) throw new HttpError(404, 'no such account');
  return a;
}

/**
 * Nothing is typed into a session that asks something, or that is being restarted. The node looks once more as it types. `hers`: the
 * supervisor's words, a suggestion of hers that the owner accepts (`by`) included, which go only where nothing can be asked (A-23).
 */
export function mustTakePrompt(hub: Hub, s: SessionInfo, by: Actor, hers: string | null): void {
  const refused = hub.submitRefusal(s) ?? (by === 'supervisor' ? null : promptRefusal(s)) ?? (hers === null ? null : promptOfHersRefusal(s, hers));
  if (refused) throw new HttpError(409, refused);
}

/**
 * Events as `actor` may read them. A start in its own worktree that was refused for another is on record with the words
 * for the owner alone (git's own line, HttpError.forOwner; sessions.ts): anyone else reads that it failed (ADR-025).
 * What a worker's Claude wrote between two steps is for the owner's page alone (ADR-043): a list with a limit leaves it out as it is read (`keptFrom`), or the limit would count it.
 */
export const eventsFor = (actor: Actor, events: FleetEvent[]): FleetEvent[] => (actor === 'human' ? events : events.filter((e) => e.kind !== WORDS_KEPT).map((e) =>
  (e.kind === 'audit.spawn' && 'failed' in e.data ? { ...e, data: { ...e.data, failed: 'the reason is on the owner\'s page' } } : e)));

export const keptFrom = (actor: Actor): string => (actor === 'human' ? '' : WORDS_KEPT);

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
 * `action` names the write (`prompt`, `kill`, …) for the provenance gate's audit. `refusal`: why the route itself refuses
 * the write (409, nothing done), thrown after arbitration (the owner typing still wins first) and before the gate: a write
 * that never happens is no hold of the gate's, and counting it would inflate the hold rate the shadow weeks measure.
 */
export function guard(hub: Hub, c: Ctx, s: SessionInfo, op: 'prompt' | 'act', action: string, refusal: string | null = null): 'ok' | 'suggest' {
  const a = arbitrate(c.actor, s, hub.humanIsActive(s.id), op, hub.db.setting(DRIVE_ALL) === 'true');
  if (a.verdict === 'refuse') throw new HttpError(a.status, a.reason);
  if (refusal) throw new HttpError(409, refusal);
  if (c.actor === 'supervisor') shadowGate(hub, c, action, refs(s));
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
  if (!live.length) throw new HttpError(503, `what Fleet keeps waits until ${hub.commander()} runs again: every session of hers has ended or was replaced (her keeper says how it goes: GET /api/lysica)`);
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

/**
 * Whether a request is the supervisor's from an MCP server that does not say it answers states only (`x-fleet-mcp`): one
 * from before A-3, whose status quoted workers and showed each question whole. Its other tools fetch the same state only to
 * find a session, and the hub cannot tell the two apart: each fetch counts as showing her every question (`shown.ts`).
 */
const unfilteredReader = (c: Pick<Ctx, 'actor' | 'mcp'>): boolean => c.actor === 'supervisor' && c.mcp !== MCP_STATES_ONLY;

/**
 * As the fleet's state, workers' words in it, is served to the supervisor on a route her MCP server from before A-3 quoted
 * them from (`route`: `GET /api/fleet`, `POST /api/sessions/:id/wait`): unless her request says its server answers states
 * only (`c.mcp`), records on every running supervisor session, as recordMemoryRead does, that she read outside text
 * (`fleet.read.unfiltered`, which the gate counts `untrusted`). It never refuses: an older server must keep its overview, and
 * a write from a conversation the hub knows no session of counts as `untrusted` anyway (supervisorTaint). A failure to record
 * fails the route, so the state is never served to such a server uncounted. A request with the header gets what A-3's
 * server gets, whoever sends it; one without is counted stricter (ADR-007, «Her MCP may be older than the hub»). Once a
 * conversation: on a session whose conversation already counts `untrusted`, a read changes nothing until its next fresh
 * start (conversationTaint walks back only to that), so none is recorded, and an older server's every call does not fill her
 * events, and the owner's page, with the same line. Every such read, recorded or not, shows her the question of each of
 * `served`, the sessions it tells her of: a yes of hers may answer it (`shown.ts`).
 */
export function countUnfilteredRead(hub: Hub, c: Pick<Ctx, 'actor' | 'mcp'>, route: string, shown: ShownQuestions, served: Iterable<SessionInfo>): void {
  if (!unfilteredReader(c)) return;
  for (const x of runningSupervisors(hub)) {
    if (conversationTaint(hub.db.sessionEvents(x.id, GATE_WINDOW)) === 'untrusted') continue;
    // Her MCP runs from her computer's disk: one that runs a release takes the new one by itself, one that runs from a checkout
    // only when the owner updates it (`checkout`), which is all the owner's page asks them to do.
    const checkout = hub.nodes.get(x.nodeId)?.release === null;
    hub.event({ kind: UNFILTERED_READ, actor: 'supervisor', sessionId: x.id, nodeId: x.nodeId, accountId: x.accountId, data: { route, ...(checkout ? { checkout } : {}) } });
  }
  for (const s of served) shown.served(s);
}

/** How many of a supervisor session's latest events the gate reads to find where its conversation started. */
export const GATE_WINDOW = 1000;

/**
 * The provenance gate in shadow mode: a supervisor write the rule would hold or refuse is audited as `gate.shadow`
 * and still goes ahead. It never throws: a failure here is logged and changes nothing (ADR-007's «Wrong if»). The audit
 * says whether the MCP server that wrote answers states only (`mcp`: `states-only`, else null: one from before A-3,
 * whose status still quoted workers), so the time from which these counts hold is on record (ADR-007, «Her MCP may be
 * older than the hub»).
 */
export function shadowGate(hub: Hub, c: Pick<Ctx, 'mcp'>, action: string, at: { sessionId: string | null; nodeId?: string | null; accountId?: string | null }, known?: Integrity): void {
  try {
    if ((hub.cfg.supervisorGate ?? 'shadow') === 'off') return;
    const taint = known ?? supervisorTaint(hub);
    const v = supervisorVerdict(action, taint);
    if (v.decision !== 'perform') hub.audit('supervisor', 'gate.shadow', at, { action, taint, would: v.decision, why: v.why, mcp: c.mcp ?? null });
  } catch (e) {
    console.error('[fleet-hub] the provenance gate failed (the write goes ahead):', e instanceof Error ? e.message : e);
  }
}
