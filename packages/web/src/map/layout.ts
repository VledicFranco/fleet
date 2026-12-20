// The words of the live map (docs/vision.md, the «See» test): what a drawn graph is made of (spots and links), how big
// each box is, and how an edge reads (its flow). tree.ts says what becomes a node, graph.ts where each one stands. Pure.
import type { AccountInfo, NodeInfo, SessionInfo, TaskInfo } from '@fleet/protocol';
import { attention } from '../kit/index.ts';

/** How work flows along an edge: `busy` moves, `waiting` is amber (it needs the owner), `limited` is out of usage. */
export type Flow = 'idle' | 'busy' | 'waiting' | 'limited' | 'off';

/** A box on the map. Its size travels with it, so the stylesheet repeats none of them. */
export interface Box { id: string; x: number; y: number; w: number; h: number }
export interface LysicaSpot extends Box { kind: 'lysica'; id: 'lysica' }
export interface ComputerSpot extends Box { kind: 'computer'; node: NodeInfo; sessions: number; flow: Flow }
export interface AccountSpot extends Box { kind: 'account'; account: AccountInfo; flow: Flow }
export interface SessionSpot extends Box { kind: 'session'; session: SessionInfo; task: TaskInfo | null; place: string; suggestions: number; flow: Flow }
/** A task no live session works on: it waits for a worker, or its worker is gone. */
export interface TaskSpot extends Box { kind: 'task'; task: TaskInfo; flow: Flow }
/** Work that needs nobody, counted instead of drawn when there is no room for all of it. `open`: the owner asked to see it. */
export interface FoldSpot extends Box { kind: 'fold'; group: string; open: boolean; place: string; busy: number; idle: number; tasks: number; queued: number; flow: Flow }
export type Spot = LysicaSpot | ComputerSpot | AccountSpot | SessionSpot | TaskSpot | FoldSpot;
/** `path` is the edge's line, as an SVG path: the layout knows what it must go around. */
export interface Link { id: string; from: string; to: string; flow: Flow; path: string }
/** How the map uses its room: computers on both sides of Lysica, on one side, or under her (a phone). */
export type Shape = 'sides' | 'side' | 'stack';
export interface FleetGraph { shape: Shape; spots: Spot[]; links: Link[]; x: number; y: number; width: number; height: number }

/** Box sizes on a wide map. `row` is a session or a task on one line, for when there are too many for `session`. */
export const SIZE = {
  lysica: { w: 132, h: 132 }, computer: { w: 152, h: 52 }, account: { w: 164, h: 52 }, session: { w: 244, h: 78 }, row: { w: 244, h: 30 },
} as const;

const WORSE: Record<Flow, number> = { off: 0, idle: 1, busy: 2, limited: 3, waiting: 4 };
export const byUrgency = (a: { flow: Flow }, b: { flow: Flow }): number => WORSE[a.flow] - WORSE[b.flow];
export const worst = (flows: Flow[]): Flow => flows.reduce<Flow>((w, f) => (WORSE[f] > WORSE[w] ? f : w), 'idle');

export function sessionFlow(s: SessionInfo, suggestions: number): Flow {
  if (attention(s, suggestions)) return s.state === 'limited' ? 'limited' : 'waiting';
  return s.state === 'busy' || s.state === 'spawning' ? 'busy' : 'idle';
}

/** A task the owner must confirm waits for them; one still queued is quiet: Fleet starts it when it can. */
export function taskFlow(t: TaskInfo): Flow {
  return t.status === 'suspended' ? 'waiting' : t.status === 'verifying' ? 'busy' : 'idle';
}

/** A computer's edge shows the most urgent thing on it (its own blocked Claude Code first); an offline one carries nothing. */
export function computerFlow(node: NodeInfo, flows: Flow[]): Flow {
  if (!node.online) return 'off';
  if (node.claudeBlocked) return 'waiting';
  return worst(flows);
}

/**
 * An account's edge: what its sessions need; even with nothing running on it, red when it is out of usage and amber when
 * it needs a login, which only the owner can do.
 */
export function accountFlow(node: NodeInfo, account: AccountInfo, flows: Flow[]): Flow {
  if (!node.online) return 'off';
  return worst(account.status === 'depleted' ? [...flows, 'limited'] : account.status === 'needs-login' ? [...flows, 'waiting'] : flows);
}
