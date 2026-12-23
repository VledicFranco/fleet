import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import type { Actor, FleetEvent } from '@fleet/protocol';
import type { Hub } from '../fleet/index.ts';
import { TaskStore } from '../store/index.ts';
import { TaskRunner } from '../tasks/index.ts';
import { apiRouter } from './features.ts';
import type { Ctx } from './router.ts';

function setup(withTasks = true) {
  const audits: Array<{ actor: Actor; action: string; data: Record<string, unknown> }> = [];
  const hub = {
    cfg: { supervisorGate: 'shadow', allowedPermissionModes: ['default'] }, bus: new EventEmitter(),
    sessions: new Map(), nodes: new Map([['n1', { id: 'n1', online: true }]]), reported: new Set(['n1']), unread: { running: () => [], has: () => false },
    accounts: new Map([['a1', { id: 'a1', nodeId: 'n1', name: 'main', status: 'ready' }]]), pickAccount: () => ({ id: 'a1' }), fullAccounts: () => new Set(), budget: { start: () => null },
    db: { setting: () => null, sessionEvents: () => [] },
    event: (e: FleetEvent) => e,
    rpc: async () => { throw new Error('unknown method workdirs.resolve'); },
    audit: (actor: Actor, action: string, _r: unknown, data: Record<string, unknown> = {}) => { audits.push({ actor, action, data }); },
  } as unknown as Hub;
  const store = new TaskStore(new DatabaseSync(':memory:'));
  const runner = withTasks ? new TaskRunner(hub, store, { log: () => {} }) : null;
  return { r: apiRouter(hub, { tasks: runner }), audits, store };
}
const ctx = (actor: Actor, path: string, params: string[] = [], body: Record<string, unknown> = {}) =>
  ({ actor, params, body, url: new URL(`http://x${path}`), res: { on() {} } }) as unknown as Ctx;

test('task routes: Lysica files a task (audited, gated), anyone reads it, only the owner confirms, and no runner means 503', async () => {
  const { r, audits } = setup();
  const body = { objective: 'Write notes', output: 'NOTES.md', nodeId: 'n1', cwd: '/w', done: { kind: 'owner' }, key: 'k1' };
  const out = await r.match('POST', '/api/tasks')!.route.h(ctx('supervisor', '/api/tasks', [], body)) as { task: { id: number; status: string }; existing: boolean };
  assert.deepEqual([out.task.status, out.existing], ['queued', false]);
  assert.deepEqual(audits.filter((a) => a.action === 'task').map((a) => [a.actor, a.data.task, a.data.done]), [['supervisor', out.task.id, 'owner']]);
  assert.ok(audits.some((a) => a.action === 'gate.shadow' && a.data.action === 'task'), 'no supervisor session is running: the gate counts it untrusted');
  const again = await r.match('POST', '/api/tasks')!.route.h(ctx('supervisor', '/api/tasks', [], body)) as { existing: boolean };
  assert.equal(again.existing, true);
  assert.equal(audits.filter((a) => a.action === 'task').length, 1, 'the same key twice is filed and audited once');
  const list = await r.match('GET', '/api/tasks')!.route.h(ctx('supervisor', '/api/tasks?active=1')) as { tasks: unknown[] };
  assert.equal(list.tasks.length, 1);
  assert.equal(r.match('POST', `/api/tasks/${out.task.id}/confirm`)!.route.humanOnly, true);
  assert.equal(r.match('POST', `/api/tasks/${out.task.id}/cancel`)!.route.humanOnly, false);
  await assert.rejects(async () => r.match('GET', '/api/tasks/x')!.route.h(ctx('human', '/api/tasks/x', ['x'])), (e: { status?: number }) => e.status === 400);
  await assert.rejects(async () => r.match('POST', '/api/sessions')!.route.h(ctx('supervisor', '/api/sessions', [], { nodeId: 'n1', cwd: '/w2', name: 'task-9' })), (e: { status?: number }) => e.status === 400, 'task- names are the hub\'s');
  await assert.rejects(async () => r.match('POST', '/api/sessions')!.route.h(ctx('human', '/api/sessions', [], { nodeId: 'n1', cwd: '/w' })), (e: { status?: number }) => e.status === 409, 'a queued task holds its folder');
  const off = setup(false);
  await assert.rejects(async () => off.r.match('GET', '/api/tasks')!.route.h(ctx('human', '/api/tasks')), (e: { status?: number }) => e.status === 503);
});

test('task routes: a ?limit= that is not a positive whole number falls back to the default instead of failing, and the store caps it', async () => {
  const { r, store } = setup();
  // More tasks than the cap (200), so the default (50), the cap and "every row" all differ.
  for (let i = 0; i < 201; i++) {
    store.add({ key: `k${i}`, objective: `Write notes ${i}`, output: 'NOTES.md', done: { kind: 'owner' }, nodeId: 'n1', cwd: `/w${i}`, accountId: null, model: null, maxAttempts: 1, deadlineAt: '2099-01-01T00:00:00.000Z', createdBy: 'supervisor' });
  }
  const count = async (query: string) => (await r.match('GET', '/api/tasks')!.route.h(ctx('human', `/api/tasks${query}`)) as { tasks: unknown[] }).tasks.length;
  for (const limit of ['abc', '2.5x', '-1', '0', '']) assert.equal(await count(`?limit=${limit}`), 50, `limit=${limit}`);
  assert.equal(await count('?limit=2.5'), 2, 'a fraction is rounded down, not a 500');
  assert.equal(await count('?limit=1'), 1);
  for (const limit of ['1000', '1e20']) assert.equal(await count(`?limit=${limit}`), 200, `limit=${limit}: the store's cap`);
});
