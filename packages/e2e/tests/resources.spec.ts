// What sessions take, and the owner's limit on it (O-12): a node tells the hub each session's memory and CPU, and
// fleet_status shows them; past FLEET_MAX_MEMORY_MB the node refuses a new worker and says why, while everything it
// already had goes on: its sessions come back after a restart, a worker changes account, and Lysica returns. A task waits
// for room there, says why, and runs once there is some.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { NodeResources, SessionInfo, TaskInfo } from '@fleet/protocol';
import { alive, Fleet, FLEET_ROOT } from '../src/harness.ts';

let fleet: Fleet;
let worker: SessionInfo;

test.beforeAll(async () => {
  fleet = await Fleet.start({ nodes: ['alpha'] });
  await fleet.loggedInAccount('alpha', 'main');
  await fleet.loggedInAccount('alpha', 'spare');
  worker = await fleet.readyWorker('alpha', 'builder', { accountId: (await fleet.account('main')).id });
});
test.afterAll(async () => { await fleet?.stop(); });
test.describe.configure({ mode: 'serial' });

const resources = async () => (await fleet.ok<{ nodes: NodeResources[] }>('GET', '/api/resources')).nodes;
const takes = async (id: string) => (await resources())[0]?.sessions.find((s) => s.sessionId === id);
const lysica = async () => (await fleet.ok<{ session: SessionInfo | null }>('GET', '/api/lysica')).session;

test('O-12 AC-1 (node and hub half, not the page or the map): the node reports what each session takes, and fleet_status shows it', async () => {
  // The second reading, 10 s after the first, is the first with a CPU figure.
  await expect.poll(async () => (await takes(worker.id))?.cpuPct ?? null, { timeout: 40_000 }).not.toBeNull();
  const [node] = await resources();
  const own = node.sessions.find((s) => s.sessionId === worker.id)!;
  expect(own.memMb).toBeGreaterThan(5);
  expect(own.memMb).toBeLessThan(1000);
  expect(own.procs).toBeGreaterThan(0);
  expect(node.node.sessionsMb).toBeGreaterThanOrEqual(own.memMb);
  expect(node.node.totalMb).toBeGreaterThan(node.node.memMb);
  expect(node.node.limitMb).toBeNull();
  const mcp = new Client({ name: 'e2e-resources', version: '0.0.0' });
  await mcp.connect(new StdioClientTransport({
    command: process.execPath, args: ['--import', import.meta.resolve('tsx'), path.join(FLEET_ROOT, 'packages/mcp/src/main.ts')], cwd: FLEET_ROOT,
    env: { ...(process.env as Record<string, string>), FLEET_HUB_URL: fleet.url, FLEET_API_TOKEN: fleet.apiToken },
  }));
  try {
    const r = (await mcp.callTool({ name: 'fleet_status', arguments: {} })) as { content: Array<{ text: string }> };
    const st = JSON.parse(r.content[0].text);
    expect(st.sessions.find((s: { name: string }) => s.name === 'builder').takes.memMb).toBeGreaterThan(5);
    expect(st.nodes[0].takes).toMatchObject({ totalMb: node.node.totalMb, sessionsLimitMb: null });
  } finally { await mcp.close(); }
});

test('O-12 AC-2: past the owner\'s limit a new worker is refused with the figures, and what the node had goes on', async () => {
  await fleet.stopNode('alpha');
  await fleet.startNode('alpha', { FLEET_MAX_MEMORY_MB: '1' });
  await fleet.waitFor((st) => st.nodes[0].online && st.sessions.some((x) => x.id === worker.id && x.state === 'idle' && x.pid !== worker.pid), 30_000, 'builder resumed, past the limit');
  // A start is judged on the last regular reading: the one that has the resumed builder in it.
  await expect.poll(async () => (await takes(worker.id))?.memMb ?? 0, { timeout: 20_000 }).toBeGreaterThan(1);
  const cwd = path.join(fleet.root('alpha'), 'second');
  fs.mkdirSync(cwd, { recursive: true });
  const refused = await fleet.api<{ error: string }>('POST', '/api/sessions', { nodeId: await fleet.nodeId('alpha'), cwd, name: 'second' });
  expect(refused.status).toBe(409);
  expect(refused.data.error).toMatch(/^node memory cap reached: its sessions take \d+ MB and may take 1 MB together \(FLEET_MAX_MEMORY_MB\)\. The most: builder \d+ MB\. Stop one to start another$/);
  expect((await fleet.state()).sessions.some((s) => s.name === 'second')).toBe(false);
  const spare = await fleet.account('spare');
  expect((await fleet.ok<SessionInfo>('POST', `/api/sessions/${worker.id}/handoff`, { accountId: spare.id })).accountId).toBe(spare.id);
  await expect.poll(async () => (await resources())[0]?.node.limitMb, { timeout: 20_000 }).toBe(1);
  // The hub is told so with every reading: it does not ask for each task that waits there.
  expect((await resources())[0].node.refuses).toMatch(/^node memory cap reached: its sessions take \d+ MB and may take 1 MB together \(FLEET_MAX_MEMORY_MB\)$/);
});

test('past the limit a task waits, uncharged, and says why; it runs once a session stops', async () => {
  const waits = async (folder: string) => {
    const cwd = path.join(fleet.root('alpha'), folder);
    fs.mkdirSync(cwd, { recursive: true });
    const { task } = await fleet.ok<{ task: TaskInfo }>('POST', '/api/tasks', { objective: 'say hello', output: 'a greeting', done: { kind: 'owner' }, nodeId: await fleet.nodeId('alpha'), cwd });
    const now = () => fleet.ok<TaskInfo>('GET', `/api/tasks/${task.id}`);
    await expect.poll(async () => (await now()).reason, { timeout: 20_000 }).toMatch(/^node memory cap reached: its sessions take \d+ MB and may take 1 MB together \(FLEET_MAX_MEMORY_MB\)$/);
    return { id: task.id, now };
  };
  const { now } = await waits('task');
  // The runner goes through them oldest first: once it has judged this one, it has judged the first again.
  const later = await waits('later');
  const waiting = await now();
  expect([waiting.status, waiting.attempts]).toEqual(['queued', 0]);
  await fleet.ok('POST', `/api/tasks/${later.id}/cancel`);
  await fleet.ok('DELETE', `/api/sessions/${worker.id}`);
  await expect.poll(async () => { const t = await now(); return [t.attempts, t.sessionId !== null]; }, { timeout: 30_000 }).toEqual([1, true]);
});

test('past the limit Lysica is started, and comes back when her process ends', async () => {
  await fleet.stopHub();
  fleet.hubEnv = { FLEET_LYSICA_KEEP: 'on' };
  await fleet.startHub();
  await expect.poll(async () => (await lysica().catch(() => null))?.state ?? null, { timeout: 60_000 }).not.toBeNull();
  const first = (await lysica())!;
  expect(first.role).toBe('supervisor');
  await expect.poll(async () => (await lysica())?.gate ?? null, { timeout: 20_000 }).toBe('trust');
  await fleet.ok('POST', `/api/sessions/${first.id}/trust`);
  await expect.poll(async () => (await lysica())?.state, { timeout: 20_000 }).toBe('idle');
  const { pid } = (await lysica())!;
  expect(alive(pid)).toBe(true);
  process.kill(pid!, 'SIGKILL'); // her claude, started by this spec's own node
  await expect.poll(async () => { const s = await lysica(); return s && s.pid !== pid ? s.state : null; }, { timeout: 60_000 }).toBe('idle');
  expect((await lysica())!.id).toBe(first.id);
});
