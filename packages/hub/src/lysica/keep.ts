// What keeps Lysica awake (ADR-006): given what the hub knows, the one thing to do next so that exactly one Lysica is
// running on a computer that is online (none while the owner has put her to sleep). She is the fleet's only supervisor and is never "off": when her process exits
// she is revived (same session, same conversation) on her account or moved to one with headroom; when there is none
// she is started; when two are running (her computer came back after she was started elsewhere) the older one is
// retired. The hub's keeper (fleet/keeper.ts) carries the plan out. Pure.
import type { AccountInfo, NodeInfo, SessionInfo } from '@fleet/protocol';
import { pickAccount } from '../rules/index.ts';
import { LYSICA_NAME } from './persona.ts';

export type KeepPlan =
  | { do: 'nothing'; session: SessionInfo }
  | { do: 'retire'; keep: SessionInfo | null; retire: SessionInfo[] }
  | { do: 'rest' }
  | { do: 'trust'; session: SessionInfo }
  | { do: 'wait'; reason: string }
  | { do: 'revive'; session: SessionInfo }
  | { do: 'move'; session: SessionInfo; accountId: string }
  | { do: 'spawn'; nodeId: string; accountId: string; cwd: string };

export interface KeepInput {
  // Arrays, not iterators: the plan reads each list more than once (a Map's values() would read as empty the second time).
  sessions: readonly SessionInfo[];
  nodes: readonly NodeInfo[];
  accounts: readonly AccountInfo[];
  /** The owner put her to sleep (an owner-only switch): none runs until they wake her. */
  asleep: boolean;
  /** Online nodes whose inventory the hub has received: only for those does it know every session. */
  reported: ReadonlySet<string>;
  /** The hub only just started and a known node has not reported yet: it may be holding her. */
  booting: boolean;
  /** Sessions the keeper gave up reviving (their revive failed): she is started afresh instead. */
  abandoned: ReadonlySet<string>;
  /** Folders the owner let her into before ("<nodeId>\n<cwd>"): the trust question is answered for them. */
  trusted: ReadonlySet<string>;
  now: number;
  /** How long a Lysica on a computer that went offline is waited for before another is started. */
  strandedGraceMs: number;
}

export const isLysica = (s: SessionInfo): boolean => s.role === 'supervisor' && s.name === LYSICA_NAME;
export const campKey = (nodeId: string, cwd: string): string => `${nodeId}\n${cwd}`;

const newestFirst = (a: SessionInfo, b: SessionInfo) => b.createdAt.localeCompare(a.createdAt);
const WORKING = new Set(['busy', 'awaiting-permission']);

export function planKeep(i: KeepInput): KeepPlan {
  const nodes = new Map(i.nodes.map((n) => [n.id, n]));
  const online = (id: string) => nodes.get(id)?.online === true;
  const hers = i.sessions.filter(isLysica).sort(newestFirst);
  const running = hers.filter((s) => s.state !== 'exited');

  const live = running.filter((s) => online(s.nodeId));
  if (i.asleep) return live.length ? { do: 'retire', keep: null, retire: live } : { do: 'rest' };
  if (live.length > 1) {
    // Keep the one at work, else the oldest (the longest conversation); the others go.
    const keep = live.find((s) => WORKING.has(s.state)) ?? live[live.length - 1];
    return { do: 'retire', keep, retire: live.filter((s) => s !== keep) };
  }
  if (live.length === 1) {
    const s = live[0];
    if (s.state === 'gate' && s.gate === 'trust' && i.trusted.has(campKey(s.nodeId, s.cwd))) return { do: 'trust', session: s };
    return { do: 'nothing', session: s };
  }

  const onlineNodes = [...nodes.values()].filter((n) => n.online);
  if (i.booting) return { do: 'wait', reason: 'waiting for your computers to report in' };
  if (onlineNodes.some((n) => !i.reported.has(n.id))) return { do: 'wait', reason: 'waiting for a computer to report its sessions' };

  const stranded = running.find((s) => !online(s.nodeId));
  if (stranded) {
    const n = nodes.get(stranded.nodeId);
    const since = n ? Date.parse(n.lastSeen) : 0;
    if (i.now - since < i.strandedGraceMs) return { do: 'wait', reason: `she is on ${n?.name ?? 'a computer'}, which went offline; waiting for it to come back` };
  }

  // Her own session first: reviving it keeps her conversation.
  const exited = hers.find((s) => s.state === 'exited' && online(s.nodeId) && i.reported.has(s.nodeId) && !i.abandoned.has(s.id));
  if (exited) {
    const own = i.accounts.find((a) => a.id === exited.accountId);
    const ownOk = own && own.status === 'ready' && (!own.depletedUntil || Date.parse(own.depletedUntil) <= i.now);
    if (ownOk) return { do: 'revive', session: exited };
    const other = pickAccount(i.accounts, exited.nodeId, [exited.accountId], i.now);
    if (other) return { do: 'move', session: exited, accountId: other.id };
  }

  if (!onlineNodes.length) return { do: 'wait', reason: 'no computer is online' };
  // Where she lived last, then any online computer with an account that has headroom.
  const home = hers.find((s) => online(s.nodeId))?.nodeId;
  const order = [...onlineNodes].sort((a, b) => Number(b.id === home) - Number(a.id === home) || a.name.localeCompare(b.name));
  for (const n of order) {
    const acc = pickAccount(i.accounts, n.id, [], i.now);
    if (acc && n.roots.length) return { do: 'spawn', nodeId: n.id, accountId: acc.id, cwd: n.roots[0] };
  }
  return { do: 'wait', reason: 'no account with headroom is logged in on an online computer' };
}

/** The trusted-camps setting (a JSON list) as a set, and with one more camp. */
export function readCamps(raw: string | null): Set<string> {
  try { const v: unknown = JSON.parse(raw ?? '[]'); return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []); } catch { return new Set(); }
}
export function addCamp(raw: string | null, key: string): string {
  return JSON.stringify([...new Set([...readCamps(raw), key])]);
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
