// What tools.test.ts, reads.test.ts, memory.test.ts and states-only.test.ts share: an MCP server that only collects the tools put on it, a session and a fleet's state
// as a hub would send them, and a hub client that answers what the test says and writes down every call it gets.
import type { ZodRawShape } from 'zod';
import type { FleetState, SessionInfo } from '@fleet/protocol';
import { findSession, type FleetClient } from './client.ts';

export type Handler = (args: Record<string, unknown>) => Promise<{ content: Array<{ text: string }>; isError?: boolean }>;
export type Calls = Array<[string, string, unknown]>;
export type Reply = (method: string, path: string) => { status: number; data: unknown };

/**
 * An MCP server that keeps each tool's handler by its name, and its zod shape: the SDK checks a call's arguments against
 * `z.object(shape)` before the handler runs, so a test of what a schema refuses parses there.
 */
export function fakeServer() {
  const tools = new Map<string, Handler>();
  const shapes = new Map<string, ZodRawShape>();
  const described = new Map<string, string>();
  return { tools, shapes, described, server: { tool: (name: string, d: string, shape: ZodRawShape, cb: Handler) => { tools.set(name, cb); shapes.set(name, shape); described.set(name, d); } } };
}

export const session = (over: Partial<SessionInfo> = {}) => ({ id: 's1', nodeId: 'n1', accountId: 'a1', name: 'builder', cwd: '/w', role: 'worker', state: 'idle', grant: 'observe', autoRotate: false, ...over }) as SessionInfo;
export const state = (sessions: SessionInfo[]): FleetState => ({ nodes: [{ id: 'n1', name: 'alpha' }], accounts: [{ id: 'a1', name: 'main', nodeId: 'n1', status: 'ready' }], sessions, events: [], suggestions: [] }) as unknown as FleetState;

/** All that fleet_status asks besides the fleet's state. */
export const STATUS_ASKS = [['GET', '/api/events?limit=0', undefined], ['GET', '/api/idle?brief=1', undefined], ['GET', '/api/resources', undefined]];

/** A hub client over `st` (a worker `builder` and a probe unless given): a session is found as the real client finds it. */
export function stubClient(calls: Calls, reply: Reply, st: FleetState = state([session(), session({ id: 'p1', name: 'probe-main', role: 'probe' })])) {
  return {
    fleet: async () => st,
    resolveSession: async (ref: string) => findSession(st, ref),
    resolveNode: async () => 'n1',
    resolveAccount: async () => st.accounts[0],
    call: async (method: string, path: string, body?: unknown) => { calls.push([method, path, body]); return reply(method, path); },
  } as unknown as FleetClient;
}
