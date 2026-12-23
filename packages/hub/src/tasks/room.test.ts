// A task whose computer has no room for a worker, or is gone as it is asked (O-12): it waits uncharged and says why, the
// computer is asked once a pass at most and not at all while its readings say it is full, and the deadline still ends it,
// with what it waited for last.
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

test('a link lost while a task was asking for its worker charges nothing the first time, and the worker that did start is adopted', async () => {
  const gone = () => new HttpError(503, 'node disconnected');
  let lost: HttpError | null = null;
  let refusal: string | null = 'node session cap reached (8)';
  const w = world({ refuses: () => refusal, lost: () => lost });
  const { task } = await w.runner.create({ ...brief, maxAttempts: 1 }, 'owner');
  const state = () => { const t = w.store.get(task.id)!; return [t.status, t.reason, t.attempts]; };
  await w.runner.tick();
  assert.deepEqual(state(), ['queued', 'node session cap reached (8)', 0]);
  refusal = null;
  lost = gone();
  await w.runner.tick();
  assert.deepEqual(state(), ['queued', 'spawn_failed', 0]);
  assert.equal(w.store.get(task.id)!.accountId, null, 'free to run on any account, as it was filed');
  w.sessions.set('back', { id: 'back', name: `task-${task.id}`, nodeId: 'n1', cwd: '/w/app', role: 'worker', grant: 'observe', state: 'busy' } as SessionInfo);
  await w.runner.tick();
  assert.deepEqual([...state(), w.store.get(task.id)!.sessionId], ['working', null, 1, 'back'], 'its worker had started: its first attempt');

  // One that waited for nothing, with no answer in time instead: free once too. Then its last attempt gets none either.
  const other = await w.filed({ cwd: '/w/other', maxAttempts: 1 });
  const then = () => { const t = w.store.get(other.id)!; return [t.status, t.reason, t.attempts, t.sessionId]; };
  lost = new HttpError(504, 'node rpc session.spawn timed out');
  await w.runner.tick();
  assert.deepEqual(then(), ['queued', 'spawn_failed', 0, null]);
  lost = gone();
  await w.runner.tick();
  assert.deepEqual(then(), ['working', null, 1, null], 'not judged before its computer has said what runs there');
  w.advance(3 * 60_000);
  await w.runner.tick();
  assert.deepEqual(then(), ['residual', 'spawn_failed', 1, null], 'a start that takes its computer down is not tried for hours');
});

test('a task never ends as one that could not start while its worker runs, whichever attempt its start was', async () => {
  let lost: HttpError | null = new HttpError(503, 'node disconnected');
  const w = world({ lost: () => lost });
  const task = await w.filed({ maxAttempts: 1 });
  await w.runner.tick(); // the free one
  await w.runner.tick(); // the last one: the worker started, and the link was lost before the hub heard
  lost = null;
  w.sessions.set('back', { id: 'back', name: `task-${task.id}`, nodeId: 'n1', cwd: '/w/app', role: 'worker', grant: 'observe', state: 'busy' } as SessionInfo);
  w.advance(3 * 60_000);
  await w.runner.tick();
  const t = w.store.get(task.id)!;
  assert.deepEqual([t.status, t.reason, t.attempts, t.sessionId], ['working', null, 1, 'back']);
  assert.ok(!w.kinds().includes('task.residual'));
});

test('only the first start that gets no answer is free, whatever the computer says before the next one', async () => {
  const held = 'node memory cap held: its sessions take 40 MB and may take 4000 MB together (FLEET_MAX_MEMORY_MB), but 7 just started and will grow, so they count as 4900 MB for now';
  let says: string | null = held;
  const w = world({ refuses: () => says, lost: () => new HttpError(503, 'node disconnected') });
  const { task } = await w.runner.create({ ...brief, maxAttempts: 2 }, 'owner');
  const states: unknown[] = [];
  const tick = async () => { await w.runner.tick(); const t = w.store.get(task.id)!; states.push([t.status, t.reason, t.attempts]); };
  for (let restart = 0; restart < 3; restart++) for (says of [held, null]) await tick();
  w.advance(3 * 60_000);
  await tick();
  assert.deepEqual(states, [
    ['queued', held, 0], ['queued', 'spawn_failed', 0],
    ['queued', held, 0], ['queued', 'spawn_failed', 1],
    ['queued', held, 1], ['working', null, 2],
    ['residual', 'spawn_failed', 2],
  ]);
});

test('a hub that died as it asked for a worker charges nothing the first time; a worker that did start is adopted', async () => {
  const w = world();
  const real = w.hub.rpc;
  (w.hub as { rpc: unknown }).rpc = (...a: Parameters<typeof real>) => (a[1] === 'session.spawn' ? new Promise(() => undefined) : real(...a));
  const state = (id: number) => { const t = w.store.get(id)!; return [t.status, t.reason, t.attempts]; };
  const dies = async (runner: typeof w.runner) => { void runner.tick(); await new Promise((r) => setImmediate(r)); w.advance(3 * 60_000); return w.nextHub(runner); };
  const lost = (await w.runner.create({ ...brief, maxAttempts: 1 }, 'owner')).task.id;
  let runner = await dies(w.runner);
  assert.deepEqual(state(lost), ['working', null, 1]);
  await runner.tick();
  assert.deepEqual(state(lost), ['queued', 'spawn_failed', 0]);
  runner = await dies(runner);
  await runner.tick();
  assert.deepEqual(state(lost), ['residual', 'spawn_failed', 1]);

  const ran = (await runner.create({ ...brief, maxAttempts: 1 }, 'owner')).task.id;
  runner = await dies(runner);
  w.sessions.set('back', { id: 'back', name: `task-${ran}`, nodeId: 'n1', cwd: '/w/app', role: 'worker', grant: 'observe', state: 'busy' } as SessionInfo);
  for (let i = 0; i < 2; i++) await runner.tick();
  assert.deepEqual([...state(ran), w.store.get(ran)!.sessionId], ['working', null, 1, 'back']);
});

test('the task that has waited longest gets the first place, though newer ones keep coming', async () => {
  let room = 0;
  const w = world({ refuses: () => (room-- > 0 ? null : 'node session cap reached (8)') });
  const file = async (i: number) => (await w.runner.create({ ...brief, cwd: `/w/${i}` }, 'owner')).task.id;
  const ids = [await file(0), await file(1)];
  await w.runner.tick();
  for (let i = 2; i < 7; i++) {
    ids.push(await file(i));
    room = 1;
    await w.runner.tick();
    assert.deepEqual(ids.filter((id) => w.store.get(id)!.status === 'working'), ids.slice(0, i - 1));
  }
});

test('a task refused because eight are active is told which only wait for room, and where', async () => {
  let says: string | null = null;
  const w = world({ says: () => says });
  w.nodes.set('n2', { id: 'n2', name: 'desk', online: true });
  const file = (i: number, nodeId = 'n1') => w.runner.create({ ...brief, cwd: `/w/${i}`, nodeId, done: { kind: 'owner' } }, 'owner');
  for (let i = 0; i < 2; i++) await file(i);
  await w.runner.tick();
  await w.stop('w1');
  says = 'node session cap reached (8)';
  for (let i = 2; i < 8; i++) await file(i);
  for (let pass = 0; pass < 3; pass++) await w.runner.tick();
  await assert.rejects(file(8, 'n2'), { status: 429, message: '8 tasks are active, the most there may be: 1 running, 6 waiting for room on laptop, 1 waiting for the owner. One must end or be canceled first' });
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

test('a task whose computer never has room ends at its deadline, not before, and still says that', async () => {
  const problem = 'node memory cap unreadable: FLEET_MAX_MEMORY_MB=6GB is not a whole number of MB from 1 to 1000000';
  const w = world({ refuses: () => `${problem}. No new work starts` });
  const { task } = await w.runner.create({ ...brief, deadlineMinutes: 5 }, 'owner');
  for (let pass = 0; pass < 4; pass++) { await w.runner.tick(); w.advance(60_000); }
  assert.deepEqual([w.store.get(task.id)!.status, w.store.get(task.id)!.attempts], ['queued', 0]);
  w.advance(2 * 60_000);
  await w.runner.tick();
  assert.deepEqual([w.store.get(task.id)!.status, w.store.get(task.id)!.reason], ['residual', `deadline: it never had room (${problem})`]);
});
