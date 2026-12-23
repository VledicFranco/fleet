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
/** What the timeline says of stops: who made each, of which session, and why, or why it did not go through. */
const told = (w: World) => w.events.filter((e) => e.kind === 'audit.kill').map((e) => [e.actor, e.sessionId, e.data.failed ? `failed: ${e.data.failed}` : e.data.reason]);
/** The owner's keys in a session's terminal, as the hub tells of them. */
const typed = (w: World, id: string) => { w.hub.bus.emit('typed', id, 'x'); };

test('A-24 AC-1: solved, failed its last check, past its deadline or canceled: its worker is stopped within 30 s, once, and that is written down', async () => {
  const words: Record<string, string> = { solved: 'its task is solved', residual: 'its task ended unsolved', canceled: 'its task was canceled' };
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
    assert.deepEqual(told(w), [['system', t.worker, words[status]]], `${reason}: in the owner's words`);
    assert.deepEqual(w.events.filter((e) => e.kind === 'audit.kill').map((e) => [e.nodeId, e.data.task]), [['n1', t.id]]);
  }
});

test('A-24 AC-1: a stop that failed, or was answered while the worker runs on, is asked again, and a restarted hub asks for one still owed', async () => {
  const w = world({ check: () => found, stops: (n) => (n === 1 ? new HttpError(504, 'no answer in time') : n === 2 ? 'runs' : null) });
  const t = await atWork(w);
  await w.stop(t.worker);
  assert.ok(await after(w, 30, ended(w, t.worker)), 'two stops that did nothing, and still within 30 s');
  assert.equal(asked(w).length, 3);
  assert.ok(w.calls.filter((c) => c.method === 'session.kill').every((c) => (c.ms ?? Infinity) < 10_000), 'one that is not answered is given up in time for the next, two ticks later');

  const runsOn = world({ check: () => found, stops: () => 'runs' });
  const u = await atWork(runsOn);
  await runsOn.stop(u.worker);
  await after(runsOn, 60, () => false);
  assert.equal(asked(runsOn).length, 6, 'one it cannot end is asked every 10 s, not every tick');
  assert.deepEqual(told(runsOn), [['system', u.worker, 'failed: its computer says it stopped, and it still runs']], 'told once as a stop that did not go through, never as one that did');

  const dies = world({ check: () => found, stops: (n) => (n === 1 ? new HttpError(503, 'the link closed') : null) });
  const v = await atWork(dies);
  await dies.stop(v.worker);
  await after(dies, 5, () => false);
  const next = dies.nextHub(dies.runner);
  assert.ok(await after(dies, 30, ended(dies, v.worker), next), 'the next hub asks for the stop the first one owed');
});

test('A-24 AC-1: the timeline says how a worker ended: by a stop that may have ended it, also where another hub sees the end; not where it ended another way', async () => {
  const lost = () => new HttpError(504, 'no answer in time');
  const unanswered = () => new Promise<null>(() => undefined);
  /** A task solved, and the stop of its worker asked for once, five seconds later. */
  const asking = async (stops: () => Error | 'runs' | Promise<null>) => {
    const w = world({ check: () => found, stops });
    const t = await atWork(w);
    await w.stop(t.worker);
    await after(w, 5, () => false);
    assert.deepEqual(asked(w), [t.worker]);
    return { w, ...t };
  };
  const over = (w: World, id: string) => { w.sessions.get(id)!.state = 'exited'; };
  const stopped = (id: string) => ['system', id, 'its task is solved'];

  // The hub died before it heard the answer: the next one finds the worker ended.
  const a = await asking(unanswered);
  over(a.w, a.worker);
  await after(a.w, 5, () => false, a.w.nextHub(a.w.runner));
  assert.deepEqual([told(a.w), a.w.store.owed()], [[stopped(a.worker)], []]);

  // The answer came before the session's own word that it ended (its computer sends that up to 40 ms later): no failure.
  const b = await asking(() => 'runs');
  over(b.w, b.worker);
  await after(b.w, 60, () => false);
  assert.deepEqual([told(b.w), asked(b.w).length], [[stopped(b.worker)], 1]);

  // The owner typed there while it was being stopped: nothing is asked again, and that stop is still told as Fleet's.
  const c = await asking(unanswered);
  typed(c.w, c.worker);
  await after(c.w, 5, () => false);
  over(c.w, c.worker);
  await after(c.w, 60, () => false);
  assert.deepEqual([told(c.w), asked(c.w).length, c.w.store.owed()], [[stopped(c.worker)], 1, []]);

  // Its stops did nothing, and then the owner closed it, or it ended by itself: Fleet did not stop it.
  for (const theirs of [true, false]) {
    const d = await asking(() => 'runs');
    await after(d.w, 30, () => false);
    if (theirs) typed(d.w, d.worker);
    over(d.w, d.worker);
    await after(d.w, 60, () => false);
    assert.deepEqual([told(d.w).map((x) => String(x[2]).slice(0, 7)), d.w.store.owed()], [['failed:'], []], theirs ? 'the owner closed it' : 'by itself');
  }
  // Its first stop was never answered, and in the seconds after that the owner wrote in it and closed it.
  const g = await asking(lost);
  typed(g.w, g.worker);
  over(g.w, g.worker);
  await after(g.w, 60, () => false);
  assert.deepEqual([told(g.w), g.w.store.owed()], [[['system', g.worker, 'failed: no answer in time']], []]);
  // Stops that fail each time for another reason: the first is told, and no more.
  let n = 0;
  const h = await asking(() => new HttpError(504, `reason ${++n}`));
  await after(h.w, 60, () => false);
  assert.deepEqual([told(h.w), asked(h.w).length > 3], [[['system', h.worker, 'failed: reason 1']], true]);
  // Its computer refused the stop, and it ended before the next one was asked.
  const e = await asking(() => new HttpError(503, 'shutting down', true));
  over(e.w, e.worker);
  await after(e.w, 60, () => false);
  assert.deepEqual(told(e.w), [['system', e.worker, 'failed: shutting down']]);

  // Neither its start nor its stop was answered: its worker is on the task's record from the stop on.
  const f = world({ lost, stops: lost });
  const { task } = await f.runner.create(brief, 'human');
  await f.runner.tick();
  f.runner.cancel(task.id, 'human');
  f.sessions.set('late', { id: 'late', nodeId: 'n1', name: `task-${task.id}`, cwd: '/w/app', role: 'worker', grant: 'observe', state: 'busy' } as SessionInfo);
  await after(f, 5, () => false);
  over(f, 'late');
  await after(f, 60, () => false);
  assert.deepEqual(told(f), [['system', 'late', 'failed: no answer in time'], ['system', 'late', 'its task was canceled']]);
  assert.equal(f.store.get(task.id)!.sessionId, 'late');
});

/** Its computer says that a session ended: up to 40 ms before the session itself reads as ended. */
const exits = (w: World, id: string, nodeId = 'n1', at?: string) => { w.hub.bus.emit('event', { kind: 'session.exited', sessionId: id, nodeId, at, data: {} }); };

test('A-24 AC-1: a session started again or handed to another account right after its stop worked is not stopped again, and its end is told once', async () => {
  const stopped = (id: string) => [['system', id, 'its task is solved']];
  let answer: (how: 'runs') => void = () => {};
  const ways: Array<[string, Parameters<typeof world>[0], (w: World, id: string) => unknown]> = [
    ['the stop is answered and the session is exited', {}, (w, id) => { assert.equal(w.sessions.get(id)!.state, 'exited'); }],
    ['the end is told, and the stop never answered', { stops: () => new Promise(() => undefined) }, exits],
    ['the end is told before the stop is answered', { stops: () => new Promise((r) => { answer = r; }) }, exits],
    ['the end is told in the moment of the session\'s last word', { stops: () => new Promise(() => undefined) }, (w, id) => { w.sessions.get(id)!.updatedAt = '2026-12-14T11:00:00.000Z'; exits(w, id, 'n1', '2026-12-14T11:00:00.000Z'); }],
    ['the end is told behind later word of the session, ended', { stops: () => new Promise(() => undefined) }, (w, id) => { Object.assign(w.sessions.get(id)!, { state: 'exited', updatedAt: '2026-12-14T11:00:01.000Z' }); exits(w, id, 'n1', '2026-12-14T11:00:00.000Z'); }],
  ];
  for (const [way, o, end] of ways) {
    const w = world({ check: () => found, ...o });
    const t = await atWork(w);
    await w.stop(t.worker);
    await after(w, 5, () => false);
    assert.deepEqual(asked(w), [t.worker], way);
    await end(w, t.worker);
    assert.deepEqual([told(w), w.store.owed()], [stopped(t.worker), []], `${way}: settled at once`);
    Object.assign(w.sessions.get(t.worker)!, { state: 'busy', accountId: 'a2' });
    answer('runs');
    await after(w, 60, () => false);
    assert.deepEqual([asked(w).length, told(w), w.sessions.get(t.worker)!.state], [1, stopped(t.worker), 'busy'], way);
  }

  // It ended by itself before a stop was asked for, and runs again: it is the owner's, and Fleet stopped nothing.
  const own = world({ check: () => found });
  const u = await atWork(own);
  await own.stop(u.worker);
  exits(own, u.worker);
  await after(own, 60, () => false);
  assert.deepEqual([asked(own), told(own), own.store.owed()], [[], [], []]);

  // Not settled by another computer's word, nor by a hub that is handing over: the next one finds the session ended, and tells it.
  const w = world({ check: () => found, stops: () => new Promise(() => undefined) });
  const v = await atWork(w);
  await w.stop(v.worker);
  await after(w, 5, () => false);
  exits(w, v.worker, 'n2');
  Object.assign(w.hub, { handingOver: true });
  exits(w, v.worker);
  assert.deepEqual([w.store.owed().map((x) => x.id), told(w)], [[v.id], []]);
  Object.assign(w.hub, { handingOver: false });
  w.sessions.get(v.worker)!.state = 'exited';
  await after(w, 5, () => false, w.nextHub(w.runner));
  assert.deepEqual([w.store.owed(), told(w)], [[], stopped(v.worker)]);
});

test('A-24 AC-1: a session somebody stopped themself after Fleet asked is not told as stopped by Fleet; none is asked for meanwhile, and again if it did not end', async () => {
  const w = world({ check: () => found, stops: () => new HttpError(504, 'no answer in time') });
  const t = await atWork(w);
  await w.stop(t.worker);
  await after(w, 5, () => false);
  w.runner.workers.stoppedByHand(t.worker);
  exits(w, t.worker);
  assert.deepEqual([told(w), w.store.owed()], [[['system', t.worker, 'failed: no answer in time']], []]);

  // Also where the next hub sees the end.
  const n = world({ check: () => found, stops: () => new Promise(() => undefined) });
  const u = await atWork(n);
  await n.stop(u.worker);
  await after(n, 5, () => false);
  n.runner.workers.stoppedByHand(u.worker);
  n.sessions.get(u.worker)!.state = 'exited';
  await after(n, 5, () => false, n.nextHub(n.runner));
  assert.deepEqual([told(n), n.store.owed()], [[], []]);

  // Theirs came before Fleet asked, and did nothing: Fleet asks once theirs had its time, and that stop is told as its own.
  const f = world({ check: () => found });
  const v = await atWork(f);
  await f.stop(v.worker);
  f.runner.workers.stoppedByHand(v.worker);
  assert.equal(await after(f, 5, () => asked(f).length > 0), null, 'theirs is under way');
  assert.ok(await after(f, 25, ended(f, v.worker)));
  assert.deepEqual(told(f), [['system', v.worker, 'its task is solved']]);
});

test('A-24 AC-1: a stop of somebody\'s that did nothing changes nothing of what is told of Fleet\'s, and one of Fleet\'s refused meanwhile stays refused', async () => {
  const refused = () => new HttpError(409, 'the stop failed: its claude is still running', true);
  const done = ['its task is solved'];
  const ways: Array<[string, (w: World, id: string, answer: (how: Error) => void) => unknown, string[]]> = [
    ['theirs was refused, Fleet\'s is not answered', (w, id) => { w.runner.workers.stoppedByHand(id)(); }, done],
    ['both were refused, Fleet\'s first', async (w, id, answer) => { const undone = w.runner.workers.stoppedByHand(id); answer(refused()); await turn(); undone(); }, [`failed: ${refused().message}`]],
    ['both were refused, theirs first', async (w, id, answer) => { w.runner.workers.stoppedByHand(id)(); answer(refused()); await turn(); }, [`failed: ${refused().message}`]],
    ['they pressed twice, and only the second never went', (w, id) => { w.runner.workers.stoppedByHand(id); w.runner.workers.stoppedByHand(id)(); }, []],
  ];
  for (const [way, happens, says] of ways) {
    let answer: (how: Error) => void = () => {};
    const w = world({ check: () => found, stops: () => new Promise((r) => { answer = r; }) });
    const t = await atWork(w);
    await w.stop(t.worker);
    await after(w, 5, () => false);
    await happens(w, t.worker, answer);
    exits(w, t.worker);
    assert.deepEqual([told(w).map((x) => x[2]), w.store.owed()], [says, []], way);
  }
  // None of Fleet's was asked for yet: theirs that never went does not make it so.
  const w = world({ check: () => found });
  const t = await atWork(w);
  await w.stop(t.worker);
  w.runner.workers.stoppedByHand(t.worker)();
  exits(w, t.worker);
  assert.deepEqual([told(w), w.store.owed()], [[], []]);
});

test('A-24 AC-1: a worker its computer lists and this hub cannot read is running: its stop is asked for, and stays owed', async () => {
  const w = world({ check: () => found });
  const t = await atWork(w);
  await w.stop(t.worker);
  w.sessions.delete(t.worker);
  w.unread.add(t.worker);
  assert.ok(await after(w, 30, () => asked(w).length > 0));
  await after(w, 60, () => false);
  assert.deepEqual(w.store.owed().map((x) => x.id), [t.id]);
  w.unread.delete(t.worker);
  await after(w, 5, () => false);
  assert.deepEqual(w.store.owed(), []);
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

  // Nor by a cancel that comes before a tick saw them dismiss its retry: the task had ended by that, as it is told.
  const c = world({ check: () => missing });
  const x = await atWork(c, {}, 'supervisor');
  await c.stop(x.worker);
  c.suggestions[0].status = 'dismissed';
  assert.throws(() => c.runner.cancel(x.id, 'supervisor'), (e) => e instanceof HttpError && e.status === 409 && /already ended \(residual\)/.test(e.message));
  assert.equal(await after(c, 180, () => asked(c).length > 0), null);
  assert.equal(c.store.get(x.id)!.reason, 'retry_dismissed');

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

test('A-24 AC-2: a worker started under a release before this one stays, as nobody noted whether the owner wrote in it; the next worker of its task is stopped', async () => {
  const ends: Array<[string, (w: World, t: { id: number; worker: string }, live: TaskRunner) => unknown]> = [
    ['solved', (w, t) => w.stop(t.worker)], ['residual', (w) => { w.advance(3 * 3_600_000); }], ['canceled', (_, t, live) => live.cancel(t.id, 'human')],
  ];
  for (const [status, end] of ends) {
    const w = world({ check: () => found });
    const t = await atWork(w);
    w.olderRelease();
    const live = w.nextHub(w.runner);
    await end(w, t, live);
    assert.equal(await after(w, 180, () => asked(w).length > 0, live), null, status);
    assert.deepEqual([w.store.get(t.id)!.status, w.store.owed(), told(w)], [status, [], []]);
  }
  const w = world({ check: () => found });
  const t = await atWork(w);
  w.olderRelease();
  w.sessions.get(t.worker)!.state = 'exited';
  await after(w, 180, () => (w.store.get(t.id)!.sessionId ?? t.worker) !== t.worker);
  await w.stop('w2');
  assert.ok(await after(w, 30, ended(w, 'w2')), 'this hub started that one, and would know');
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
