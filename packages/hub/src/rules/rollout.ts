// Which nodes a release moves, and in what order (ADR-006): every online node that runs another release and has a
// keeper; one without runs from a folder of Fleet's code, and is its owner's to update. The first one updated is the canary, so the order puts the node with the least to lose first: no supervisor
// session (Lysica stays reachable longest), then the fewest running sessions, the name breaking ties. Pure.
import { RELEASE_PREPARE_MS, type NodeInfo, type SessionInfo } from '@fleet/protocol';

export interface RolloutPlan { update: NodeInfo[]; skipped: Array<{ node: NodeInfo; reason: string }> }

export function rolloutPlan(nodes: Iterable<NodeInfo>, sessions: Iterable<SessionInfo>, release: string): RolloutPlan {
  const live = [...sessions].filter((s) => s.state !== 'exited' && (s.role === 'worker' || s.role === 'supervisor'));
  const weight = (n: NodeInfo) => {
    const mine = live.filter((s) => s.nodeId === n.id);
    return [mine.some((s) => s.role === 'supervisor') ? 1 : 0, mine.length];
  };
  const update: NodeInfo[] = [];
  const skipped: RolloutPlan['skipped'] = [];
  for (const n of nodes) {
    if (n.release === release) continue;
    if (!n.online) skipped.push({ node: n, reason: 'offline' });
    else if (!n.keeper) skipped.push({ node: n, reason: 'runs from a folder of its code, which its owner updates by hand' });
    else update.push(n);
  }
  update.sort((a, b) => { const [as, an] = weight(a), [bs, bn] = weight(b); return as - bs || an - bn || a.name.localeCompare(b.name); });
  return { update, skipped };
}

/** The turns of a node asked to update get this long to end (node.update's drainMs). */
export const NODE_DRAIN_MS = 60 * 60_000;

/**
 * How long the hub waits for word from a node it asked to update, by the last thing the node said: asked, it builds
 * the release (waiting RELEASE_PREPARE_MS for its keeper); draining, it waits `drainMs` for its turns to end. Each wait
 * outlasts the node's own by 5 minutes, so the node says how it ended before the hub gives up on it.
 */
export function nodeUpdateWaitMs(said: 'asked' | 'draining', drainMs: number): number {
  return (said === 'asked' ? RELEASE_PREPARE_MS : drainMs) + 5 * 60_000;
}

