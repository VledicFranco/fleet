// What keeps Lysica awake (ADR-008): given what the hub knows, the one thing to do next so that exactly one Lysica is
// running on a computer that is online (none while the owner has put her to sleep). She is the fleet's only supervisor
// and is never "off": when her process exits she is revived (same session, same conversation) on her account or moved
// to one with headroom; with no headroom on her computer she waits there; with no session of hers (or her computer
// offline for 2 minutes) she is started. A successful new start supersedes every earlier session of hers
// (retired: stopped, never revived, never deleted), so only one conversation continues; should two still run (a start
// that timed out but happened, or a superseded one the owner is typing into when its computer comes back), the one the owner used last stays and
// the other is retired. The keeper never gives up her conversation on its own; the owner may ("start her afresh"). The hub's keeper
// (fleet/keeper.ts) carries the plan out. Pure.
import { accountRefused, folderKey, type AccountInfo, type NodeInfo, type SessionInfo } from '@fleet/protocol';
import { ignoresCase, leavesFor, pickAccount } from '../rules/index.ts';
import { LYSICA_NAME } from './persona.ts';

/** A session a new start supersedes, with the computer it was on (so it can be judged after a hub restart, before that
 *  computer has reported it). */
export interface Superseded { id: string; nodeId: string }

export type KeepPlan =
  | { do: 'nothing'; session: SessionInfo }
  /** Stop these: duplicates of `keep`, or (keep null) all of her while asleep. */
  | { do: 'retire'; keep: SessionInfo | null; retire: SessionInfo[]; why: 'duplicate' | 'asleep' }
  | { do: 'rest' }
  | { do: 'trust'; session: SessionInfo }
  | { do: 'wait'; reason: string }
  | { do: 'revive'; session: SessionInfo }
  | { do: 'move'; session: SessionInfo; accountId: string }
  /** A new conversation; `supersede` are her earlier sessions it replaces (retired once the start succeeded, so none
   *  comes back later; a failed start retires nothing). */
  | { do: 'spawn'; nodeId: string; accountId: string; cwd: string; supersede: Superseded[] };

export interface KeepInput {
  // Arrays, not iterators: the plan reads each list more than once (a Map's values() would read as empty the second time).
  sessions: readonly SessionInfo[];
  nodes: readonly NodeInfo[];
  accounts: readonly AccountInfo[];
  /** The owner put her to sleep (an owner-only switch): none runs until they wake her. */
  asleep: boolean;
  /** Online nodes whose inventory the hub has received: only for those does it know every session. */
  reported: ReadonlySet<string>;
  /** ...but for these, which are there and the hub can neither read nor knows. Optional: none. */
  unread?: ReadonlyArray<Listed>;
  /** The hub only just started and a known node has not reported yet: it may be holding her. */
  booting: boolean;
  /** Her sessions no longer used (a retired duplicate, the owner's "start afresh", a node that cannot revive): kept on
   *  their computers and in the list, never revived. */
  retired: ReadonlySet<string>;
  /** Sessions a human typed into just now: such a duplicate is the one kept. */
  humanActive: ReadonlySet<string>;
  /** Folders the owner let her into before ("<nodeId>\n<cwd>"): the trust question is answered for them. */
  trusted: ReadonlySet<string>;
  now: number;
  /** How long a Lysica on a computer that went offline is waited for before another is started. */
  strandedGraceMs: number;
  /** Her session as the keeper last saw it running (setting lysica.current): after a hub restart the hub knows only the
   *  sessions reported so far, so a session on a computer that is away is known only by this. */
  current: { id: string; nodeId: string } | null;
  /** When this hub started: a node's saved lastSeen can predate it by days (a hub stopping or crashing does not write
   *  it), so the stranded wait counts from whichever is later. */
  startedAt: number;
  /** Nodes restarting into a release now (ADR-006): her computer among them is waited for past the grace, since the
   *  release's own steps bound how long it may take. Optional: none. */
  restarting?: ReadonlySet<string>;
  /** Accounts at their session cap (H-3): she is neither revived nor started on one. Optional: none. */
  full?: ReadonlySet<string>;
}

export const isLysica = (s: SessionInfo): boolean => s.role === 'supervisor' && s.name === LYSICA_NAME;
/** A session listed by its computer that the hub cannot read; `role`, `state`: undefined where it cannot be told. */
export interface Listed { id: string; nodeId: string; role?: SessionInfo['role']; state?: SessionInfo['state'] }
/** Whether it may be her: only a supervisor is. */
export const maybeLysica = (s: Listed): boolean => s.role === undefined || s.role === 'supervisor';
export const campKey = (nodeId: string, cwd: string): string => `${nodeId}\n${cwd}`;
/** Whether the owner let her into this folder before, however its computer (its system: `os`) spelled it then: a newer release or FLEET_ROOTS typed anew may change its letters. */
export function letIn(trusted: ReadonlySet<string>, s: Pick<SessionInfo, 'nodeId' | 'cwd'>, os?: string): boolean {
  const key = (cwd: string) => campKey(s.nodeId, folderKey(cwd, ignoresCase(os)));
  return [...trusted].some((k) => k.startsWith(campKey(s.nodeId, '')) && key(k.slice(s.nodeId.length + 1)) === key(s.cwd));
}

const newestFirst = (a: SessionInfo, b: SessionInfo) => b.createdAt.localeCompare(a.createdAt);
const lastUsedFirst = (a: SessionInfo, b: SessionInfo) => b.updatedAt.localeCompare(a.updatedAt);
const WORKING = new Set(['busy', 'awaiting-permission']);

export function planKeep(i: KeepInput): KeepPlan {
  const nodes = new Map(i.nodes.map((n) => [n.id, n]));
  const full = [...(i.full ?? [])];
  const online = (id: string) => nodes.get(id)?.online === true;
  const all = i.sessions.filter(isLysica);
  const hers = all.filter((s) => !i.retired.has(s.id)).sort(newestFirst);
  const running = hers.filter((s) => s.state !== 'exited');

  // Live: running on a computer that is online and has reported since it connected (before that, the hub's list for it
  // may be stale, and no duplicate is retired on a stale list).
  const live = running.filter((s) => online(s.nodeId) && i.reported.has(s.nodeId));
  if (i.asleep) return live.length ? { do: 'retire', keep: null, retire: live, why: 'asleep' } : { do: 'rest' };
  if (live.length > 1) {
    // Keep the one the owner is typing into, else her current one, else the one at work, else the one used last; the
    // others are retired.
    const recent = [...live].sort(lastUsedFirst);
    const keep = recent.find((s) => i.humanActive.has(s.id)) ?? recent.find((s) => s.id === i.current?.id)
      ?? recent.find((s) => WORKING.has(s.state)) ?? recent[0];
    return { do: 'retire', keep, retire: live.filter((s) => s !== keep), why: 'duplicate' };
  }
  if (live.length === 1) {
    const s = live[0];
    // (Of her own folder alone: another one, which a /cd of hers asks about, is answered in her terminal.)
    if (s.state === 'gate' && s.gate === 'trust' && !s.otherFolder && letIn(i.trusted, s, nodes.get(s.nodeId)?.os)) return { do: 'trust', session: s };
    return { do: 'nothing', session: s };
  }

  const onlineNodes = [...nodes.values()].filter((n) => n.online);
  if (i.booting) return { do: 'wait', reason: 'waiting for your computers to report in' };
  if (onlineNodes.some((n) => !i.reported.has(n.id))) return { do: 'wait', reason: 'waiting for a computer to report its sessions' };
  // She may be running there: a second one is never started on a guess. Nor is her conversation given up on one: a session
  // that ended holds a new one back too when it is her current one, or may be with none remembered. The owner may ("start her afresh").
  const current = i.current && !i.retired.has(i.current.id) ? i.current : null;
  const unread = (i.unread ?? []).find((s) => online(s.nodeId) && !i.retired.has(s.id) && maybeLysica(s) && (s.state !== 'exited' || !current || current.id === s.id));
  if (unread) return { do: 'wait', reason: `${nodes.get(unread.nodeId)?.name ?? 'a computer'} lists a session this release of Fleet cannot read, which may be hers; she goes on once it can, or start her afresh` };

  // Her session on a computer that went offline: the one the hub still lists, or (after a hub restart, when it lists
  // none) the one the keeper last saw running.
  // (Listed or not, running or exited: her current session on an offline computer is waited for.)
  const known = current && nodes.has(current.nodeId) && !online(current.nodeId) ? current : null;
  const stranded = running.find((s) => !online(s.nodeId)) ?? known;
  if (stranded) {
    const n = nodes.get(stranded.nodeId);
    const seen = n ? Date.parse(n.lastSeen) : NaN;
    const since = Math.max(Number.isFinite(seen) ? seen : 0, i.startedAt);
    if (i.restarting?.has(stranded.nodeId)) return { do: 'wait', reason: `she is on ${n?.name ?? 'a computer'}, which is restarting into a new release` };
    if (i.now - since < i.strandedGraceMs) return { do: 'wait', reason: `she is on ${n?.name ?? 'a computer'}, which went offline; waiting for it to come back` };
  }

  // Her own session first: reviving it keeps her conversation. While her current session is known, only it continues
  // (an older one left behind is superseded, never revived in its place); with none remembered, her newest.
  const revivable = (s: SessionInfo) => s.state === 'exited' && online(s.nodeId) && i.reported.has(s.nodeId);
  const exited = current ? hers.find((s) => s.id === current.id && revivable(s)) : hers.find(revivable);
  if (exited) {
    const own = i.accounts.find((a) => a.id === exited.accountId);
    const ownOk = own && own.status === 'ready' && (!own.depletedUntil || Date.parse(own.depletedUntil) <= i.now) && !full.includes(own.id);
    const other = pickAccount(i.accounts, exited.nodeId, [exited.accountId, ...full], i.now);
    // Ready by a guessed hour alone, hers may be empty still: then one that is not goes first, as in every pick (ADR-047).
    if (ownOk && !leavesFor(own, other, i.now)) return { do: 'revive', session: exited };
    if (other) return { do: 'move', session: exited, accountId: other.id };
    // Her conversation lives on this computer: she waits for headroom here rather than start a new one elsewhere. Only
    // the owner gives it up ("start her afresh"); only a computer that went offline makes her start elsewhere.
    const where = nodes.get(exited.nodeId)?.name ?? 'her computer';
    // The cap, not usage, when an account would take her but for its session cap (H-3).
    const capped = ownOkButFull(own, i) || pickAccount(i.accounts, exited.nodeId, [exited.accountId], i.now) !== null;
    if (capped) return { do: 'wait', reason: `every account on ${where} with headroom is at its session cap; she resumes when a place frees up, or start her afresh` };
    if (own && accountRefused(own)) return { do: 'wait', reason: `her account's plan has ended or is unpaid, and no other on ${where} has headroom for her; she resumes when one does, or start her afresh` };
    return { do: 'wait', reason: `no account on ${where} has headroom for her; she resumes when one does, or start her afresh` };
  }

  if (!onlineNodes.length) return { do: 'wait', reason: 'no computer is online' };
  // Where she lived last, then any online computer with an account that has headroom.
  const home = [...all].sort(newestFirst).find((s) => online(s.nodeId))?.nodeId;
  const order = [...onlineNodes].sort((a, b) => Number(b.id === home) - Number(a.id === home) || a.name.localeCompare(b.name));
  for (const n of order) {
    const acc = pickAccount(i.accounts, n.id, full, i.now);
    // Only one conversation of hers continues: a new one supersedes every earlier session of hers (on a computer that
    // went offline, or left exited), and those are retired, never revived in its place later.
    const supersede: Superseded[] = hers.map((s) => ({ id: s.id, nodeId: s.nodeId }));
    if (known && !supersede.some((x) => x.id === known.id)) supersede.push({ id: known.id, nodeId: known.nodeId });
    if (acc && n.roots.length) return { do: 'spawn', nodeId: n.id, accountId: acc.id, cwd: n.roots[0], supersede };
  }
  if (full.length && order.some((n) => n.roots.length && pickAccount(i.accounts, n.id, [], i.now))) return { do: 'wait', reason: 'every account with headroom on an online computer is at its session cap; she starts when a place frees up' };
  return { do: 'wait', reason: 'no account with headroom is logged in on an online computer' };
}

/** Her own account would take her back but for its session cap. */
function ownOkButFull(own: AccountInfo | undefined, i: KeepInput): boolean {
  return !!own && own.status === 'ready' && (!own.depletedUntil || Date.parse(own.depletedUntil) <= i.now) && !!i.full?.has(own.id);
}

/** Why a handoff of this session would be undone at once by the keeper, or null: Lysica asleep (she would be stopped
 *  again), or a retired session of hers (her current one is the session to move). Every handoff asks: the owner's, a
 *  rotation, the supervisor's. `name`: what the owner calls her. */
export function handoffRefusal(s: SessionInfo, o: { asleep: boolean; retired: ReadonlySet<string>; name?: string }): string | null {
  if (!isLysica(s)) return null;
  const name = o.name ?? LYSICA_NAME;
  if (o.asleep) return `${name} is asleep: wake her first`;
  if (o.retired.has(s.id)) return `this ${name} session is retired`;
  return null;
}

/**
 * What to do with sessions a successful start superseded, judged only on what their own computer has reported since it
 * last connected (offline is no evidence: a restarted hub loads every computer offline, and one away may come back with
 * the session running):
 * - pending: its computer has not reported (offline, or online and not yet): decided again once it has;
 * - keep: its computer reported it running and the owner is typing into it right now: the duplicate rule then keeps it;
 * - retire: anything else its computer reported (running untouched, exited, or no longer listed): an old conversation
 *   never comes back in the new one's place on its own.
 */
export function supersedable(items: readonly Superseded[], sessions: readonly SessionInfo[], nodes: readonly NodeInfo[], reported: ReadonlySet<string>, humanActive: ReadonlySet<string>): { retire: Superseded[]; pending: Superseded[] } {
  const online = new Set(nodes.filter((n) => n.online).map((n) => n.id));
  const byId = new Map(sessions.map((s) => [s.id, s]));
  const retire: Superseded[] = [];
  const pending: Superseded[] = [];
  for (const x of items) {
    const nodeId = byId.get(x.id)?.nodeId ?? x.nodeId;
    if (!(online.has(nodeId) && reported.has(nodeId))) { pending.push({ id: x.id, nodeId }); continue; }
    const s = byId.get(x.id);
    if (!(s && s.state !== 'exited' && humanActive.has(s.id))) retire.push(x);
  }
  return { retire, pending };
}

/** Retired sessions of hers still running on an online computer (a retired duplicate, one started afresh from): the
 *  keeper stops them before it plans, so the plan never waits on them. */
export function retiredRunning(sessions: readonly SessionInfo[], nodes: readonly NodeInfo[], retired: ReadonlySet<string>, reported: ReadonlySet<string>): SessionInfo[] {
  // Only on a computer that has reported since it connected: before that the hub's list for it may be stale.
  const online = new Set(nodes.filter((n) => n.online && reported.has(n.id)).map((n) => n.id));
  return sessions.filter((s) => isLysica(s) && retired.has(s.id) && s.state !== 'exited' && online.has(s.nodeId));
}

/** A setting holding a JSON list of strings (the trusted camps, the retired sessions) as a set, and with more. */
export function readList(raw: string | null): Set<string> {
  try { const v: unknown = JSON.parse(raw ?? '[]'); return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []); } catch { return new Set(); }
}
export function addToList(raw: string | null, ...keys: string[]): string {
  return JSON.stringify([...new Set([...readList(raw), ...keys])]);
}
/** A setting holding a JSON list of superseded sessions (lysica.superseding); anything else in it reads as none. */
export function readSuperseded(raw: string | null): Superseded[] {
  try {
    const v: unknown = JSON.parse(raw ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is Superseded => !!x && typeof x.id === 'string' && typeof x.nodeId === 'string') : [];
  } catch { return []; }
}

/**
 * She exits right after every start (a broken transcript, binary or MCP config): `starts` are the times the keeper
 * started or revived her; three inside a minute count as a failure, so the back-off applies instead of a tight loop.
 */
export function startsTooFast(starts: readonly number[], now: number, max = 3, windowMs = 60_000): boolean {
  return starts.filter((t) => now - t < windowMs).length >= max;
}

/** How long to wait before trying again after `failures` failed attempts in a row: 5 s doubling, at most 5 minutes. */
export function keepBackoffMs(failures: number): number {
  return failures <= 0 ? 0 : Math.min(5 * 60_000, 5_000 * 2 ** (failures - 1));
}

/** Which launch (charter, MCP server, model) her session last got from this hub: `{id, fp}` as JSON, or null. */
export function readLaunched(raw: string | null): { id: string; fp: string } | null {
  try {
    const v = JSON.parse(raw ?? 'null') as { id?: unknown; fp?: unknown } | null;
    return v && typeof v.id === 'string' && typeof v.fp === 'string' ? { id: v.id, fp: v.fp } : null;
  } catch { return null; }
}

/**
 * Should her running session be restarted to take what she is launched with now? Only between turns (idle, the owner
 * not typing into it), and only when the hub did not give this session this launch: a node that restarted into a release
 * (ADR-006) resumes her with the charter it saved, and a session from before the hub kept the record has none.
 */
export function staleLaunch(s: SessionInfo, launched: { id: string; fp: string } | null, fp: string, humanActive: ReadonlySet<string>): boolean {
  if (s.state !== 'idle' || humanActive.has(s.id)) return false;
  return !launched || launched.id !== s.id || launched.fp !== fp;
}
