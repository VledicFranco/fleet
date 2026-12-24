// A task at work whose worker was never told it: stopped or ended before its first prompt went in, and started again by hand, or idle only after
// its computer had waited five minutes. Its computer gives that prompt up, as it cannot tell a canceled task from a live one: the hub sends it again.
// And whose words that brief, and a retry, go in with: nobody else's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { FleetEvent, SessionInfo } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import { brief, world } from './tasks.testkit.ts';

type World = ReturnType<typeof world>;
const missing = { exists: false, bytes: null, contains: null, refused: null };
const turn = () => new Promise((r) => setTimeout(r, 0));
/** Its computer says that this session's first prompt never went in. */
const untold = (w: World, sessionId: string) => { w.hub.bus.emit('event', { kind: 'session.initial-prompt.skipped', sessionId, nodeId: 'n1', data: { reason: 'its session was stopped, or ended, before it went in' } } as unknown as FleetEvent); };
/** A task at work, filed by `by`, and its worker, which stands at its folder's trust question. */
const atWork = async (w: World, more: Record<string, unknown> = {}, by = 'human') => {
  const { task } = await w.runner.create({ ...brief, ...more }, by);
  await w.runner.tick();
  const worker = w.sessions.get(w.store.get(task.id)!.sessionId!)!;
  Object.assign(worker, { state: 'gate', gate: 'trust' });
  return { id: task.id, worker };
};
const now = (worker: SessionInfo, state: SessionInfo['state']) => { Object.assign(worker, { state, gate: null }); };
const ticks = async (w: World, seconds: number) => { for (let s = 0; s < seconds; s += 5) { w.advance(5_000); await w.runner.tick(); await turn(); } };
const sent = (w: World, how = 'session.note') => w.calls.filter((c) => c.method === how).map((c) => c.params);
const did = (w: World, id: number) => { const t = w.store.get(id)!; return [t.status, t.attempts, t.reason]; };

test('a worker stopped or ended before it was told its task, and started again by hand, is told it once it is idle, whoever checks the task: no attempt is spent before, and the timeline says that the task was handed over', async () => {
  for (const done of [brief.done, { kind: 'owner' }]) {
    const w = world({ check: () => missing }), way = done.kind;
    const t = await atWork(w, { done });
    now(t.worker, 'exited');
    untold(w, t.worker.id);
    await ticks(w, 60);
    Object.assign(t.worker, { state: 'gate', gate: 'trust' });
    await ticks(w, 90);
    assert.deepEqual([sent(w), did(w, t.id)], [[], ['working', 1, null]], `${way}: it still asks its question`);
    now(t.worker, 'idle');
    await w.stop(t.worker.id); // a turn of the owner's own that ends
    assert.deepEqual(did(w, t.id), ['working', 1, null], `${way}: that proves nothing of the task`);
    await ticks(w, 5);
    assert.deepEqual(sent(w), [{ sessionId: t.worker.id, text: brief.objective, wait: false, alone: true }], way);
    now(t.worker, 'busy');
    await ticks(w, 180);
    now(t.worker, 'idle');
    assert.deepEqual([sent(w).length, sent(w, 'session.submit'), did(w, t.id)], [1, [], ['working', 1, null]], `${way}: once`);
    assert.deepEqual(w.kinds().filter((k) => k !== 'task.verifying'), ['task.created', 'task.started', 'task.started'], way);
    // From here on as any task at work.
    await w.stop(t.worker.id);
    assert.deepEqual(did(w, t.id), done.kind === 'owner' ? ['suspended', 1, 'waiting for the owner'] : ['working', 2, 'file missing'], way);
  }
});

test('a worker that its computer has yet to type its task into, as it stands at a question of its start, however long, or as words stand in its prompt box, is judged for nothing: no attempt is spent, no end, no question to the owner, and the task is not sent beside it', async () => {
  const ways: Array<[string, Record<string, unknown>, string]> = [
    ['the owner checks', { done: { kind: 'owner' } }, 'human'], ['one attempt', { maxAttempts: 1 }, 'human'], ['a file, the owner\'s', {}, 'human'], ['a file, hers', {}, 'supervisor'],
  ];
  for (const [way, more, by] of ways) {
    const w = world({ check: () => missing }), t = await atWork(w, more, by);
    Object.assign(t.worker, { firstPrompt: { text: brief.objective, why: null } });
    const waits = () => { assert.deepEqual([did(w, t.id), sent(w), sent(w, 'session.submit'), w.suggestions], [['working', 1, null], [], [], []], way); };
    await ticks(w, 6 * 60);
    waits();
    now(t.worker, 'idle');
    await ticks(w, 90);
    waits();
    await w.stop(t.worker.id); // a turn of the owner's own that ends
    await ticks(w, 90);
    waits();
    // In: from here on as any task at work.
    Object.assign(t.worker, { state: 'busy', firstPrompt: null });
    await ticks(w, 90);
    now(t.worker, 'idle');
    await w.stop(t.worker.id);
    const [status, attempts] = did(w, t.id);
    assert.deepEqual([status, attempts], { 'the owner checks': ['suspended', 1], 'one attempt': ['residual', 1] }[way] ?? ['working', 2], way);
  }
});

test('the file of a task is read at the end of a turn before its worker was told it: there it solves the task; not there, it costs nothing, also where the worker was told it as that was looked at', async () => {
  for (const made of [true, false]) {
    let answered = () => {};
    const w = world({ check: () => new Promise((r) => { answered = () => { r(made ? { exists: true, bytes: 9, contains: true, refused: null, fresh: true } : missing); }; }) }), t = await atWork(w, { maxAttempts: 1 });
    Object.assign(t.worker, { state: 'idle', gate: null, firstPrompt: { text: brief.objective, why: null } });
    await w.stop(t.worker.id);
    Object.assign(t.worker, { state: 'busy', firstPrompt: null });
    answered();
    await turn();
    assert.deepEqual(did(w, t.id), made ? ['solved', 1, 'file found'] : ['working', 1, null]);
  }
});

test('a file that could not be read at the end of such a turn is not read in the middle of the task\'s own: the task is checked as its worker stops', async () => {
  const w = world({ check: (n) => (n === 1 ? new Error('the disk is away') : missing) }), t = await atWork(w, { maxAttempts: 1 });
  Object.assign(t.worker, { state: 'idle', gate: null, firstPrompt: { text: brief.objective, why: null } });
  await w.stop(t.worker.id);
  assert.deepEqual(did(w, t.id), ['working', 1, 'check could not run']);
  Object.assign(t.worker, { state: 'busy', firstPrompt: null });
  await ticks(w, 180);
  assert.deepEqual(did(w, t.id).slice(0, 2), ['working', 1]);
  now(t.worker, 'idle');
  await w.stop(t.worker.id);
  assert.deepEqual(did(w, t.id), ['residual', 1, 'check_failed']);
});

test('a task that was typed into its worker with nothing to say that it was taken is not told again, as it may be in: it is checked as any other', async () => {
  const w = world({ check: () => missing }), t = await atWork(w);
  Object.assign(t.worker, { state: 'idle', gate: null, firstPrompt: { text: brief.objective, why: 'it was typed there', unsure: true } });
  await ticks(w, 70);
  assert.deepEqual([did(w, t.id), sent(w)], [['working', 2, 'file missing'], []]);
});

test('a task that ended, or has another worker by then, sends its words nowhere', async () => {
  const w = world({ check: () => missing, stops: () => 'runs' });
  const t = await atWork(w);
  untold(w, t.worker.id);
  w.runner.cancel(t.id, 'human');
  now(t.worker, 'idle');
  await ticks(w, 180);
  assert.deepEqual([sent(w), did(w, t.id)], [[], ['canceled', 1, 'canceled']]);
  // Said once it had ended already.
  const late = world(), u = await atWork(late);
  late.runner.cancel(u.id, 'human');
  untold(late, u.worker.id);
  await ticks(late, 180);
  assert.deepEqual(sent(late), []);
  // Gone for a whole lease: the new worker has the brief from its start, and what is said of the first one late is not about it.
  const next = world(), v = await atWork(next);
  now(v.worker, 'exited');
  untold(next, v.worker.id);
  await ticks(next, 180);
  const second = next.sessions.get(next.store.get(v.id)!.sessionId!)!;
  assert.notEqual(second.id, v.worker.id);
  untold(next, v.worker.id);
  now(second, 'idle');
  await ticks(next, 30);
  assert.deepEqual([sent(next), next.calls.filter((c) => c.method === 'session.spawn').map((c) => c.params.prompt)], [[], [brief.objective, brief.objective]]);
});

test('a brief its computer refuses, or that a move to another account cuts, or a stop, is sent again; one that may be in is not', async () => {
  const answers: Array<[unknown, number, string | null]> = [
    [new HttpError(409, 'It asks something: answer it first', true), 2, null], [{ accepted: false, cut: true }, 2, null], [{ accepted: false }, 1, null],
    [{ accepted: false, queued: true }, 1, null], [new HttpError(504, 'no answer in time'), 1, null],
  ];
  for (const [answer, times, reason] of answers) {
    const w = world({ check: () => missing, took: (n) => (n === 1 ? answer : { accepted: true }) }), way = JSON.stringify(answer);
    const t = await atWork(w);
    untold(w, t.worker.id);
    now(t.worker, 'idle');
    await ticks(w, 5);
    if (times === 2) assert.match(String(did(w, t.id)[2]), /^its worker is not told the task yet: /, way);
    await ticks(w, 15);
    assert.deepEqual([sent(w).length, did(w, t.id)], [times, ['working', 1, reason]], way);
    assert.equal(w.kinds().filter((k) => k === 'task.started').length, 2, `${way}: said once it went in, or might have`);
  }
  // Stopped again before that went in.
  const w = world({ took: (n) => { if (n > 1) return { accepted: true }; now(t.worker, 'exited'); return { accepted: false }; } }), t = await atWork(w);
  untold(w, t.worker.id);
  now(t.worker, 'idle');
  await ticks(w, 20);
  now(t.worker, 'idle');
  await ticks(w, 5);
  assert.equal(sent(w).length, 2);
});

test('F12: a brief behind whose words somebody typed before anything said that it was taken is not told: the task says why, no attempt is spent, the timeline does not say that it was handed over, and it is told again', async () => {
  const reason = 'somebody typed into its prompt box before anything said that it was taken: what stands there now has to be sent or cleared, in its terminal';
  const answers: unknown[] = [{ accepted: false, reason }, new HttpError(400, 'words stand in its prompt box', true)];
  const w = world({ check: () => missing, took: () => answers.shift() ?? { accepted: true } }), t = await atWork(w, {}, 'supervisor');
  const stands = () => [sent(w).length, w.kinds().filter((k) => k === 'task.started').length, ...did(w, t.id)];
  untold(w, t.worker.id);
  now(t.worker, 'idle');
  await ticks(w, 5);
  assert.deepEqual(stands(), [1, 1, 'working', 1, `its worker is not told the task yet: ${reason}`]);
  await w.stop(t.worker.id); // they sent what stood there: a turn that proves nothing of the task
  await ticks(w, 5);
  assert.deepEqual(stands(), [2, 1, 'working', 1, 'its worker is not told the task yet: words stand in its prompt box']);
  await ticks(w, 5);
  assert.deepEqual(stands(), [3, 2, 'working', 1, null]);
});

test('the brief of a task Lysica filed goes in as hers, and waits for the owner who types there and for a note of Fleet\'s; it is no suggestion, as at the worker\'s start', async () => {
  const w = world({ check: () => missing }), t = await atWork(w, {}, 'supervisor');
  untold(w, t.worker.id);
  now(t.worker, 'idle');
  const waits = async (why: RegExp) => { await ticks(w, 70); assert.deepEqual([sent(w).length, did(w, t.id)[1]], [0, 1]); assert.match(String(did(w, t.id)[2]), why); };
  w.humans.add(t.worker.id);
  await waits(/^its worker is not told the task yet: human is typing in this session$/);
  w.humans.clear();
  (w.hub.telling as Map<string, unknown>).set(t.worker.id, true);
  await waits(/^its worker is not told the task yet: a note of Fleet's goes first$/);
  (w.hub.telling as Map<string, unknown>).clear();
  await ticks(w, 5);
  assert.deepEqual([sent(w), w.suggestions, did(w, t.id)], [[{ sessionId: t.worker.id, text: brief.objective, wait: false, by: 'supervisor' }], [], ['working', 1, null]]);
});

test('what Fleet types into a worker waits for the owner who types there also where they filed the task: its brief, and the retry after a failed check', async () => {
  const w = world({ check: () => missing }), t = await atWork(w);
  untold(w, t.worker.id);
  now(t.worker, 'idle');
  w.humans.add(t.worker.id);
  await ticks(w, 70);
  assert.deepEqual([sent(w), did(w, t.id)], [[], ['working', 1, 'its worker is not told the task yet: human is typing in this session']]);
  w.humans.clear();
  await ticks(w, 5);
  assert.deepEqual([sent(w).length, did(w, t.id)], [1, ['working', 1, null]]);
  w.humans.add(t.worker.id);
  await w.stop(t.worker.id);
  assert.deepEqual([sent(w, 'session.submit'), did(w, t.id)], [[], ['working', 1, 'retry waits: human is typing in this session']]);
  w.humans.clear();
  await w.stop(t.worker.id);
  assert.deepEqual([sent(w, 'session.submit').length, did(w, t.id)], [1, ['working', 2, 'file missing']]);
});

test('F12: nor does its retry go in with anybody\'s words, whoever filed the task: its computer is told whose they are, or that they are Fleet\'s own, and where it finds some, left in the box or typed behind the retry, the retry waits, no attempt spent, not said sent back', async () => {
  const words = 'It has words in its prompt box that are not part of this', reason = 'somebody typed into its prompt box before anything said that it was taken';
  for (const [by, whose] of [['human', { alone: true }], ['supervisor', { by: 'supervisor' }]] as const) {
    const answers: Array<string | { reason: string }> = [words, { reason }];
    const w = world({ check: () => missing, unprompted: () => answers.shift() ?? null }), t = await atWork(w, {}, by);
    const stands = () => [...did(w, t.id), w.kinds().filter((k) => k === 'task.retried').length];
    now(t.worker, 'idle');
    t.worker.grant = 'drive';
    for (const why of [words, reason]) {
      await w.stop(t.worker.id);
      assert.deepEqual(stands(), ['working', 1, `retry waits: ${why}`, 0], by);
    }
    await w.stop(t.worker.id);
    assert.deepEqual(stands(), ['working', 2, 'file missing', 1], by);
    assert.deepEqual(sent(w, 'session.submit').map(({ sessionId: _, text: __, ...how }) => how), Array(3).fill({ wait: false, ...whose }), by);
  }
});

test('words left in the worker\'s prompt box hold its brief back, whoever filed the task, however long nobody types: its computer reads them there and types nothing, no attempt is spent, and it is told once they are gone', async () => {
  for (const by of ['human', 'supervisor']) {
    let left = true;
    const w = world({ check: () => missing, took: () => (left ? new HttpError(400, 'words stand in its prompt box', true) : { accepted: true }) }), t = await atWork(w, {}, by);
    untold(w, t.worker.id);
    now(t.worker, 'idle');
    await ticks(w, 180);
    assert.deepEqual([did(w, t.id), sent(w, 'session.submit')], [['working', 1, 'its worker is not told the task yet: words stand in its prompt box'], []], by);
    left = false;
    const before = sent(w).length;
    await ticks(w, 15);
    assert.deepEqual([sent(w).length - before, did(w, t.id)], [1, ['working', 1, null]], by);
  }
  // A computer whose Fleet cannot read the box types nothing either, and the owner reads why.
  const old = world({ took: () => new HttpError(400, 'unknown method session.note', true) }), t = await atWork(old);
  untold(old, t.worker.id);
  now(t.worker, 'idle');
  await ticks(old, 5);
  assert.match(String(did(old, t.id)[2]), /^its worker is not told the task yet: its computer runs an older Fleet, which cannot see whether the prompt box is empty/);
});

test('a task whose worker was given it by hand before it was told it: the file it makes solves the task, and it is not told it again; without that file it is told it as ever, and no attempt is spent', async () => {
  for (const made of [true, false]) {
    let answered = () => {};
    const w = world({ check: () => new Promise((r) => { answered = () => { r(made ? { exists: true, bytes: 9, contains: true, refused: null, fresh: true } : missing); }; }) }), t = await atWork(w);
    untold(w, t.worker.id);
    now(t.worker, 'busy');
    await ticks(w, 10);
    now(t.worker, 'idle');
    await w.stop(t.worker.id);
    await ticks(w, 10);
    assert.deepEqual(sent(w), [], 'not while its file is being looked at');
    answered();
    await turn();
    assert.deepEqual(did(w, t.id), made ? ['solved', 1, 'file found'] : ['working', 1, null]);
    await ticks(w, 10);
    assert.equal(sent(w).length, made ? 0 : 1);
  }
  // The owner is the check: a turn of somebody else's is not shown to them as the task's.
  const w = world(), t = await atWork(w, { done: { kind: 'owner' } });
  untold(w, t.worker.id);
  now(t.worker, 'idle');
  await w.stop(t.worker.id);
  assert.deepEqual(did(w, t.id), ['working', 1, null]);
});

test('the next hub sends a brief that is still owed, and one sent as a hub dies is not sent twice', async () => {
  const w = world({ check: () => missing, slowSubmit: () => new Promise<void>(() => {}) }), t = await atWork(w);
  untold(w, t.worker.id);
  const second = w.nextHub(w.runner);
  now(t.worker, 'idle');
  w.advance(5_000);
  await second.tick();
  assert.equal(sent(w).length, 1);
  const third = w.nextHub(second);
  w.advance(5_000);
  await third.tick();
  assert.equal(sent(w).length, 1);
  third.stop();
});
