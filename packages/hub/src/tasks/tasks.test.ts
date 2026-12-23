import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SessionInfo } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import { brief, world } from './tasks.testkit.ts';

/** Waits for what a call's answer does once it settles (the runner sends a retry without awaiting it). */
const settled = async (ok: () => boolean) => { for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 10)); };

const found = { exists: true, bytes: 40, contains: true, refused: null };
const missing = { exists: false, bytes: null, contains: null, refused: null };

test('a task goes to a worker with its brief and is solved only when its check passes', async () => {
  const w = world({ check: () => found });
  const { task } = await w.runner.create(brief, 'supervisor');
  assert.equal(task.status, 'queued');
  await w.runner.tick();
  const spawn = w.calls.find((c) => c.method === 'session.spawn')!;
  assert.equal(spawn.params.prompt, 'Write the release notes');
  assert.match(String(spawn.params.appendSystemPrompt), /Done when: the file NOTES\.md exists in your folder and contains «v1\.2»/);
  assert.equal(spawn.params.role, 'worker');
  assert.equal(w.store.get(task.id)!.status, 'working');
  await w.stop('w1');
  const t = w.store.get(task.id)!;
  assert.deepEqual([t.status, t.verified, t.reason], ['solved', true, 'file found']);
  assert.deepEqual(w.calls.find((c) => c.method === 'session.check')!.params, { sessionId: 'w1', path: 'NOTES.md', contains: 'v1.2', since: undefined });
  assert.deepEqual(w.kinds(), ['task.created', 'task.started', 'task.verifying', 'task.solved']);
});

test('a task whose own account is at its session cap runs on the picked one; with none to pick it waits, uncharged', async () => {
  const w = world({ full: ['a1'], pick: 'a2' });
  const { task } = await w.runner.create({ ...brief, accountId: 'a1' }, 'supervisor');
  await w.runner.tick();
  assert.equal(w.calls.find((c) => c.method === 'session.spawn')?.params.accountId, 'a2');
  const none = world({ full: ['a1', 'a2'], pick: null });
  const { task: t2 } = await none.runner.create({ ...brief, accountId: 'a1' }, 'supervisor');
  await none.runner.tick();
  assert.ok(!none.calls.some((c) => c.method === 'session.spawn'), 'no spawn the cap would refuse');
  const waiting = none.store.get(t2.id)!;
  assert.equal(waiting.status, 'queued');
  assert.equal(waiting.reason, 'no_account');
  assert.equal(waiting.attempts, 0, 'no attempt charged');
  assert.equal(w.store.get(task.id)!.status, 'working');
});

test("a task Lysica filed waits, uncharged, while her budget has no place for its worker; the owner's task does not", async () => {
  const budget = { full: true, holds: [] as string[] };
  const w = world({ budget });
  const { task: hers } = await w.runner.create(brief, 'supervisor');
  await w.runner.tick();
  assert.ok(!w.calls.some((c) => c.method === 'session.spawn'), 'no worker past her budget');
  const waiting = w.store.get(hers.id)!;
  assert.deepEqual([waiting.status, waiting.reason, waiting.attempts], ['queued', 'supervisor_budget', 0]);
  const { task: mine } = await w.runner.create({ ...brief, cwd: '/w/other' }, 'human');
  await w.runner.tick();
  assert.equal(w.store.get(mine.id)!.status, 'working', "the owner's task is not hers to spend");
  // A place frees: her worker starts, carrying the spawn id that makes it hers whatever becomes of the task.
  budget.full = false;
  await w.runner.tick();
  assert.equal(w.store.get(hers.id)!.status, 'working');
  assert.deepEqual(budget.holds, ['sp-1', 'started w2'], 'recorded by its session id too: an older node drops the spawn id');
  assert.equal(w.calls.filter((c) => c.method === 'session.spawn').at(-1)!.params.spawnId, 'sp-1');
  assert.equal(w.calls.filter((c) => c.method === 'session.spawn')[0].params.spawnId, undefined, "the owner's worker carries none");
});

test("a spawn of her task's worker the node did not answer holds its place until the node reports", async () => {
  const budget = { full: false, holds: [] as string[] };
  const w = world({ budget, spawnFails: true });
  await w.runner.create(brief, 'supervisor');
  await w.runner.tick();
  assert.deepEqual(budget.holds, ['sp-1', 'unsure sp-1']);
});

test('a worker that says done without doing it is sent back once, then the task ends residual', async () => {
  const w = world({ check: () => missing });
  const { task } = await w.runner.create(brief, 'owner');
  await w.runner.tick();
  await w.stop('w1');
  let t = w.store.get(task.id)!;
  assert.deepEqual([t.status, t.attempts, t.reason], ['working', 2, 'file missing']);
  assert.match(String(w.calls.find((c) => c.method === 'session.submit')!.params.text), /not done yet \(file missing\)/);
  await w.stop('w1');
  t = w.store.get(task.id)!;
  assert.deepEqual([t.status, t.verified, t.reason], ['residual', false, 'check_failed']);
  await w.stop('w1');
  assert.equal(w.store.get(task.id)!.status, 'residual', 'a final task stays final');
});

test('a worker that goes away is replaced after its lease; the second loss ends the task; an absent computer never lapses it', async () => {
  const w = world({ check: () => found });
  const { task } = await w.runner.create(brief, 'owner');
  await w.runner.tick();
  w.sessions.get('w1')!.state = 'exited';
  w.reported.delete('n1');
  w.advance(10 * 60_000);
  await w.runner.tick();
  assert.equal(w.store.get(task.id)!.status, 'working', 'the computer has not reported: held, not lapsed');
  w.reported.add('n1');
  w.advance(10 * 60_000);
  await w.runner.tick();
  assert.equal(w.store.get(task.id)!.status, 'queued', 'lapsed: back in the queue');
  await w.runner.tick();
  assert.equal(w.store.get(task.id)!.sessionId, 'w2', 'a new worker');
  w.sessions.get('w2')!.state = 'exited';
  w.advance(3 * 60_000);
  await w.runner.tick();
  assert.deepEqual([w.store.get(task.id)!.status, w.store.get(task.id)!.reason], ['residual', 'worker_exited']);
});

test('deadlines, failed spawns and an old computer without the check end a task with their own reason', async () => {
  const late = world();
  const a = (await late.runner.create({ ...brief, deadlineMinutes: 5 }, 'owner')).task;
  late.advance(6 * 60_000);
  await late.runner.tick();
  assert.equal(late.store.get(a.id)!.reason, 'deadline');

  const broken = world({ spawnFails: true });
  const b = (await broken.runner.create({ ...brief, maxAttempts: 2 }, 'owner')).task;
  await broken.runner.tick();
  assert.deepEqual([broken.store.get(b.id)!.status, broken.store.get(b.id)!.reason], ['queued', 'spawn_failed']);
  await broken.runner.tick();
  assert.deepEqual([broken.store.get(b.id)!.status, broken.store.get(b.id)!.reason], ['residual', 'spawn_failed']);

  const old = world({ check: () => new Error('unknown method session.check') });
  const c = (await old.runner.create(brief, 'owner')).task;
  await old.runner.tick();
  await old.stop('w1');
  assert.deepEqual([old.store.get(c.id)!.status, old.store.get(c.id)!.reason], ['residual', 'check_unavailable']);
});

test('an owner check waits for the owner; cancel stops tracking; refusals: one task per folder, same key is the same task, bad input', async () => {
  const w = world();
  const { task } = await w.runner.create({ ...brief, done: { kind: 'owner' } }, 'supervisor');
  await w.runner.tick();
  await w.stop('w1');
  assert.equal(w.store.get(task.id)!.status, 'suspended');
  assert.deepEqual([w.runner.confirm(task.id, true).status, w.store.get(task.id)!.verified], ['solved', true]);
  assert.throws(() => w.runner.confirm(task.id, true), /not waiting/);

  const k = await w.runner.create({ ...brief, cwd: '/w/other', key: 'notes-1' }, 'supervisor');
  assert.equal((await w.runner.create({ ...brief, cwd: '/w/other', key: 'notes-1' }, 'supervisor')).existing, true);
  await assert.rejects(async () => w.runner.create({ ...brief, cwd: '/w/other' }, 'supervisor'), (e: { status?: number }) => e.status === 409, 'a task already works there');
  w.sessions.set('h1', { id: 'h1', nodeId: 'n1', cwd: '/w/hand', role: 'worker', state: 'idle' } as SessionInfo);
  await assert.rejects(async () => w.runner.create({ ...brief, cwd: '/w/hand' }, 'owner'), (e: { status?: number }) => e.status === 409, 'a worker already runs there');
  assert.equal(w.runner.cancel(k.task.id, 'human').status, 'canceled');
  await assert.rejects(async () => w.runner.create({ ...brief, done: { kind: 'shell', run: 'rm -rf /' } }, 'owner'), (e: { status?: number }) => e.status === 400, 'no command checks');
  await assert.rejects(async () => w.runner.create({ ...brief, nodeId: 'nope', cwd: '/w/x' }, 'owner'), (e: { status?: number }) => e.status === 404);
  await assert.rejects(async () => w.runner.create({ ...brief, objective: ' ' }, 'owner'), (e: { status?: number }) => e.status === 400);
});

test('a stale step never revives a final task: a task solved while the tick waited on another spawn stays solved', async () => {
  let release!: () => void;
  const w = world({ check: () => found, slowSpawn: new Promise<void>((r) => { release = r; }) });
  w.reported.delete('n1'); // nothing is claimed until both are filed, and A's folder is taken for now
  const a = (await w.runner.create({ ...brief, cwd: '/w/a' }, 'owner')).task; // A's spawn will hang
  const b = (await w.runner.create({ ...brief, cwd: '/w/b' }, 'owner')).task;
  w.sessions.set('hand', { id: 'hand', nodeId: 'n1', cwd: '/w/a', role: 'worker', state: 'idle' } as SessionInfo);
  w.reported.add('n1');
  for (let i = 0; i < 2; i++) await w.runner.tick(); // B gets w1 (the first may join the pass that filing began)
  assert.deepEqual([w.store.get(a.id)!.status, w.store.get(b.id)!.sessionId], ['queued', 'w1']);
  w.sessions.delete('hand');
  w.sessions.get('w1')!.state = 'exited';
  w.advance(3 * 60_000); // B's lease has run out, as the tick will see it
  const tick = w.runner.tick(); // claims A first (hangs), B's step waits behind it
  await w.stop('w1'); // meanwhile B's worker stopped and its check passes
  assert.equal(w.store.get(b.id)!.status, 'solved');
  release();
  await tick;
  assert.deepEqual([w.store.get(b.id)!.status, w.store.get(b.id)!.sessionId], ['solved', 'w1'], 'not requeued, no new worker');
  assert.equal(w.store.get(a.id)!.status, 'working');
  await w.runner.tick();
  assert.equal(w.calls.filter((c) => c.method === 'session.spawn').length, 2, 'one worker each, never a third');
});

test('a task waiting for the owner keeps waiting when its worker is closed: no new worker, the owner can still answer', async () => {
  const w = world();
  const t = (await w.runner.create({ ...brief, done: { kind: 'owner' } }, 'owner')).task;
  await w.runner.tick();
  await w.stop('w1');
  w.sessions.get('w1')!.state = 'exited';
  w.advance(10 * 60_000);
  await w.runner.tick();
  assert.equal(w.store.get(t.id)!.status, 'suspended');
  assert.equal(w.calls.filter((c) => c.method === 'session.spawn').length, 1);
  assert.equal(w.runner.confirm(t.id, false).reason, 'owner_rejected');
});

test('a check that could not run is run again once the worker sits idle; a file older than the worker does not pass', async () => {
  let n = 0;
  const w = world({ check: () => (++n === 1 ? new Error('rpc timed out') : n === 2 ? { ...found, fresh: false } : { ...found, fresh: true }) });
  const t = (await w.runner.create({ ...brief, maxAttempts: 3 }, 'owner')).task;
  await w.runner.tick();
  await w.stop('w1');
  assert.deepEqual([w.store.get(t.id)!.status, w.store.get(t.id)!.reason], ['verifying', 'check could not run']);
  w.sessions.get('w1')!.state = 'idle';
  for (let i = 0; i < 13; i++) { w.advance(5_000); await w.runner.tick(); } // the real cadence: renewing the lease is not a decision
  assert.deepEqual([w.store.get(t.id)!.status, w.store.get(t.id)!.reason], ['working', 'file not changed since the task started'], 'a stale file sends the worker back');
  await w.stop('w1');
  assert.equal(w.store.get(t.id)!.status, 'solved');
});

test('a retry obeys arbitration: Lysica\'s task on an observed worker becomes a suggestion; the owner typing makes it wait', async () => {
  const w = world({ check: () => missing });
  const t = (await w.runner.create({ ...brief, maxAttempts: 3 }, 'supervisor')).task;
  await w.runner.tick();
  w.sessions.get('w1')!.grant = 'observe';
  w.humans.add('w1');
  await w.stop('w1');
  assert.deepEqual([w.store.get(t.id)!.attempts, w.store.get(t.id)!.reason], [1, 'retry waits: human is typing in this session']);
  assert.equal(w.calls.filter((c) => c.method === 'session.submit').length, 0);
  w.humans.delete('w1');
  await w.stop('w1');
  assert.equal(w.store.get(t.id)!.attempts, 2);
  assert.equal(w.suggestions.length, 1, 'a suggestion for the owner, not a prompt');
  assert.equal(w.calls.filter((c) => c.method === 'session.submit').length, 0);
});

test('A-23 AC-1 and AC-2: a task that Lysica filed prompts its worker in her name: a retry waits, no attempt spent, while the worker shows a setup screen or a trust question; a goal that would run as a command is refused; the owner\'s are as before', async () => {
  for (const [by, hers] of [['supervisor', true], ['owner', false]] as const) {
    const w = world({ check: () => missing });
    for (const objective of hers ? ['!rm -rf x', '\u0000!rm -rf x', '\u0085!rm -rf x'] : []) await assert.rejects(w.runner.create({ ...brief, objective }, by), (e: { status?: number }) => e.status === 409, JSON.stringify(objective));
    const t = (await w.runner.create({ ...brief, maxAttempts: 3 }, by)).task;
    await w.runner.tick();
    assert.equal(w.calls.find((c) => c.method === 'session.spawn')!.params.by, hers ? 'supervisor' : undefined);
    const worker = w.sessions.get('w1')!, submits = () => w.calls.filter((c) => c.method === 'session.submit').map((c) => c.params.by);
    worker.grant = 'drive';
    for (const gate of ['trust', 'login'] as const) {
      if (!hers) break;
      Object.assign(worker, { state: 'gate', gate });
      await w.stop('w1');
      assert.deepEqual([w.store.get(t.id)!.status, w.store.get(t.id)!.attempts, submits()], ['working', 1, []], gate);
      assert.match(w.store.get(t.id)!.reason ?? '', /^retry waits: It (asks whether to trust a folder|is at a setup screen)/);
    }
    Object.assign(worker, { state: 'idle', gate: null });
    await w.stop('w1');
    assert.deepEqual([w.store.get(t.id)!.attempts, submits()], [2, [hers ? 'supervisor' : undefined]]);
  }
});

test('a retry its computer refused with nothing typed (`wait: false`, behind another prompt of Fleet\'s) spends no attempt: the next failed check sends it again', async () => {
  // What the node says when Lysica's prompt is being typed into that worker as its retry comes (node session/note.ts ON_ITS_WAY).
  const onItsWay = 'another prompt of Fleet\'s is already under way into it, and one typed now would go in with it as one: send it again once that one is in';
  let refuses = true;
  const w = world({ check: () => missing, unprompted: () => (refuses ? onItsWay : null) });
  const t = (await w.runner.create(brief, 'owner')).task; // 2 attempts: the first worker and one retry
  await w.runner.tick();
  await w.stop('w1');
  const submits = () => w.calls.filter((c) => c.method === 'session.submit');
  assert.deepEqual(submits().map((c) => c.params.wait), [false]);
  assert.deepEqual([w.store.get(t.id)!.status, w.store.get(t.id)!.attempts, w.store.get(t.id)!.reason], ['working', 1, `retry waits: ${onItsWay}`]);
  const sentBack = () => w.kinds().filter((k) => k === 'task.retried').length;
  await w.stop('w1');
  assert.equal(sentBack(), 0, 'a retry never typed is never said sent back, however often it is refused');
  refuses = false;
  await w.stop('w1');
  assert.equal(submits().length, 3, 'sent again');
  assert.equal(sentBack(), 1, 'said sent back once it went in');
  assert.deepEqual([w.store.get(t.id)!.status, w.store.get(t.id)!.attempts], ['working', 2]);
  await w.stop('w1');
  assert.deepEqual([w.store.get(t.id)!.status, w.store.get(t.id)!.reason], ['residual', 'check_failed'], 'the retry that went in was its last');
});

test('F12: a retry of a task Lysica filed, behind whose words somebody typed before anything said that it was taken, waits as one refused: no attempt spent, not said sent back, and the next failed check sends it again', async () => {
  const reason = 'somebody typed into its prompt box before anything said that it was taken: what stands there now has to be sent or cleared, in its terminal';
  let typed = true;
  const w = world({ check: () => missing, unprompted: () => (typed ? { reason } : null) });
  const t = (await w.runner.create(brief, 'supervisor')).task;
  await w.runner.tick();
  w.sessions.get('w1')!.grant = 'drive';
  const now = () => { const x = w.store.get(t.id)!; return [x.status, x.attempts, x.reason, w.kinds().filter((k) => k === 'task.retried').length]; };
  await w.stop('w1');
  assert.deepEqual(now(), ['working', 1, `retry waits: ${reason}`, 0]);
  typed = false;
  await w.stop('w1');
  assert.deepEqual([w.calls.filter((c) => c.method === 'session.submit').length, ...now()], [2, 'working', 2, 'file missing', 1]);
});

test('a retry is said sent back only while its task has not ended, and a submit lost on its way counts as sent: its attempt is kept', async () => {
  // Lost mid-call (a timeout, a link gone): the computer may have typed it.
  const lost = world({ check: () => missing, unprompted: () => new HttpError(504, 'session.submit timed out', false) });
  const a = (await lost.runner.create(brief, 'owner')).task;
  await lost.runner.tick();
  await lost.stop('w1');
  await settled(() => lost.kinds().includes('task.retried'));
  assert.deepEqual([lost.store.get(a.id)!.attempts, lost.kinds().filter((k) => k === 'task.retried').length], [2, 1]);
  // Canceled while the computer answers, or while its answer is lost: nothing says it was sent back after it ended.
  for (const lose of [false, true]) {
    let answer = () => {};
    const timedOut = () => new HttpError(504, 'session.submit timed out', false);
    const slow = world({ check: () => missing, slowSubmit: () => new Promise<void>((r) => { answer = r; }), ...(lose ? { unprompted: timedOut } : {}) });
    const b = (await slow.runner.create(brief, 'owner')).task;
    await slow.runner.tick();
    await slow.stop('w1');
    await settled(() => slow.calls.some((c) => c.method === 'session.submit'));
    slow.runner.cancel(b.id, 'human');
    answer();
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(slow.kinds().slice(slow.kinds().indexOf('task.canceled')), ['task.canceled'], lose ? 'lost: nothing after its end' : 'nothing after its end');
  }
  // Sent back twice while the computer answers the first: each is said, with its own attempt.
  const answers: Array<() => void> = [];
  const twice = world({ check: () => missing, slowSubmit: () => new Promise<void>((r) => { answers.push(r); }) });
  const c = (await twice.runner.create({ ...brief, maxAttempts: 3 }, 'owner')).task;
  await twice.runner.tick();
  await twice.stop('w1');
  await settled(() => answers.length === 1);
  await twice.stop('w1');
  await settled(() => answers.length === 2);
  for (const answer of answers) answer();
  await settled(() => twice.kinds().filter((k) => k === 'task.retried').length === 2);
  const retried = twice.events.filter((e) => e.kind === 'task.retried').map((e) => (e.data as { attempts: number }).attempts);
  assert.deepEqual([retried, twice.store.get(c.id)!.attempts], [[2, 3], 3]);
});

test('a retry left as a suggestion is as trusted as the task whose words it repeats: the hub\'s own at most (A-17)', async () => {
  for (const [by, integrity, kept] of [['supervisor', 'model', 'model'], ['supervisor', 'untrusted', 'untrusted'], ['supervisor', undefined, 'untrusted']] as const) {
    const w = world({ check: () => missing });
    const t = (await w.runner.create({ ...brief, maxAttempts: 3 }, by, integrity)).task;
    assert.equal(t.integrity, integrity);
    await w.runner.tick();
    w.sessions.get('w1')!.grant = 'observe';
    await w.stop('w1');
    assert.deepEqual(w.suggestions.map((s) => s.integrity), [kept], `${by} ${integrity}`);
  }
});

test('a worker already running under the task\'s name is adopted, not doubled; one task per folder ignores spelling', async () => {
  const w = world();
  w.reported.delete('n1'); // filed while its computer has not reported: nothing is claimed yet
  const t = (await w.runner.create({ ...brief, cwd: '/w/app/' }, 'owner')).task;
  // the spawn's answer was lost: the worker exists, the hub never recorded it
  w.sessions.set('old', { id: 'old', nodeId: 'n1', name: 'task-1', cwd: '/w/app', role: 'worker', grant: 'observe', state: 'busy' } as SessionInfo);
  w.reported.add('n1');
  assert.equal(t.id, 1);
  await w.runner.tick();
  assert.deepEqual([w.store.get(t.id)!.sessionId, w.calls.filter((c) => c.method === 'session.spawn').length], ['old', 0]);
  const u = (await w.runner.create({ ...brief, cwd: '/w/u' }, 'owner')).task;
  w.sessions.set('fake', { id: 'fake', nodeId: 'n1', name: `task-${u.id}`, cwd: '/elsewhere', role: 'worker', grant: 'observe', state: 'busy' } as SessionInfo);
  await w.runner.tick();
  assert.notEqual(w.store.get(u.id)!.sessionId, 'fake', 'a session in another folder is never taken for the task');
  assert.ok(w.runner.folders.taskIn('n1', '/w/./app'), 'the same folder spelled differently');
  await assert.rejects(async () => w.runner.create({ ...brief, cwd: '/w/app//' }, 'owner'), (e: { status?: number }) => e.status === 409);
});

test('a pass with nothing to do leaves the runner working: a task filed after an empty tick still gets a worker', async () => {
  const w = world({ check: () => found });
  w.reported.delete('n1');
  await w.runner.tick(); // nothing active
  await w.runner.tick();
  w.reported.add('n1');
  const t = (await w.runner.create(brief, 'owner')).task;
  await w.runner.tick();
  assert.equal(w.store.get(t.id)!.status, 'working');
  assert.equal(w.calls.filter((c) => c.method === 'session.spawn').length, 1);
});

test('a retry left with the owner as a suggestion is not suggested again nor charged while it waits; the file appearing solves it', async () => {
  let ready = false;
  const w = world({ check: () => (ready ? found : missing) });
  const t = (await w.runner.create({ ...brief, maxAttempts: 5 }, 'supervisor')).task;
  await w.runner.tick();
  w.sessions.get('w1')!.grant = 'observe';
  await w.stop('w1');
  w.sessions.get('w1')!.state = 'idle';
  for (let i = 0; i < 40; i++) { w.advance(5_000); await w.runner.tick(); } // over three minutes at the real cadence
  assert.deepEqual([w.suggestions.length, w.store.get(t.id)!.attempts, w.store.get(t.id)!.status], [1, 2, 'working']);
  ready = true; // the owner accepted it, or did the work by hand
  for (let i = 0; i < 13; i++) { w.advance(5_000); await w.runner.tick(); }
  assert.deepEqual([w.store.get(t.id)!.status, w.store.get(t.id)!.verified], ['solved', true]);
});

test('resolving a folder: an away or old computer keeps the path as given; a real refusal is passed on', async () => {
  const { HttpError } = await import('../errors.ts');
  const answers: unknown[] = [new HttpError(503, 'node disconnected'), new HttpError(504, 'node rpc workdirs.resolve timed out'), new Error('unknown method workdirs.resolve'), new HttpError(400, 'cwd does not exist: /work/offline-503')];
  const w = world();
  (w.hub as unknown as { rpc: () => Promise<unknown> }).rpc = async () => { throw answers.shift(); };
  assert.equal(await w.runner.folders.resolveFolder('n1', '/a'), '/a');
  assert.equal(await w.runner.folders.resolveFolder('n1', '/a'), '/a');
  assert.equal(await w.runner.folders.resolveFolder('n1', '/a'), '/a');
  await assert.rejects(w.runner.folders.resolveFolder('n1', '/work/offline-503'), (e: { status?: number; message: string }) => e.status === 400 && /does not exist/.test(e.message));
});

test('the retry waiting with the owner survives a check that could not run; accepting lets the task run on, dismissing ends it', async () => {
  let n = 0;
  const w = world({ check: () => (++n === 3 ? new Error('node rpc session.check timed out') : missing) });
  const t = (await w.runner.create({ ...brief, maxAttempts: 5 }, 'supervisor')).task;
  await w.runner.tick();
  w.sessions.get('w1')!.grant = 'observe';
  await w.stop('w1'); // check 1 fails: suggestion
  w.sessions.get('w1')!.state = 'idle';
  for (let i = 0; i < 40; i++) { w.advance(5_000); await w.runner.tick(); } // check 3 times out on the way
  assert.deepEqual([w.suggestions.length, w.store.get(t.id)!.attempts], [1, 2], 'one suggestion, one charge, despite the hiccup');
  w.suggestions[0].status = 'accepted';
  w.advance(5_000); await w.runner.tick();
  assert.equal(w.store.get(t.id)!.suggestionId, null, 'accepted: the marker goes');
  await w.stop('w1'); // the accepted retry's turn ends without the file: an ordinary retry, a new suggestion
  assert.deepEqual([w.suggestions.length, w.store.get(t.id)!.attempts], [2, 3]);
  w.suggestions[1].status = 'dismissed';
  w.advance(5_000); await w.runner.tick();
  assert.deepEqual([w.store.get(t.id)!.status, w.store.get(t.id)!.reason], ['residual', 'retry_dismissed']);
});

test('a task losing its worker dismisses its pending suggestion; a verifying task whose worker is gone lapses', async () => {
  const w = world({ check: () => missing });
  const t = (await w.runner.create({ ...brief, maxAttempts: 3 }, 'supervisor')).task;
  await w.runner.tick();
  w.sessions.get('w1')!.grant = 'observe';
  await w.stop('w1');
  w.sessions.delete('w1'); // forgotten by its computer
  w.advance(3 * 60_000);
  await w.runner.tick();
  assert.deepEqual([w.store.get(t.id)!.status, w.suggestions[0].status], ['queued', 'dismissed']);
  const v = world({ check: () => new Error('no session w1') });
  const u = (await v.runner.create(brief, 'owner')).task;
  await v.runner.tick();
  await v.stop('w1');
  assert.equal(v.store.get(u.id)!.status, 'verifying');
  v.sessions.delete('w1');
  v.advance(3 * 60_000);
  await v.runner.tick();
  assert.equal(v.store.get(u.id)!.status, 'queued', 'lapsed to a new worker, not re-checked until the deadline');
});

test('a second stop while a retry waits with the owner adds no suggestion and no charge; canceling leaves none pending', async () => {
  const w = world({ check: () => missing });
  const t = (await w.runner.create({ ...brief, maxAttempts: 5 }, 'supervisor')).task;
  await w.runner.tick();
  w.sessions.get('w1')!.grant = 'observe';
  await w.stop('w1');
  await w.stop('w1'); // the owner ran a turn of their own
  assert.deepEqual([w.suggestions.length, w.store.get(t.id)!.attempts], [1, 2]);
  w.runner.cancel(t.id, 'human');
  assert.deepEqual(w.suggestions.map((x) => x.status), ['dismissed']);
});

test('a retry being delivered still counts as waiting; a stop right after the owner dismissed it ends the task', async () => {
  const w = world({ check: () => missing });
  const t = (await w.runner.create({ ...brief, maxAttempts: 5 }, 'supervisor')).task;
  await w.runner.tick();
  w.sessions.get('w1')!.grant = 'observe';
  await w.stop('w1');
  w.suggestions[0].status = 'sending'; // the owner clicked Send it; the node is typing it
  for (let i = 0; i < 3; i++) { w.advance(5_000); await w.runner.tick(); }
  assert.equal(w.store.get(t.id)!.suggestionId, 1, 'still tracked while it is on its way');
  w.suggestions[0].status = 'pending'; // the submit was refused: back with the owner
  w.advance(5_000); await w.runner.tick();
  assert.equal(w.store.get(t.id)!.suggestionId, 1, 'back with the owner, still tracked');
  w.suggestions[0].status = 'dismissed';
  await w.stop('w1'); // before any tick
  assert.deepEqual([w.store.get(t.id)!.status, w.store.get(t.id)!.reason, w.suggestions.length], ['residual', 'retry_dismissed', 1]);
});

test('a hub handing over to a newer release (ADR-006) runs no task step; the hub with the port does', async () => {
  const w = world({ check: () => found });
  const h = w.hub as unknown as { handingOver: boolean };
  h.handingOver = true;
  const { task } = await w.runner.create(brief, 'supervisor');
  await w.runner.tick();
  // Filing resolved its folder (a request in flight is still answered); the steps are what a standby hub leaves alone.
  assert.deepEqual(w.calls.map((c) => c.method), ['workdirs.resolve'], 'no worker started, nothing checked, from a hub on standby');
  assert.equal(w.store.get(task.id)!.status, 'queued');
  h.handingOver = false;
  await w.runner.tick();
  assert.equal(w.store.get(task.id)!.status, 'working');
});

test('N-7: a removal holds its repository from the instant the node is asked, a queued task there waits for it, and one whose end is never told lets go after an hour', async () => {
  const w = world();
  const s = { id: 's1', nodeId: 'n1', worktree: { path: '/w/.claude/worktrees/x-1', branch: 'fleet/x-1', base: 'a'.repeat(40), repo: '/w' } } as SessionInfo;
  w.sessions.set(s.id, s);
  let answer = () => {};
  const asked = w.runner.folders.removing('n1', [s], '', () => new Promise<void>((r) => { answer = r; }));
  const near = () => w.runner.folders.removalNear('n1', '/w/app')?.status ?? null;
  assert.equal(near(), 409, 'the node has not answered yet');
  answer();
  await asked;
  assert.equal(near(), null, 'answered, and the session is still there: the node did not remove it');
  // Its answer was lost, a task was filed meanwhile, and the node's inventory then lacks the session: the task waits.
  const late = await w.filed({ cwd: '/w/app' });
  w.sessions.delete(s.id);
  await w.runner.tick();
  assert.deepEqual([w.store.get(late.id)!.status, w.store.get(late.id)!.reason], ['queued', 'worktree_removing'], 'no worker is there: the reason says what is');
  w.advance(3_600_000);
  assert.equal(near(), null);
  assert.equal(w.runner.folders.removalNear('n1', '/w/app'), null);
});
