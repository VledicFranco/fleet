// A hub as the supervisor's gate and her answers meet it, in memory: one worker she drives (`w1`) and one supervisor session
// (`l1`) whose conversation the test writes; for gate.test.ts and asks.test.ts.
import type { Actor, FleetEvent, SessionInfo } from '@fleet/protocol';
import type { Hub } from '../fleet/index.ts';
import type { Ctx } from './router.ts';

export const ev = (kind: string, data: Record<string, unknown> = {}) => ({ kind, data }) as unknown as FleetEvent;

/** A hub with one worker the supervisor drives and one supervisor session whose conversation is `events`. */
export function gateHub(events: FleetEvent[], over: { gate?: 'shadow' | 'off'; failEvents?: boolean; unreported?: boolean; failReads?: boolean; second?: boolean } = {}) {
  const recorded: FleetEvent[] = [];
  /** The name each spawn asked the node for (undefined: none given). */
  const spawned: unknown[] = [];
  const audits: Array<{ actor: Actor; action: string; refs: Record<string, unknown>; data: Record<string, unknown> }> = [];
  const worker = { id: 'w1', nodeId: 'n1', accountId: 'a1', role: 'worker', grant: 'drive', state: 'idle', name: 'builder' } as SessionInfo;
  const lysica = { id: 'l1', nodeId: 'n1', accountId: 'a1', role: 'supervisor', grant: 'observe', state: 'idle', name: 'Lysica' } as SessionInfo;
  const hub = {
    cfg: { supervisorGate: over.gate ?? 'shadow', allowedPermissionModes: ['default'] },
    sessions: new Map([[worker.id, worker], [lysica.id, lysica], ...(over.second ? [['l2', { ...lysica, id: 'l2', nodeId: 'n2' }] as const] : [])]),
    nodes: new Map([['n1', { id: 'n1', name: 'laptop', online: true }], ['n2', { id: 'n2', name: 'desk', online: false }]]),
    reported: new Set(over.unreported ? [] : ['n1']),
    accounts: new Map([['a1', { id: 'a1', name: 'main', nodeId: 'n1' }]]),
    humanIsActive: () => false,
    telling: new Map<string, Promise<void>>(),
    db: {
      setting: () => null,
      sessionEvents: (id: string) => { if (over.failEvents) throw new Error('db down'); return id === 'l1' ? events : []; },
    },
    event: (e: FleetEvent) => { if (over.failReads && e.kind === 'memory.read') throw new Error('db busy'); if (e.sessionId === 'l1') events.push(e); recorded.push(e); return e; },
    audit: (actor: Actor, action: string, refs: Record<string, unknown>, data: Record<string, unknown> = {}) => { audits.push({ actor, action, refs, data }); },
    rpc: async (_n: string, method: string, params: { name?: string } = {}) => {
      if (method !== 'session.spawn') return { ok: true, accepted: true };
      spawned.push(params.name);
      return { ...worker, id: 'w2' };
    },
    pickAccount: () => ({ id: 'a1' }),
    budget: { start: () => null },
    bus: { on() {}, off() {} },
  } as unknown as Hub;
  return { hub, audits, recorded, spawned };
}

export const ctx = (actor: Actor, path: string, params: string[], body: Record<string, unknown> = {}) =>
  ({ actor, params, body, url: new URL(`http://x${path}`), res: { on() {} } }) as unknown as Ctx;
export const shadows = (audits: ReturnType<typeof gateHub>['audits']) => audits.filter((a) => a.action === 'gate.shadow').map((a) => a.data);

/** Her conversation's events for a call of each tool, as Claude Code's hooks tell it: before and after. */
export const called = (...tools: string[]) => tools.flatMap((t) => [ev('hook.PreToolUse', { tool: `mcp__fleet__${t}` }), ev('hook.PostToolUse', { tool: `mcp__fleet__${t}` })]);
