import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { FleetState, SessionInfo } from '@fleet/protocol';
import { FleetClient, registerFleetTools } from './index.ts';

type Handler = (args: Record<string, unknown>) => Promise<{ content: Array<{ text: string }>; isError?: boolean }>;

function fakeServer() {
  const tools = new Map<string, Handler>();
  return { tools, server: { tool: (name: string, _d: string, _s: unknown, cb: Handler) => { tools.set(name, cb); } } };
}

const session = (over: Partial<SessionInfo> = {}) => ({ id: 's1', nodeId: 'n1', accountId: 'a1', name: 'builder', cwd: '/w', role: 'worker', state: 'idle', grant: 'observe', autoRotate: false, ...over }) as SessionInfo;
const state = (sessions: SessionInfo[]): FleetState => ({ nodes: [{ id: 'n1', name: 'alpha' }], accounts: [{ id: 'a1', name: 'main', nodeId: 'n1', status: 'ready' }], sessions, events: [], suggestions: [] }) as unknown as FleetState;

function stubClient(calls: Array<[string, string, unknown]>, reply: (method: string, path: string) => { status: number; data: unknown }) {
  const st = state([session(), session({ id: 'p1', name: 'probe-main', role: 'probe' })]);
  return {
    fleet: async () => st,
    resolveSession: async (ref: string) => st.sessions.find((s) => s.name === ref || s.id === ref)!,
    resolveNode: async () => 'n1',
    resolveAccount: async () => st.accounts[0],
    call: async (method: string, path: string, body?: unknown) => { calls.push([method, path, body]); return reply(method, path); },
  } as unknown as FleetClient;
}

test('registers the thirteen supervisor tools', () => {
  const { tools, server } = fakeServer();
  registerFleetTools(server as never, stubClient([], () => ({ status: 200, data: {} })));
  assert.deepEqual([...tools.keys()].sort(), ['fleet_answer_permission', 'fleet_handoff', 'fleet_interrupt', 'fleet_keys', 'fleet_kill', 'fleet_last_message', 'fleet_list_sessions', 'fleet_probe_usage', 'fleet_read_screen', 'fleet_send_prompt', 'fleet_spawn', 'fleet_status', 'fleet_wait']);
});

test('a prompt to an observe-only session comes back as a suggestion, a driven one as accepted', async () => {
  const calls: Array<[string, string, unknown]> = [];
  let status = 202;
  const { tools, server } = fakeServer();
  registerFleetTools(server as never, stubClient(calls, () => (status === 202 ? { status, data: { suggestion: { id: 7 } } } : { status, data: { accepted: true } })));
  const send = tools.get('fleet_send_prompt')!;
  assert.deepEqual(JSON.parse((await send({ session: 'builder', text: 'hi' })).content[0].text), { suggested: true, suggestionId: 7, note: 'observe-only session: queued as a suggestion for the owner' });
  status = 200;
  assert.deepEqual(JSON.parse((await send({ session: 'builder', text: 'hi' })).content[0].text), { accepted: true });
  assert.deepEqual(calls[0], ['POST', '/api/sessions/s1/prompt', { text: 'hi' }]);
});

test('a refused call is a tool error with the hub\'s words, never a throw', async () => {
  const { tools, server } = fakeServer();
  const client = stubClient([], () => ({ status: 200, data: {} }));
  (client as unknown as { call: () => Promise<never> }).call = async () => { throw new Error('409: human is typing in this session'); };
  registerFleetTools(server as never, client);
  const r = await tools.get('fleet_kill')!({ session: 'builder' });
  assert.equal(r.isError, true);
  assert.equal(r.content[0].text, '409: human is typing in this session');
});

test('status hides probe sessions', async () => {
  const { tools, server } = fakeServer();
  registerFleetTools(server as never, stubClient([], () => ({ status: 200, data: {} })));
  const st = JSON.parse((await tools.get('fleet_status')!({})).content[0].text);
  assert.deepEqual(st.sessions.map((s: { name: string }) => s.name), ['builder']);
});

test('the client sends the bearer token and turns an error status into "<status>: <error>"', async () => {
  let auth = '';
  const srv = http.createServer((req, res) => { auth = req.headers.authorization ?? ''; res.writeHead(409, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'human is typing in this session' })); });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const c = new FleetClient(`http://127.0.0.1:${(srv.address() as AddressInfo).port}`, 'tok');
    await assert.rejects(c.call('POST', '/api/sessions/x/prompt', { text: 'a' }), /^Error: 409: human is typing in this session$/);
    assert.equal(auth, 'Bearer tok');
  } finally { srv.close(); }
});

test('memory tools: each calls its /api/memory route as the supervisor, with the query in the URL', async () => {
  const { registerMemoryTools } = await import('./index.ts');
  const { tools, server } = fakeServer();
  const calls: Array<[string, string, unknown]> = [];
  registerMemoryTools(server as never, stubClient(calls, () => ({ status: 200, data: { ok: true } })));
  assert.deepEqual([...tools.keys()], ['memory_search', 'memory_facts', 'memory_remember', 'memory_forget']);
  await tools.get('memory_search')!({ query: 'release pipeline', limit: 5, only: 'episodes' });
  await tools.get('memory_facts')!({ kind: 'project' });
  await tools.get('memory_remember')!({ subject: 'fleet', text: 'e2e takes three minutes', replaces: 4 });
  await tools.get('memory_forget')!({ id: 7 });
  assert.deepEqual(calls, [
    ['GET', '/api/memory/search?q=release+pipeline&limit=5&only=episodes', undefined],
    ['GET', '/api/memory/facts?kind=project', undefined],
    ['POST', '/api/memory/facts', { subject: 'fleet', text: 'e2e takes three minutes', kind: undefined, replaces: 4 }],
    ['POST', '/api/memory/facts/7/forget', {}],
  ]);
});

test('tools the provenance gate counts as acting only never answer with text a worker controls', async () => {
  // The fleet tools of ACTS_ONLY in packages/hub/src/rules/supervisor-gate.ts (RFC 002 §2a); keep in step. Its memory
  // and picture tools answer with ids, erased words or Lysica's own prompt (packages/hub/src/api/memory.ts, lysica/media.ts).
  const canary = 'PLANTED-WORKER-TEXT';
  const worker = session({ lastPrompt: canary, lastMessage: canary, pendingPermission: { tool: canary, detail: canary } as never, limitHit: canary as never, gate: canary as never });
  const account = { id: 'a1', name: 'main', nodeId: 'n1', status: 'depleted', depletedReason: canary, usage: null, depletedUntil: null };
  const { tools, server } = fakeServer();
  registerFleetTools(server as never, stubClient([], (_m, path) => ({ status: 200, data: path.includes('/accounts/') ? account : { ...worker, accepted: true } })));
  const args = { session: 'builder', account: 'main', node: 'alpha', cwd: '/w', prompt: 'go', keys: ['enter'], answer: 'yes', decision: 'yes' };
  for (const name of ['fleet_spawn', 'fleet_send_prompt', 'fleet_answer_permission', 'fleet_interrupt', 'fleet_keys', 'fleet_handoff', 'fleet_probe_usage', 'fleet_kill']) {
    const out = await tools.get(name)!(args);
    assert.ok(!out.isError, `${name} must run for the check to mean anything: ${out.content[0]?.text}`);
    assert.ok(!JSON.stringify(out).includes(canary), `${name} answered with worker text: ${out.content[0]?.text}`);
  }
});

test('the task tools file, read and cancel through the hub, and answer with task records only (never worker text)', async () => {
  const { registerTaskTools } = await import('./index.ts');
  const canary = 'PLANTED-WORKER-TEXT';
  const record = { id: 3, key: 'k', objective: 'Write notes', output: 'NOTES.md', done: { kind: 'owner' }, nodeId: 'n1', cwd: '/w', accountId: 'a1', model: null, sessionId: 's1', status: 'working', attempts: 1, maxAttempts: 2, leaseUntil: null, deadlineAt: 'x', reason: null, verified: false, createdBy: 'supervisor', createdAt: 'x', updatedAt: 'x', finishedAt: null, lastMessage: canary };
  const calls: Array<[string, string, unknown]> = [];
  const { tools, server } = fakeServer();
  registerTaskTools(server as never, stubClient(calls, (method, path) => ({ status: 200, data: path === '/api/tasks' && method === 'POST' ? { task: record, existing: false } : path.startsWith('/api/tasks?') || path === '/api/tasks' ? { tasks: [record] } : record })));
  assert.deepEqual([...tools.keys()].sort(), ['fleet_task', 'fleet_task_cancel', 'fleet_task_start', 'fleet_tasks']);
  const start = await tools.get('fleet_task_start')!({ objective: 'Write notes', output: 'NOTES.md', node: 'alpha', cwd: '/w', done_file: 'NOTES.md', done_contains: 'v1' });
  assert.ok(!start.isError, start.content[0]?.text);
  assert.deepEqual(calls[0][2], { objective: 'Write notes', output: 'NOTES.md', nodeId: 'n1', cwd: '/w', done: { kind: 'file', path: 'NOTES.md', contains: 'v1' }, accountId: undefined, model: undefined, key: undefined, deadlineMinutes: undefined, maxAttempts: undefined });
  const noCheck = await tools.get('fleet_task_start')!({ objective: 'x', output: 'y', node: 'alpha', cwd: '/w' });
  assert.ok(noCheck.isError, 'a task without a check is refused before it reaches the hub');
  for (const [name, args] of [['fleet_task_start', { objective: 'a', output: 'b', node: 'alpha', cwd: '/w', done_owner: true }], ['fleet_tasks', { active: true }], ['fleet_task', { id: 3 }], ['fleet_task_cancel', { id: 3 }]] as const) {
    const out = await tools.get(name)!(args as Record<string, unknown>);
    assert.ok(!out.isError, `${name}: ${out.content[0]?.text}`);
    assert.ok(!JSON.stringify(out).includes(canary), `${name} passed on worker text`);
  }
});
