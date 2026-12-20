import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import type { FleetEvent, SessionInfo } from '@fleet/protocol';
import { HttpError, nodeError } from '../errors.ts';
import type { Hub } from '../fleet/index.ts';
import { TaskStore } from '../store/index.ts';
import { TaskRunner } from './index.ts';

type Call = { method: string; params: Record<string, unknown> };

/** A hub with one computer and one ready account; `check` answers the done-check, `spawnFails` fails spawns, `refuses` is the node's refusal of one. */
function world(o: { check?: (n: number) => unknown; spawnFails?: boolean; refuses?: () => string | null; slowSpawn?: Promise<void>; full?: string[]; pick?: string | null; budget?: { full: boolean; holds: string[] } } = {}) {
  let clock = Date.UTC(2026, 11, 14, 10, 0);
  const calls: Call[] = [];
  const events: FleetEvent[] = [];
  const sessions = new Map<string, SessionInfo>();
  const reported = new Set(['n1']);
  const nodes = new Map([['n1', { id: 'n1', name: 'laptop', online: true }]]);
  let spawned = 0;
  let checks = 0;
  const humans = new Set<string>();
  const suggestions: Array<{ id: number; sessionId: string; text: string; status: string }> = [];
  const bus = new EventEmitter();
  const hub = {
    bus, sessions, nodes, reported,
    humanIsActive: (id: string) => humans.has(id),
    db: {
      setting: () => null,
      addSuggestion: (sessionId: string, text: string) => { const x = { id: suggestions.length + 1, sessionId, text, status: 'pending' }; suggestions.push(x); return x; },
      suggestion: (id: number) => suggestions.find((x) => x.id === id) ?? null,
      withdrawSuggestion: (id: number) => { const x = suggestions.find((y) => y.id === id && (y.status === 'pending' || y.status === 'sending')); if (x) x.status = 'dismissed'; return x ?? null; },
      resolveSuggestion: (id: number, status: string) => { const x = suggestions.find((y) => y.id === id && y.status === (status === 'accepted' ? 'sending' : 'pending')); if (x) x.status = status; return x ?? null; },
    },
    suggestionChanged: () => {},
    accounts: new Map([['a1', { id: 'a1', nodeId: 'n1', status: 'ready' }], ['a2', { id: 'a2', nodeId: 'n1', status: 'ready' }]]),
    pickAccount: () => (o.pick === null ? null : { id: o.pick ?? 'a1' }),
    fullAccounts: () => new Set(o.full ?? []),
    // The supervisor's budget (V-4): `full` refuses her tasks' workers; each one let through is recorded by spawn id.
    budget: { taskWorker: (t: { createdBy: string }) => {
      if (!o.budget || t.createdBy !== 'supervisor') return null;
      if (o.budget.full) throw new HttpError(429, 'the supervisor\'s budget is spent');
      const spawnId = `sp-${o.budget.holds.length + 1}`;
      o.budget.holds.push(spawnId);
      return spawnId;
    }, started: (s: { id: string }) => o.budget?.holds.push(`started ${s.id}`), unsure: (id: string) => o.budget?.holds.push(`unsure ${id}`), notStarted: (id: string) => o.budget?.holds.push(`not ${id}`) },
    event: (e: FleetEvent) => { events.push(e); return e; },
    rpc: async (_node: string, method: string, params: Record<string, unknown>) => {
      calls.push({ method, params });
      if (method === 'session.spawn') {
        if (o.spawnFails) throw new Error('node said no');
        const refused = o.refuses?.();
        if (refused) throw nodeError(refused);
        if (o.slowSpawn && spawned >= 1) await o.slowSpawn;
        const s = { id: `w${++spawned}`, nodeId: 'n1', cwd: params.cwd, role: 'worker', state: 'busy' } as SessionInfo;
        sessions.set(s.id, s);
        return s;
      }
      if (method === 'workdirs.resolve') return { cwd: String(params.cwd).replace(/\/\.\//g, '/').replace(/\/+$/, '') };
      if (method === 'session.check') { const a = o.check?.(++checks); if (a instanceof Error) throw a; return a; }
      return { accepted: true };
    },
  } as unknown as Hub;
  const store = new TaskStore(new DatabaseSync(':memory:'));
  const runner = new TaskRunner(hub, store, { now: () => clock, log: () => {}, tickMs: 3_600_000 });
  runner.start(); // listens for Stop hooks; its own timer is an hour away (ticks are driven by hand)
  const stop = async (sessionId: string) => { bus.emit('event', { kind: 'hook.Stop', sessionId } as FleetEvent); await new Promise((r) => setTimeout(r, 0)); };
  return {
    hub, store, runner, calls, events, sessions, reported, nodes, stop, humans, suggestions,
    advance: (ms: number) => { clock += ms; },
    kinds: () => events.map((e) => e.kind),
  };
}

const brief = { objective: 'Write the release notes', output: 'NOTES.md', nodeId: 'n1', cwd: '/w/app', done: { kind: 'file', path: 'NOTES.md', contains: 'v1.2' } };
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

test('a task whose computer never has room ends at its deadline, not before', async () => {
  const w = world({ refuses: () => 'node memory cap unreadable: FLEET_MAX_MEMORY_MB=6GB is not a whole number of MB, 1 or more. No new work starts' });
  const { task } = await w.runner.create({ ...brief, deadlineMinutes: 5 }, 'owner');
  for (let pass = 0; pass < 4; pass++) { await w.runner.tick(); w.advance(60_000); }
  assert.deepEqual([w.store.get(task.id)!.status, w.store.get(task.id)!.attempts], ['queued', 0]);
  w.advance(2 * 60_000);
  await w.runner.tick();
  assert.deepEqual([w.store.get(task.id)!.status, w.store.get(task.id)!.reason], ['residual', 'deadline']);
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
  assert.equal(w.runner.cancel(k.task.id).status, 'canceled');
  await assert.rejects(async () => w.runner.create({ ...brief, done: { kind: 'shell', run: 'rm -rf /' } }, 'owner'), (e: { status?: number }) => e.status === 400, 'no command checks');
  await assert.rejects(async () => w.runner.create({ ...brief, nodeId: 'nope', cwd: '/w/x' }, 'owner'), (e: { status?: number }) => e.status === 404);
  await assert.rejects(async () => w.runner.create({ ...brief, objective: ' ' }, 'owner'), (e: { status?: number }) => e.status === 400);
});

test('a stale step never revives a final task: a task solved while the tick waited on another spawn stays solved', async () => {
  let release!: () => void;
  const w = world({ check: () => found, slowSpawn: new Promise<void>((r) => { release = r; }) });
  const b = (await w.runner.create({ ...brief, cwd: '/w/b' }, 'owner')).task;
  await w.runner.tick(); // B gets w1
  const a = (await w.runner.create({ ...brief, cwd: '/w/a' }, 'owner')).task; // A's spawn will hang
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
  assert.ok(w.runner.taskIn('n1', '/w/./app'), 'the same folder spelled differently');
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
  assert.equal(await w.runner.resolveFolder('n1', '/a'), '/a');
  assert.equal(await w.runner.resolveFolder('n1', '/a'), '/a');
  assert.equal(await w.runner.resolveFolder('n1', '/a'), '/a');
  await assert.rejects(w.runner.resolveFolder('n1', '/work/offline-503'), (e: { status?: number; message: string }) => e.status === 400 && /does not exist/.test(e.message));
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
  w.runner.cancel(t.id);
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
