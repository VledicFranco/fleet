// A spawn in its own git worktree (N-7) at the hub: passed on only when asked and only to a node that says it can, never
// turned into a shared-folder spawn, beside a task's folder, and kept on record when the session is forgotten.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SessionInfo } from '@fleet/protocol';
import { loadSecrets } from '../auth/index.ts';
import { owner, sleep, world } from './world.testkit.ts';

const tree = { path: '/w/.claude/worktrees/x-1', branch: 'fleet/x-1', base: 'a'.repeat(40), repo: '/w' };

async function setup(hello: Record<string, unknown>, worktree?: typeof tree, state: SessionInfo['state'] = 'exited') {
  const w = await world(undefined, null, undefined, {}, { tasks: true });
  const t = new Date().toISOString();
  const result: SessionInfo = { id: 's-new', nodeId: 'n1', accountId: 'a2', name: 'x', cwd: worktree?.path ?? '/w', role: 'worker', state, createdAt: t, updatedAt: t, cols: 80, rows: 24, autoRotate: false, grant: 'observe', worktree };
  const node = await w.node('exited', { hello, accounts: [{ id: 'a2', status: 'ready' }], results: { 'session.spawn': result, 'workdirs.resolve': { cwd: '/w' } } });
  const { base, cookie } = await owner(w);
  const post = async (p: string, body: unknown) => {
    const r = await fetch(`http://${base}${p}`, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() as Record<string, unknown> };
  };
  const spawns = () => node.calls.filter((c) => c.method === 'session.spawn').map((c) => c.params);
  return { w, node, post, spawns, done: async () => { node.close(); await w.done(); } };
}
const ask = { nodeId: 'n1', cwd: '/w', name: 'x' };

test('asked for, the node is told; not asked for, the message is as before; anything but true or false is refused', async () => {
  const t = await setup({ worktrees: true }, tree);
  try {
    assert.equal(t.w.hub.nodes.get('n1')?.worktrees, true);
    const r = await t.post('/api/sessions', { ...ask, worktree: true });
    assert.deepEqual([r.status, r.body.worktree], [200, tree]);
    assert.equal(t.spawns()[0].worktree, true);
    assert.match(String(t.spawns()[0].spawnId), /^[0-9a-f-]{36}$/, 'the id the hub knows it by while git works');
    await t.post('/api/sessions', ask);
    await t.post('/api/sessions', { ...ask, worktree: false });
    for (const p of t.spawns().slice(1)) assert.deepEqual(['worktree' in p, 'spawnId' in p], [false, false]);
    for (const bad of ['true', 1, {}]) assert.equal((await t.post('/api/sessions', { ...ask, worktree: bad })).status, 400);
    assert.equal(t.spawns().length, 3, 'a refused one reached no node');
    await t.post('/api/sessions/s-new/forget', {});
    const [forgot] = t.w.db.auditEvents(50).filter((e) => e.kind === 'audit.forget');
    assert.deepEqual(forgot.data, { worktree: tree.path, branch: tree.branch }, 'the one place that still says where it is');
  } finally { await t.done(); }
});

test('a node that predates worktrees is never asked: it would drop the field and use the shared folder', async () => {
  const t = await setup({});
  try {
    const r = await t.post('/api/sessions', { ...ask, worktree: true });
    assert.equal(r.status, 409);
    assert.match(String(r.body.error), /predates worktrees/);
    assert.equal(t.spawns().length, 0);
    assert.equal((await t.post('/api/sessions', ask)).status, 200, 'without one it works as before');
  } finally { await t.done(); }
});

test("beside a task: its folder is refused to a second writer, a worktree of the same repository is not", async () => {
  const t = await setup({ worktrees: true }, undefined, 'idle');
  try {
    const filed = await t.post('/api/tasks', { objective: 'o', output: 'f', nodeId: 'n1', cwd: '/w', done: { kind: 'file', path: 'f' } });
    assert.equal(filed.status, 200, JSON.stringify(filed.body));
    const shared = await t.post('/api/sessions', ask);
    assert.equal(shared.status, 409);
    assert.match(String(shared.body.error), /is working in that folder/);
    assert.equal((await t.post('/api/sessions', { ...ask, worktree: true })).status, 200);
    assert.deepEqual(t.spawns().map((p) => [p.name, p.worktree]), [['task-1', undefined], ['x', true]]);
  } finally { await t.done(); }
});

test("a link lost while git works: the supervisor's start keeps its place past the node's next inventory, which names it", async () => {
  const w = await world(undefined, null, undefined, { supervisor: { workers: 1 } });
  const o = { hello: { worktrees: true }, accounts: [{ id: 'a2', status: 'ready' }], hold: ['session.spawn'] };
  const accounts = [{ id: 'a2', nodeId: 'n1', name: 'a2', configDir: '/c/a2', status: 'ready' }];
  try {
    const node = await w.node('exited', o);
    const { base } = await owner(w);
    const { apiToken } = loadSecrets(w.dir, {}).secrets;
    const spawn = (body: unknown) => fetch(`http://${base}/api/sessions`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${apiToken}` }, body: JSON.stringify(body) }).then((r) => r.status);
    const lost = spawn({ ...ask, worktree: true });
    while (!node.calls.some((c) => c.method === 'session.spawn')) await sleep(20);
    const { spawnId } = node.calls.find((c) => c.method === 'session.spawn')!.params;
    node.close();
    assert.equal(await lost, 503);
    const again = await w.node('exited', o);
    await sleep(100);
    again.send({ t: 'inventory', accounts, sessions: [], starting: [spawnId] });
    await sleep(100);
    assert.equal(w.hub.budget.workers().unsure, 1);
    assert.equal(await spawn(ask), 429, 'her one place is held');
    again.send({ t: 'inventory', accounts, sessions: [] });
    await sleep(100);
    assert.equal(w.hub.budget.workers().unsure, 0, 'an inventory that does not name it: it ended without a session');
  } finally { await w.done(); }
});
