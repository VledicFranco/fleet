// The fleet as a graph (docs/vision.md, the «See» test): Lysica at the centre, the owner's computers on either side
// of her, every live session beside its computer. Positions are computed here, by hand: the graph is a small hub with
// spokes, so each computer's sessions stack in a column and nothing can overlap. Pure: FleetMap.tsx draws the result.
import type { AccountInfo, NodeInfo, SessionInfo } from '@fleet/protocol';
import { attention } from '../kit/index.ts';

/** How work flows along an edge: `busy` moves, `waiting` is amber (it needs the owner), `limited` is out of usage. */
export type Flow = 'idle' | 'busy' | 'waiting' | 'limited' | 'off';
export type Side = 'left' | 'right';

export interface LysicaSpot { kind: 'lysica'; id: 'lysica'; x: number; y: number }
export interface ComputerSpot { kind: 'computer'; id: string; x: number; y: number; side: Side; node: NodeInfo; sessions: number; flow: Flow }
export interface SessionSpot {
  kind: 'session'; id: string; x: number; y: number; side: Side;
  session: SessionInfo; account: string; suggestions: number; flow: Flow;
}
export type Spot = LysicaSpot | ComputerSpot | SessionSpot;
export interface Link { id: string; from: string; to: string; side: Side; flow: Flow }
export interface FleetGraph { spots: Spot[]; links: Link[]; width: number; height: number }

/** Box sizes the stylesheet also uses (map.css): a change here moves there too. */
export const SIZE = { lysica: { w: 132, h: 132 }, computer: { w: 176, h: 56 }, session: { w: 248, h: 78 } } as const;
const GAP = { row: 14, group: 30, column: 84 } as const;

const WORSE: Record<Flow, number> = { off: 0, idle: 1, busy: 2, limited: 3, waiting: 4 };

export function sessionFlow(s: SessionInfo, suggestions: number): Flow {
  if (attention(s, suggestions)) return s.state === 'limited' ? 'limited' : 'waiting';
  return s.state === 'busy' || s.state === 'spawning' ? 'busy' : 'idle';
}

/** A computer's edge shows the most urgent thing on it (its own blocked Claude Code first); an offline one carries nothing. */
function computerFlow(node: NodeInfo, flows: Flow[]): Flow {
  if (!node.online) return 'off';
  if (node.claudeBlocked) return 'waiting';
  return flows.reduce<Flow>((worst, f) => (WORSE[f] > WORSE[worst] ? f : worst), 'idle');
}

/**
 * `sessions` are the live workers (Lysica herself, logins and usage checks left out by the caller). Computers go to
 * the right and left of her in turn, by name: a computer never changes side because a session started or ended.
 */
export function fleetGraph(
  nodes: NodeInfo[], sessions: SessionInfo[], accounts: AccountInfo[], suggestions: ReadonlyMap<string, number>,
): FleetGraph {
  const accountName = new Map(accounts.map((a) => [a.id, a.name]));
  const byNode = new Map<string, SessionInfo[]>(nodes.map((n) => [n.id, []]));
  for (const s of sessions) byNode.get(s.nodeId)?.push(s);
  const groupHeight = (n: NodeInfo) => {
    const k = Math.max(1, byNode.get(n.id)!.length);
    return k * SIZE.session.h + (k - 1) * GAP.row;
  };
  const ordered = [...nodes].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const sides: Record<Side, NodeInfo[]> = { right: [], left: [] };
  const tall: Record<Side, number> = { right: 0, left: 0 };
  ordered.forEach((n, i) => {
    const side: Side = i % 2 === 0 ? 'right' : 'left';
    sides[side].push(n);
    tall[side] += groupHeight(n) + GAP.group;
  });

  const spots: Spot[] = [{ kind: 'lysica', id: 'lysica', x: -SIZE.lysica.w / 2, y: -SIZE.lysica.h / 2 }];
  const links: Link[] = [];
  for (const side of ['right', 'left'] as const) {
    const dir = side === 'right' ? 1 : -1;
    const total = Math.max(0, tall[side] - GAP.group);
    // Left edge of each column, mirrored on the left side.
    const computerX = dir * (SIZE.lysica.w / 2 + GAP.column) - (side === 'left' ? SIZE.computer.w : 0);
    const sessionX = dir * (SIZE.lysica.w / 2 + GAP.column + SIZE.computer.w + GAP.column) - (side === 'left' ? SIZE.session.w : 0);
    let y = -total / 2;
    for (const n of sides[side]) {
      const mine = [...byNode.get(n.id)!].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      const h = groupHeight(n);
      const flows = mine.map((s) => sessionFlow(s, suggestions.get(s.id) ?? 0));
      const flow = computerFlow(n, flows);
      spots.push({ kind: 'computer', id: `n-${n.id}`, x: computerX, y: y + h / 2 - SIZE.computer.h / 2, side, node: n, sessions: mine.length, flow });
      links.push({ id: `l-${n.id}`, from: 'lysica', to: `n-${n.id}`, side, flow });
      mine.forEach((s, i) => {
        spots.push({
          kind: 'session', id: `s-${s.id}`, x: sessionX, y: y + i * (SIZE.session.h + GAP.row), side,
          session: s, account: accountName.get(s.accountId) ?? s.accountId, suggestions: suggestions.get(s.id) ?? 0, flow: flows[i],
        });
        links.push({ id: `l-${s.id}`, from: `n-${n.id}`, to: `s-${s.id}`, side, flow: n.online ? flows[i] : 'off' });
      });
      y += h + GAP.group;
    }
  }
  const reach = SIZE.lysica.w / 2 + GAP.column + SIZE.computer.w + GAP.column + SIZE.session.w;
  return {
    spots, links,
    width: (sides.right.length ? reach : SIZE.lysica.w / 2) + (sides.left.length ? reach : SIZE.lysica.w / 2),
    height: Math.max(SIZE.lysica.h, tall.right - GAP.group, tall.left - GAP.group),
  };
}
