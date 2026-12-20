// A task whose computer has no room for a worker, or is gone as it is asked (O-12): it waits uncharged and says why, the
// computer is asked once a pass at most and not at all while its readings say it is full, and the deadline still ends it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SessionInfo } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import { brief, world } from './tasks.testkit.ts';

test('a task waits, uncharged, while its computer has no room for a worker, says why, and runs once there is some', async () => {
  const figures = 'node memory cap reached: its sessions take 4600 MB and may take 4000 MB together (FLEET_MAX_MEMORY_MB)';
  let refusal: string | null = `${figures}. The most: build 2100 MB. Stop one to start another`;
  const budget = { full: false, holds: [] as string[] };
  const w = world({ refuses: () => refusal, pick: 'a2', budget });
  const { task } = await w.runner.create({ ...brief, maxAttempts: 2 }, 'supervisor');
  const state = () => { const t = w.store.get(task.id)!; return [t.status, t.reason, t.attempts, t.accountId, t.leaseUntil]; };
  for (let pass = 0; pass < 12; pass++) { await w.runner.tick(); w.advance(5000); } // a minute over the limit
  assert.ok(w.calls.filter((c) => c.method === 'session.spawn').length >= 12, 'asked again on every pass');
  assert.deepEqual(state(), ['queued', figures, 0, null, null], 'as it was filed, with the figures and no session name');
  assert.deepEqual(budget.holds.slice(0, 4), ['sp-1', 'not sp-1', 'sp-3', 'not sp-3'], 'no worker of hers is kept for a refused start');
  refusal = 'node session cap reached (8)';
  await w.runner.tick();
  assert.deepEqual(state().slice(0, 3), ['queued', 'node session cap reached (8)', 0]);
  refusal = null;
  await w.runner.tick();
  assert.deepEqual(state().slice(0, 4), ['working', null, 1, 'a2']);
  assert.ok(!w.kinds().includes('task.residual'));
});

test('a computer whose last reading says it has no room is not asked, however many tasks wait for it; one whose reading says it has is', async () => {
  const figures = 'node memory cap reached: its sessions take 4600 MB and may take 4000 MB together (FLEET_MAX_MEMORY_MB)';
  let says: string | null = figures;
  const w = world({ says: () => says });
  const ids: number[] = [];
  for (let i = 0; i < 6; i++) ids.push((await w.runner.create({ ...brief, cwd: `/w/${i}` }, 'owner')).task.id);
  const states = () => ids.map((id) => { const t = w.store.get(id)!; return [t.status, t.reason, t.attempts]; });
  for (let pass = 0; pass < 10; pass++) { await w.runner.tick(); w.advance(5000); }
  assert.equal(w.calls.filter((c) => c.method === 'session.spawn').length, 0);
  assert.deepEqual(states(), ids.map(() => ['queued', figures, 0]));
  says = null;
  await w.runner.tick();
  assert.deepEqual(states(), ids.map(() => ['working', null, 1]));
});

test('a computer that answers it has no room is not asked again for the other tasks of that pass', async () => {
  let room = 0;
  const held = 'node memory cap held: its sessions take 3500 MB and may take 4000 MB together (FLEET_MAX_MEMORY_MB), but 1 just started and will grow, so they count as 7000 MB for now';
  const w = world({ refuses: () => (room-- > 0 ? null : `${held}. Ask again in a minute`) });
  for (let i = 0; i < 6; i++) await w.runner.create({ ...brief, cwd: `/w/${i}` }, 'owner');
  await w.runner.tick();
  const asks = () => w.calls.splice(0).filter((c) => c.method === 'session.spawn').length;
  asks();
  for (let pass = 0; pass < 10; pass++) { room = 0; await w.runner.tick(); }
  assert.equal(asks(), 10, 'one ask a pass, for six tasks');
  room = 1;
  await w.runner.tick();
  assert.equal(asks(), 2);
  const all = w.store.list({ active: true, limit: 20 });
  assert.deepEqual(all.map((t) => t.status).sort(), ['queued', 'queued', 'queued', 'queued', 'queued', 'working']);
  for (const t of all.filter((x) => x.status === 'queued')) assert.deepEqual([t.reason, t.attempts], [held, 0]);
});

test('a link lost while a task that waited for room was asking charges nothing, and the worker that did start is adopted; lost twice in a row it does', async () => {
  const gone = () => new HttpError(503, 'node disconnected');
  let lost: HttpError | null = null;
  let refusal: string | null = 'node session cap reached (8)';
  const w = world({ refuses: () => refusal, lost: () => lost });
  const { task } = await w.runner.create({ ...brief, maxAttempts: 1 }, 'owner');
  const state = () => { const t = w.store.get(task.id)!; return [t.status, t.reason, t.attempts]; };
  for (let i = 0; i < 3; i++) {
    refusal = 'node session cap reached (8)';
    await w.runner.tick();
    assert.deepEqual(state(), ['queued', 'node session cap reached (8)', 0]);
    refusal = null;
    lost = gone();
    await w.runner.tick();
    assert.deepEqual(state(), ['queued', 'spawn_failed', 0]);
  }
  w.sessions.set('back', { id: 'back', name: `task-${task.id}`, nodeId: 'n1', cwd: '/w/app', role: 'worker', grant: 'observe', state: 'busy' } as SessionInfo);
  await w.runner.tick();
  assert.deepEqual([...state(), w.store.get(task.id)!.sessionId], ['working', null, 1, 'back'], 'its worker had started: its first attempt');

  refusal = null;
  const other = (await w.runner.create({ ...brief, cwd: '/w/other', maxAttempts: 1 }, 'owner')).task;
  await w.runner.tick();
  assert.deepEqual([w.store.get(other.id)!.status, w.store.get(other.id)!.reason], ['residual', 'spawn_failed'], 'it waited for nothing: a start that takes its computer down is not tried for hours');
});

test('a computer gone before it was asked charges nothing', async () => {
  let lost: HttpError | null = new HttpError(503, 'node laptop is offline', true);
  const w = world({ lost: () => lost });
  const { task } = await w.runner.create({ ...brief, maxAttempts: 1 }, 'owner');
  for (let i = 0; i < 3; i++) await w.runner.tick();
  assert.deepEqual([w.store.get(task.id)!.status, w.store.get(task.id)!.attempts], ['queued', 0]);
  lost = null;
  await w.runner.tick();
  assert.deepEqual([w.store.get(task.id)!.status, w.store.get(task.id)!.attempts], ['working', 1]);
});

test('a task whose computer never has room ends at its deadline, not before', async () => {
  const w = world({ refuses: () => 'node memory cap unreadable: FLEET_MAX_MEMORY_MB=6GB is not a whole number of MB, 1 or more. No new work starts' });
  const { task } = await w.runner.create({ ...brief, deadlineMinutes: 5 }, 'owner');
  for (let pass = 0; pass < 4; pass++) { await w.runner.tick(); w.advance(60_000); }
  assert.deepEqual([w.store.get(task.id)!.status, w.store.get(task.id)!.attempts], ['queued', 0]);
  w.advance(2 * 60_000);
  await w.runner.tick();
  assert.deepEqual([w.store.get(task.id)!.status, w.store.get(task.id)!.reason], ['residual', 'deadline']);
});
