// What observe.test.ts and health.test.ts share: hubs that count into one file, on a clock the test moves. A hub's computers are
// what that file says, as a real hub's are (fleet/hub.ts), and link, leave and type as the test says.
import type { TestContext } from 'node:test';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { CountedDay, FleetEvent, NodeInfo, SessionInfo } from '@fleet/protocol';
import type { Hub, KeyWay } from '../fleet/index.ts';
import { Db } from '../store/index.ts';
import { Observe, type Answered } from './index.ts';

/** Noon in UTC. */
export const NOON = Date.parse('2026-12-24T12:00:00Z'), TODAY = '2026-12-24', DAY = 86_400_000;
export const FAILED: Answered = { feature: 'memory', route: 'GET /api/memory', caller: 'supervisor', status: 500 };

export function desk(t: TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-observe-')), dbs: Db[] = [], running: Observe[] = [];
  t.after(() => { for (const observe of running) observe.close(); for (const db of dbs) db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const clock = { now: NOON, zone: 'UTC' };
  /** A hub on the file: every one opened stays open, as after a kill or beside the one that replaces it. */
  const open = () => {
    const db = new Db(dir), bus = new EventEmitter();
    dbs.push(db);
    const sessions = new Map(['supervisor', 'worker'].map((role) => [role, { id: role, role, nodeId: 'n1' } as SessionInfo]));
    const told: FleetEvent[] = [], nodes = new Map(db.nodes().map((n) => [n.id, n]));
    /** What each linked computer that answers a ping took to, in ms. */
    const answers = new Map<string, number>();
    const hub = { db, bus, sessions, nodes, respondingNodes: async () => answers, announce: (e: FleetEvent) => { told.push(e); bus.emit('event', e); return e; } } as unknown as Hub;
    const observe = new Observe(hub, { zone: () => clock.zone, now: () => clock.now });
    const heard = (kind: string, data: Record<string, unknown> = {}, sessionId: string | null = null, nodeId: string | null = 'n1') => { bus.emit('event', { id: 1, at: '', kind, actor: 'system', sessionId, nodeId, data } satisfies FleetEvent); };
    const used = (tool: unknown, how = 'hook.PostToolUse', by = 'supervisor', nodeId = 'n1') => heard(how, { tool }, by, nodeId);
    const is = (id: string, how: Partial<NodeInfo>) => { const n = { ...nodes.get(id), id, name: id, ...how } as NodeInfo; nodes.set(id, n); db.saveNode(n); };
    /** The computer linked; `data`: what the hub says of it besides (`again`). */
    const links = (id: string, data: Record<string, unknown> = {}) => { is(id, { online: true, connectedAt: new Date(clock.now).toISOString() }); heard('node.connected', data, null, id); };
    /** Its link ended; `data`: that a release restarts it (`update`). */
    const leaves = (id: string, data: Record<string, unknown> = {}) => { is(id, { online: false }); heard('node.disconnected', data, null, id); };
    const types = (sessionId: string, nodeId: string, way: KeyWay['way'], ...ms: number[]) => { for (const took of ms) bus.emit('key.took', { sessionId, nodeId, way, ms: took } satisfies KeyWay); };
    const today = () => observe.read(1).days[0];
    return { db, observe, told, answers, heard, used, links, leaves, types, today, times: (n: number, what: () => void) => { for (let i = 0; i < n; i++) what(); } };
  };
  const started = () => { const h = open(); h.observe.start(); running.push(h.observe); return h; };
  /** The days as they lie in the file. */
  const kept = () => [...open().db.state('observe.days', (v) => v as CountedDay).all()];
  /** The computers noted as away, as they lie in the file. */
  const gone = () => Object.fromEntries(open().db.state('observe.gone', (v) => v).all());
  return { clock, open, started, kept, gone };
}
