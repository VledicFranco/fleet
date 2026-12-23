// A-24: what becomes of a task's worker once Fleet ended the task: stopped within half a minute, unless the owner wrote
// in it, whichever hub ended the task and however long its computer was away.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SessionInfo } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import { DRIVE_ALL } from '../rules/index.ts';
import type { TaskRunner } from './index.ts';
import { brief, world } from './tasks.testkit.ts';

type World = ReturnType<typeof world>;
const found = { exists: true, bytes: 40, contains: true, refused: null };
const missing = { exists: false, bytes: null, contains: null, refused: null };

/** What a call's answer does, done. */
const turn = () => new Promise((r) => setTimeout(r, 0));
/** A task at work, filed by `by`, and its worker. */
const atWork = async (w: World, more: Record<string, unknown> = {}, by = 'human') => {
  const { task } = await w.runner.create({ ...brief, ...more }, by);
  await w.runner.tick();
  return { id: task.id, worker: w.store.get(task.id)!.sessionId! };
};
/** Lets time pass as a running hub has it, a tick every five seconds, until `ok`: after how many seconds that was, or null after `max`. */
const after = async (w: World, max: number, ok: () => boolean, runner: TaskRunner = w.runner): Promise<number | null> => {
  for (let s = 5; s <= max; s += 5) {
    w.advance(5_000);
    void runner.tick(); // not waited for: a pass may hang on a slow computer
    await turn();
    if (ok()) return s;
  }
  return null;
};
const ended = (w: World, id: string) => () => w.sessions.get(id)!.state === 'exited';
const asked = (w: World) => w.calls.filter((c) => c.method === 'session.kill').map((c) => c.params.sessionId);
/** The owner's keys in a session's terminal, as the hub tells of them. */
const typed = (w: World, id: string) => { w.hub.bus.emit('typed', id, 'x'); };

test('A-24 AC-1: solved, failed its last check, past its deadline or canceled: its worker is stopped within 30 s, once, and that is written down', async () => {
  const ends: Array<[string, string, Parameters<typeof world>[0], Record<string, unknown>, (w: World, t: { id: number; worker: string }) => unknown]> = [
    ['solved', 'file found', { check: () => found }, {}, (w, t) => w.stop(t.worker)],
    ['solved', 'the owner confirmed', {}, { done: { kind: 'owner' } }, async (w, t) => { await w.stop(t.worker); w.runner.confirm(t.id, true); }],
    ['residual', 'check_failed', { check: () => missing }, { maxAttempts: 1 }, (w, t) => w.stop(t.worker)],
    ['residual', 'deadline', {}, { deadlineMinutes: 1 }, (w) => { w.advance(60_000); }],
    ['canceled', 'canceled', {}, {}, (w, t) => w.runner.cancel(t.id, 'human')],
  ];
  for (const [status, reason, o, more, end] of ends) {
    const w = world(o);
    const t = await atWork(w, more);
    assert.equal(await after(w, 20, ended(w, t.worker)), null, `${reason}: it runs while its task does`);
    await end(w, t);
    const took = await after(w, 30, ended(w, t.worker));
    assert.ok(took, `${reason}: its worker is stopped within 30 s`);
    assert.deepEqual([w.store.get(t.id)!.status, w.store.get(t.id)!.reason], [status, reason]);
    assert.equal(await after(w, 60, () => asked(w).length > 1), null, `${reason}: asked once, and never again`);
    const told = w.events.filter((e) => e.kind === 'audit.kill');
    assert.deepEqual(told.map((e) => [e.actor, e.sessionId, e.nodeId, e.data.task]), [['system', t.worker, 'n1', t.id]], reason);
    assert.match(String(told[0].data.reason), /^its task ended \(/);
  }
});

test('A-24 AC-1: a stop that failed, or was answered while the worker runs on, is asked again, and a restarted hub asks for one still owed', async () => {
  const w = world({ check: () => found, stops: (n) => (n === 1 ? new HttpError(504, 'no answer in time') : n === 2 ? 'runs' : null) });
  const t = await atWork(w);
  await w.stop(t.worker);
  assert.ok(await after(w, 30, ended(w, t.worker)), 'two stops that did nothing, and still within 30 s');
  assert.equal(asked(w).length, 3);
  assert.ok(w.calls.filter((c) => c.method === 'session.kill').every((c) => (c.ms ?? Infinity) <= 10_000), 'one that is not answered is given up in time for the next');

  const runsOn = world({ check: () => found, stops: () => 'runs' });
  const u = await atWork(runsOn);
  await runsOn.stop(u.worker);
  await after(runsOn, 60, () => false);
  assert.equal(asked(runsOn).length, 6, 'one it cannot end is asked every 10 s, not every tick');
  assert.equal(runsOn.events.filter((e) => e.kind === 'audit.kill').length, 0, 'and never told as stopped');

  const dies = world({ check: () => found, stops: (n) => (n === 1 ? new HttpError(503, 'the link closed') : null) });
  const v = await atWork(dies);
  await dies.stop(v.worker);
  await after(dies, 5, () => false);
  const next = dies.nextHub(dies.runner);
  assert.ok(await after(dies, 30, ended(dies, v.worker), next), 'the next hub asks for the stop the first one owed');
});

test('A-24 AC-1: another task\'s check that hangs holds back neither a deadline nor the stop after it', async () => {
  const w = world({ check: () => new Promise(() => undefined) });
  const slow = await atWork(w, { cwd: '/w/slow' });
  const t = await atWork(w, { deadlineMinutes: 3 });
  w.sessions.get(slow.worker)!.state = 'idle';
  await after(w, 170, () => w.store.get(slow.id)!.status === 'verifying');
  assert.equal(w.store.get(slow.id)!.status, 'verifying', 'its check is asked and never answered: the pass over the tasks stands still');
  const past = await after(w, 180, () => Date.parse(w.store.get(t.id)!.deadlineAt) <= Date.parse(w.store.get(t.id)!.finishedAt ?? ''));
  assert.ok(past, 'its deadline ends it all the same');
  assert.ok(ended(w, t.worker)() || await after(w, 25, ended(w, t.worker)), 'and its worker is stopped');
});

test('A-24 AC-1: a task canceled while its worker starts has it stopped once it is there, whether the start was answered or not', async () => {
  let started = () => {};
  const w = world({ slowSpawn: new Promise<void>((r) => { started = r; }) });
  await atWork(w, { cwd: '/w/first' }); // the kit holds the second start's answer
  const { task } = await w.runner.create(brief, 'human');
  await turn();
  w.runner.cancel(task.id, 'human');
  await after(w, 10, () => false);
  assert.deepEqual(asked(w), [], 'no worker yet');
  started();
  await turn();
  assert.equal(w.store.get(task.id)!.sessionId, 'w2', 'its worker is known by the canceled task');
  assert.ok(await after(w, 30, ended(w, 'w2')));
  assert.deepEqual(asked(w), ['w2']);

  // Its answer was lost, and the worker its computer started all the same shows up later, under the task's name.
  const l = world({ lost: () => new HttpError(504, 'no answer in time') });
  const { task: u } = await l.runner.create(brief, 'human');
  await l.runner.tick();
  l.runner.cancel(u.id, 'human');
  await after(l, 60, () => false);
  l.sessions.set('late', { id: 'late', nodeId: 'n1', name: `task-${u.id}`, cwd: '/w/app', role: 'worker', grant: 'observe', state: 'busy' } as SessionInfo);
  assert.ok(await after(l, 30, ended(l, 'late')));
  assert.deepEqual(asked(l), ['late']);
});

test('A-24: what must not change: a result or a retry the owner refused keeps its worker, and so does a task that ended before this release', async () => {
  const w = world();
  const t = await atWork(w, { done: { kind: 'owner' } });
  await w.stop(t.worker);
  w.runner.confirm(t.id, false);
  assert.equal(w.store.get(t.id)!.reason, 'owner_rejected');
  assert.equal(await after(w, 180, () => asked(w).length > 0), null);

  // The owner dismissed its retry in the last seconds before its deadline: that is how it ended, not by the deadline.
  const d = world({ check: () => missing });
  const u = await atWork(d, { deadlineMinutes: 1 }, 'supervisor');
  await d.stop(u.worker);
  d.suggestions[0].status = 'dismissed';
  d.advance(60_000);
  assert.equal(await after(d, 180, () => asked(d).length > 0), null);
  assert.equal(d.store.get(u.id)!.reason, 'retry_dismissed');

  const old = world({ check: () => found });
  const v = await atWork(old);
  old.store.update(v.id, { attempts: 1 }, { status: 'solved', finishedAt: '2026-12-14T10:00:00.000Z' }); // as the release before wrote it
  assert.equal(await after(old, 180, () => asked(old).length > 0), null);
});

test('A-24 AC-2: a worker the owner wrote in stays, also when they wrote before a restart of the hub or once the task had ended; an accepted suggestion is not their writing', async () => {
  const w = world({ check: () => found });
  const t = await atWork(w);
  typed(w, t.worker);
  await w.stop(t.worker);
  assert.equal(w.store.get(t.id)!.status, 'solved');
  assert.equal(await after(w, 180, () => asked(w).length > 0), null, 'it is theirs');

  const r = world({ check: () => found });
  const u = await atWork(r);
  typed(r, u.worker);
  const next = r.nextHub(r.runner);
  await r.stop(u.worker);
  assert.equal(await after(r, 180, () => asked(r).length > 0, next), null, 'the next hub knows it');

  const late = world({ check: () => found, stops: () => new HttpError(504, 'no answer in time') });
  const v = await atWork(late);
  await late.stop(v.worker);
  await after(late, 5, () => false);
  assert.equal(asked(late).length, 1);
  typed(late, v.worker);
  assert.equal(await after(late, 180, () => asked(late).length > 1), null, 'written in while its stop failed: not asked again');

  const s = world({ check: (n) => (n === 1 ? missing : found) });
  const x = await atWork(s, {}, 'supervisor');
  await s.stop(x.worker);
  s.suggestions[0].status = 'accepted';
  s.humans.add(x.worker); // as the accept route marks them, for ten seconds
  await s.runner.tick();
  await s.stop(x.worker);
  assert.equal(s.store.get(x.id)!.status, 'solved');
  assert.ok(await after(s, 30, ended(s, x.worker)));
});

test('A-24 AC-2: it is the session they wrote in that stays, not the worker that took its place', async () => {
  const w = world({ check: () => found });
  const t = await atWork(w);
  typed(w, t.worker);
  w.sessions.get(t.worker)!.state = 'exited';
  await after(w, 180, () => (w.store.get(t.id)!.sessionId ?? t.worker) !== t.worker);
  assert.equal(w.store.get(t.id)!.sessionId, 'w2');
  // Keys in a session that is no task's worker, or no longer this one's, are not taken for it.
  typed(w, t.worker);
  w.sessions.set('mine', { id: 'mine', nodeId: 'n1', name: 'app', cwd: '/w/x', role: 'worker', grant: 'observe', state: 'idle' } as SessionInfo);
  typed(w, 'mine');
  await w.stop('w2');
  assert.ok(await after(w, 30, ended(w, 'w2')));
});

test('A-24 AC-3: a worker whose computer is away when its task ends is stopped within 30 s of that computer\'s next report', async () => {
  const w = world();
  const t = await atWork(w, { deadlineMinutes: 1 });
  w.nodes.get('n1')!.online = false;
  w.reported.delete('n1');
  assert.equal(await after(w, 1800, () => asked(w).length > 0), null, 'nothing is asked of a computer that is away');
  assert.equal(w.store.get(t.id)!.reason, 'deadline');
  w.nodes.get('n1')!.online = true;
  assert.equal(await after(w, 60, () => asked(w).length > 0), null, 'nor before it said what runs there');
  w.reported.add('n1');
  assert.ok(await after(w, 30, ended(w, t.worker)));

  // It ended meanwhile, or the computer no longer has it: nothing is owed.
  const gone = world();
  const u = await atWork(gone, { deadlineMinutes: 1 });
  gone.reported.delete('n1');
  await after(gone, 120, () => false);
  gone.sessions.delete(u.worker);
  gone.reported.add('n1');
  assert.equal(await after(gone, 180, () => asked(gone).length > 0), null);
  assert.deepEqual(gone.store.owed(), []);
  assert.ok(!gone.kinds().includes('audit.kill'), 'Fleet stopped nothing there, and does not say it did');
});

test('A-24 AC-3: a hub on trial or one handing over ends a task and sends no stop: the hub that serves does', async () => {
  const w = world();
  const t = await atWork(w, { deadlineMinutes: 1 });
  Object.assign(w.hub, { handingOver: true });
  assert.equal(await after(w, 120, () => asked(w).length > 0), null);
  Object.assign(w.hub, { handingOver: false });
  w.reported.delete('n1'); // on trial: no computer has reported to it
  assert.equal(await after(w, 60, () => asked(w).length > 0), null);
  assert.equal(w.store.get(t.id)!.reason, 'deadline', 'it ends the task all the same');
  w.reported.add('n1');
  assert.ok(await after(w, 30, ended(w, t.worker)));
});

test('A-24 AC-4: once the worker has stopped its folder takes another task, and it stays in the list', async () => {
  const w = world({ check: () => found });
  const t = await atWork(w);
  await w.stop(t.worker);
  await assert.rejects(w.runner.create({ ...brief, key: 'soon' }, 'human'), /a worker is already running in that folder/);
  await after(w, 30, ended(w, t.worker));
  const next = await atWork(w);
  assert.deepEqual([w.store.get(next.id)!.status, next.worker], ['working', 'w2']);
  assert.ok(w.sessions.has(t.worker), 'ended, not removed');
});

test('A-24 AC-5: Lysica canceling the owner\'s task leaves its worker, unless the owner lets her drive it; one she filed is stopped', async () => {
  const cancel = async (filedBy: string, before: (w: World, worker: string) => void = () => {}) => {
    const w = world();
    const t = await atWork(w, {}, filedBy);
    before(w, t.worker);
    assert.equal(w.runner.cancel(t.id, 'supervisor').status, 'canceled');
    const stopped = await after(w, 30, ended(w, t.worker));
    if (stopped === null) assert.equal(await after(w, 180, () => asked(w).length > 0), null);
    return stopped !== null;
  };
  assert.equal(await cancel('human'), false);
  assert.equal(await cancel('human', (w, id) => { w.sessions.get(id)!.grant = 'drive'; }), true);
  assert.equal(await cancel('human', (w) => { w.settings.set(DRIVE_ALL, 'true'); }), true);
  assert.equal(await cancel('supervisor'), true);
  // The owner typing there a moment ago is AC-2's matter, not a reason she may not cancel.
  assert.equal(await cancel('supervisor', (w, id) => { w.humans.add(id); }), true);
  assert.equal(await cancel('supervisor', typed), false);
});
