// Which nodes a release moves, and in what order (ADR-006): every online node that runs another release and has a
// keeper. The first one updated is the canary, so the order puts the node with the least to lose first: no supervisor
// session (Lysica stays reachable longest), then the fewest running sessions, the name breaking ties. Pure.
import type { NodeInfo, SessionInfo } from '@fleet/protocol';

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
    else if (!n.keeper) skipped.push({ node: n, reason: 'not run by fleet-keeper' });
    else update.push(n);
  }
  update.sort((a, b) => { const [as, an] = weight(a), [bs, bn] = weight(b); return as - bs || an - bn || a.name.localeCompare(b.name); });
  return { update, skipped };
}
